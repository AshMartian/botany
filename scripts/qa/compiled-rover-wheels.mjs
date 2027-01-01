/** Compiled-artifact LOCAL paired wheel reference. No full motion acceptance. */
import {
  startRoverMotionObservation,
  stopRoverMotionObservation,
} from './rover-motion-observer.mjs';

const dataModule = (source) => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
export const compiledModules = Object.freeze({
  productionModule: dataModule(`export function useProductionStore() {
    const store = window.__colonyStores?.().get('production');
    if (!store) throw Error('Actual compiled production store unavailable');
    return store;
  }`),
  worldModule: dataModule(`export default { terrainChart: 'engine-local-no-travel' };`),
  navigationModule: dataModule(`export function sceneGroundNavigation() {
    return { ground: { frame: null }, engineOrigin: { x: 0, z: 0 } };
  }`),
});
export function startCompiledPaired(page, options) {
  return startRoverMotionObservation(page, { ...options, ...compiledModules });
}
export const stopCompiledPaired = stopRoverMotionObservation;

const finite = Number.isFinite;
const shortest = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const goodPoint = (p) => p && [p.x, p.y, p.z].every(finite);
const wheelsValid = (w) => Array.isArray(w) && w.length === 6 &&
  w.every((v) => v.identity === 'mesh.uniqueId' && finite(v.id) &&
    finite(v.spin) && finite(v.radius) && v.radius > 0 && [-1, 1].includes(v.side)) &&
  new Set(w.map((v) => v.id)).size === 6 && w.filter((v) => v.side === -1).length === 3;
const matrixValid = (m) => Array.isArray(m) && m.length === 16 && m.every(finite);

/** Caller supplies runtime width and declared stationary tolerances, never inferred
 * from wheel/odometer agreement. context proof is externally captured read-only. */
export function scoreCompiledPaired(observation, limits, context) {
  if (!finite(limits?.trackHalfWidth) || limits.trackHalfWidth <= 0)
    throw Error('Caller must supply runtime trackHalfWidth');
  for (const k of ['stationaryDistanceEpsilonM', 'stationaryYawEpsilonRad'])
    if (!finite(limits[k]) || limits[k] < 0) throw Error('Caller must supply ' + k);
  const incomplete = [], failures = [], diagnostics = [], pairs = [], errors = new Map();
  const samples = observation.samples ?? [];
  let mileageError = 0, maxMileageError = 0, maxWheelError = 0;
  let moving = 0, stationary = 0, totalTurn = 0;
  const boundary = (index, kind, detail) => incomplete.push({ index, kind, detail });
  const before = context?.before, after = context?.after;
  if (!before || !after || !matrixValid(before.anchorMatrix) || !matrixValid(after.anchorMatrix) ||
      !goodPoint(before.player) || !goodPoint(after.player) ||
      before.atlasOpen !== false || after.atlasOpen !== false || context.noTravelOrAtlasDuring !== true ||
      before.anchorMatrix.some((v, i) => v !== after.anchorMatrix[i]) ||
      ['x', 'z'].some((k) => before.player[k] !== after.player[k]))
    boundary(null, 'missing-or-changed-static-anchor-player-no-atlas-proof', context ?? null);
  const during = context?.during;
  if (!Array.isArray(during) || during.length !== samples.length)
    boundary(null, 'missing-or-incomplete-per-sample-basis-proof');
  for (let i = 0; i < samples.length; i++) {
    const p = during?.[i], s = samples[i];
    if (!p || p.renderSequence !== s.renderSequence || p.timeMs !== s.timeMs ||
        !matrixValid(p.anchorMatrix) || !matrixValid(before?.anchorMatrix) ||
        !goodPoint(p.player) || !goodPoint(before?.player) || p.atlasOpen !== false ||
        p.sameScene !== true || p.sameCamera !== true || p.sameAnchor !== true ||
        p.anchorMatrix.some((v, j) => v !== before.anchorMatrix[j]) ||
        ['x', 'z'].some((k) => p.player[k] !== before.player[k]))
      boundary(i, 'missing-or-changed-per-sample-basis-proof', p ?? null);
  }
  const capabilities = { resyncCount: 'required' };
  const counterKeys = ['resyncCount'];
  for (const k of ['replayUnderruns', 'emergencyStops']) {
    const values = samples.map((s) => s.render?.[k]);
    const unavailable = values.every((v) => v === undefined || v === null);
    if (unavailable) capabilities[k] = 'unavailable/out-of-scope';
    else if (values.every(finite)) {
      capabilities[k] = 'available';
      counterKeys.push(k);
    } else {
      capabilities[k] = 'invalid-or-intermittent';
      boundary(null, 'optional-counter-intermittent-or-invalid', k);
    }
  }
  for (const event of observation.events ?? [])
    if (event.type !== 'visible') boundary(null, 'observer-event', event);
  if (!samples.length) boundary(null, 'no-samples');
  const first = samples[0];
  const expectedIDs = wheelsValid(first?.wheels) ? new Set(first.wheels.map((w) => w.id)) : null;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (s.chart !== 'engine-local-no-travel') boundary(i, 'unexpected-chart', s.chart);
    if (!finite(s.instance) || !finite(s.renderSequence) || !finite(s.timeMs) ||
        !finite(s.frameSeconds) || s.frameSeconds <= 0 ||
        !goodPoint(s.render?.position) || !finite(s.render?.heading) || !finite(s.render?.odometer))
      boundary(i, 'missing-body-or-clock-metadata');
    if (!wheelsValid(s.wheels) || !expectedIDs || s.wheels.some((w) => !expectedIDs.has(w.id)))
      boundary(i, 'wheel-identity-invalid-or-replaced');
    for (const k of counterKeys)
      if (!finite(s.render?.[k])) boundary(i, 'missing-boundary-counter', k);
    if (s.render?.replayBuffering) boundary(i, 'replay-buffering');
    if (i === 0) continue;
    const a = samples[i - 1], b = s;
    const dt = b.timeMs - a.timeMs;
    if (!(dt > 0) || dt > 100) boundary(i, 'wall-clock-gap', dt);
    if (b.frameSeconds > 0.1) boundary(i, 'engine-frame-gap', b.frameSeconds);
    if (a.instance !== b.instance || a.chart !== b.chart) boundary(i, 'model-or-chart-boundary');
    if (b.renderSequence - a.renderSequence !== 1) boundary(i, 'unsampled-render-frame');
    for (const k of counterKeys)
      if (a.render?.[k] !== b.render?.[k]) boundary(i, 'counter-boundary', k);
    if (!goodPoint(a.render?.position) || !goodPoint(b.render?.position) ||
        !finite(a.render?.heading) || !finite(b.render?.heading) ||
        !finite(a.render?.odometer) || !finite(b.render?.odometer) ||
        !wheelsValid(a.wheels) || !wheelsValid(b.wheels)) continue;
    const dx = b.render.position.x - a.render.position.x;
    const dz = b.render.position.z - a.render.position.z;
    const distance = Math.hypot(dx, dz);
    const yaw = shortest(b.render.heading - a.render.heading);
    const mid = a.render.heading + yaw / 2;
    const forwardDot = dx * -Math.sin(mid) + dz * -Math.cos(mid);
    // Shared scorer convention: heading selects sign, never shrinks body travel.
    const signedBodyArc = distance * (forwardDot < 0 ? -1 : 1);
    const isStationary = distance <= limits.stationaryDistanceEpsilonM && Math.abs(yaw) <= limits.stationaryYawEpsilonRad;
    if (isStationary) stationary++;
    if (distance > limits.stationaryDistanceEpsilonM) moving++;
    totalTurn += Math.abs(yaw);
    const mileageDelta = b.render.odometer - a.render.odometer;
    mileageError += mileageDelta - distance; // Absolute body distance, including reverse.
    maxMileageError = Math.max(maxMileageError, Math.abs(mileageError));
    const byID = new Map(a.wheels.map((w) => [w.id, w]));
    const wheelPairs = [];
    for (const wheel of b.wheels) {
      const prev = byID.get(wheel.id);
      if (!prev) continue;
      if (prev.radius !== wheel.radius || prev.side !== wheel.side) boundary(i, 'wheel-basis-boundary', wheel.id);
      const actual = -(wheel.spin - prev.spin) * wheel.radius;
      const expected = signedBodyArc + wheel.side * yaw * limits.trackHalfWidth;
      const cumulative = (errors.get(wheel.id) ?? 0) + actual - expected;
      errors.set(wheel.id, cumulative);
      maxWheelError = Math.max(maxWheelError, Math.abs(cumulative));
      // Preserve standstill spin as a diagnostic, using the same cumulative
      // 0.01 m unexplained-arc bound for failure rather than zero tolerance.
      if (distance === 0 && yaw === 0 && wheel.spin !== prev.spin)
        diagnostics.push({ index: i, kind: 'stationary-ghost-spin', id: wheel.id, actual, cumulative });
      wheelPairs.push({ id: wheel.id, actual, expected, cumulative });
    }
    pairs.push({ index: i, dtMs: dt, distance, yaw, signedBodyArc, mileageDelta, mileageError, wheels: wheelPairs });
  }
  if (maxWheelError > 0.01) failures.push({ kind: 'cumulative-wheel-arc', metres: maxWheelError });
  if (maxMileageError > 0.01) failures.push({ kind: 'cumulative-body-odometer', metres: maxMileageError });
  const measured = samples.length >= 300 && pairs.length === samples.length - 1 &&
    moving >= 120 && stationary >= 120 && totalTurn >= 0.5;
  return {
    version: 1, scope: 'compiled engine-local paired body/wheel reference; no full-motion/trajectory/world-travel scoring',
    status: failures.length ? 'fail' : incomplete.length ? 'incomplete' : measured ? 'pass' : 'unmeasured',
    measured, limits: { ...limits, cumulativeToleranceM: 0.01, maxGapMs: 100 },
    coverage: { samples: samples.length, pairs: pairs.length, moving, stationary, totalTurn },
    metrics: { maxWheelError, maxMileageError }, failures, incomplete, diagnostics, pairs,
    capabilities, fullMotionAcceptance: false,
    context, raw: observation, // Keep every raw sample/event, including rejected boundaries.
  };
}

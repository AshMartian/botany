// Synthetic contracts for the compiled fixed-local body/wheel reference.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreCompiledPaired, compiledModules } from './compiled-rover-wheels.mjs';
const limits = { trackHalfWidth: 0.8, stationaryDistanceEpsilonM: 0, stationaryYawEpsilonRad: 0 };
const pose = { anchorMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], player: { x: 2, y: 3, z: 4 }, atlasOpen: false };
const context = { before: structuredClone(pose), after: structuredClone(pose), noTravelOrAtlasDuring: true };
function fixture({ reverse = false, reorder = false } = {}) {
  let x = 0, z = 0, heading = 0, odometer = 0;
  const wheels = Array.from({ length: 6 }, (_, j) => ({ id: j + 1, identity: 'mesh.uniqueId', side: j < 3 ? -1 : 1, radius: 0.3, spin: 0 }));
  const samples = [];
  for (let i = 0; i <= 360; i++) {
    const arc = i > 120 && i <= 240 ? (reverse ? -0.01 : 0.01) : 0;
    const yaw = i > 240 ? 0.005 : 0;
    x += -Math.sin(heading + yaw / 2) * arc;
    z += -Math.cos(heading + yaw / 2) * arc;
    heading += yaw;
    odometer += Math.abs(arc);
    for (const w of wheels) w.spin -= (arc + w.side * yaw * limits.trackHalfWidth) / w.radius;
    samples.push({ timeMs: i * 16, frameSeconds: 0.016, renderSequence: i + 1,
      chart: 'engine-local-no-travel', instance: 7,
      render: { position: { x, y: 0, z }, heading, odometer, resyncCount: 0, replayUnderruns: 0, emergencyStops: 0 },
      wheels: structuredClone(reorder && i % 2 ? [...wheels].reverse() : wheels) });
  }
  return { version: 2, samples, events: [{ type: 'visible', timeMs: 0 }] };
}
function contextFor(o) {
  return { ...structuredClone(context), during: o.samples.map((s) => ({
    ...structuredClone(pose), renderSequence: s.renderSequence, timeMs: s.timeMs,
    sameScene: true, sameCamera: true, sameAnchor: true,
  })) };
}
const score = (o, proof = contextFor(o)) => scoreCompiledPaired(o, limits, proof);
test('paired moving + stationary + valid in-place turn passes', () => {
  const result = score(fixture());
  assert.equal(result.status, 'pass');
  assert.equal(result.coverage.stationary, 120);
  assert.equal(result.coverage.moving, 120);
  assert.ok(result.coverage.totalTurn >= 0.5);
});
test('tiny standstill numerical spin below 0.01 m remains diagnostic', () => {
  const o = fixture();
  for (const s of o.samples.slice(1)) for (const w of s.wheels) w.spin -= 1e-12;
  const r = score(o);
  assert.equal(r.status, 'pass');
  assert.ok(r.diagnostics.some((f) => f.kind === 'stationary-ghost-spin'));
});
test('0.02 m standstill ghost arc is rejected at the retained cumulative bound', () => {
  const o = fixture();
  for (const s of o.samples.slice(1)) for (const w of s.wheels) w.spin -= 0.02 / w.radius;
  const r = score(o);
  assert.equal(r.status, 'fail');
  assert.ok(r.failures.some((f) => f.kind === 'cumulative-wheel-arc'));
  assert.ok(r.diagnostics.some((f) => f.kind === 'stationary-ghost-spin'));
});
test('sustained small standstill spin accumulates past 0.01 m', () => {
  const o = fixture();
  for (let i = 1; i < o.samples.length; i++)
    for (const w of o.samples[i].wheels) w.spin -= Math.min(i, 120) * 0.0001 / w.radius;
  const r = score(o);
  assert.equal(r.status, 'fail');
  assert.ok(r.failures.some((f) => f.kind === 'cumulative-wheel-arc'));
});
test('finite player Y settling preserves local XZ proof; XZ movement is incomplete', () => {
  const proof = contextFor(fixture());
  proof.after.player.y += 0.0001;
  proof.during[200].player.y += 0.0001;
  assert.equal(score(fixture(), proof).status, 'pass');
  proof.after.player.x += 0.0001;
  assert.equal(score(fixture(), proof).status, 'incomplete');
  proof.after.player.x = proof.before.player.x;
  proof.after.player.z += 0.0001;
  assert.equal(score(fixture(), proof).status, 'incomplete');
  proof.after.player.z = proof.before.player.z;
  proof.after.player.y = NaN;
  assert.equal(score(fixture(), proof).status, 'incomplete');
});
test('sideways body travel with matching odometer and zero linear wheel roll is rejected', () => {
  const o = fixture();
  for (let i = 0; i < o.samples.length; i++) {
    const s = o.samples[i];
    s.render.position = { x: -s.render.position.z, y: 0, z: 0 };
    const linearArc = Math.min(Math.max(i - 120, 0), 120) * 0.01;
    for (const w of s.wheels) w.spin += linearArc / w.radius;
  }
  const r = score(o);
  assert.equal(r.status, 'fail');
  assert.ok(r.metrics.maxMileageError < 0.01);
  assert.ok(r.metrics.maxWheelError > 0.01);
});
test('uniformly absent optional counters allow only narrow paired acceptance', () => {
  const o = fixture();
  for (const s of o.samples) {
    delete s.render.replayUnderruns;
    delete s.render.emergencyStops;
  }
  const r = score(o);
  assert.equal(r.status, 'pass');
  assert.equal(r.capabilities.replayUnderruns, 'unavailable/out-of-scope');
  assert.equal(r.capabilities.emergencyStops, 'unavailable/out-of-scope');
  assert.equal(r.fullMotionAcceptance, false);
});
test('intermittent optional telemetry, counter changes and missing resync are incomplete', () => {
  for (const k of ['replayUnderruns', 'emergencyStops']) {
    const o = fixture();
    delete o.samples[200].render[k];
    assert.equal(score(o).status, 'incomplete');
    const changed = fixture();
    changed.samples[200].render[k]++;
    assert.equal(score(changed).status, 'incomplete');
  }
  const o = fixture();
  for (const s of o.samples) delete s.render.resyncCount;
  assert.equal(score(o).status, 'incomplete');
});
test('missing, intermittent, mismatched or transiently changed basis proof is incomplete', () => {
  const o = fixture();
  assert.equal(score(o, context).status, 'incomplete');
  for (const change of [
    (p) => { p.during.splice(200, 1); },
    (p) => { p.during[200] = undefined; },
    (p) => { p.during[200].renderSequence++; },
    (p) => { p.during[200].timeMs++; },
    (p) => { p.during[200].anchorMatrix[12]++; },
    (p) => { p.during[200].player.x++; },
    (p) => { p.during[200].atlasOpen = true; },
    (p) => { p.during[200].sameScene = false; },
    (p) => { p.during[200].sameCamera = false; },
    (p) => { p.during[200].sameAnchor = false; },
  ]) {
    const proof = contextFor(o); change(proof);
    assert.equal(score(o, proof).status, 'incomplete');
  }
});
test('fake odometer and matching wheel travel cannot pass a stationary body', () => {
  const o = fixture();
  for (const s of o.samples) {
    s.render.position = { x: 0, y: 0, z: 0 };
    s.render.heading = 0;
    s.render.odometer = s.renderSequence * 0.01;
    for (const w of s.wheels) w.spin = -s.render.odometer / w.radius;
  }
  const r = score(o);
  assert.equal(r.status, 'fail');
  assert.ok(r.metrics.maxMileageError > 0.01);
});
test('reverse uses signed wheel travel and absolute odometer', () => assert.equal(score(fixture({ reverse: true })).status, 'pass'));
test('ID reordering passes; replacement never qualifies', () => {
  assert.equal(score(fixture({ reorder: true })).status, 'pass');
  const o = fixture();
  o.samples[200].wheels[0].id = 99;
  assert.notEqual(score(o).status, 'pass');
  assert.ok(score(o).incomplete.some((b) => b.kind === 'wheel-identity-invalid-or-replaced'));
});
test('gaps, model/chart changes, resync, missing proof stay incomplete and preserve raw', () => {
  for (const change of [
    (o) => { o.samples[200].timeMs += 101; },
    (o) => { o.samples[200].instance = 99; },
    (o) => { o.samples[200].chart = 'another-chart'; },
    (o) => { o.samples[200].render.resyncCount++; },
    (o) => { o.events.push({ type: 'not-rendered' }); },
  ]) {
    const o = fixture(); change(o);
    const r = score(o);
    assert.equal(r.status, 'incomplete');
    assert.strictEqual(r.raw, o);
    assert.ok(r.incomplete.length);
  }
  assert.equal(score(fixture(), {}).status, 'incomplete');
});
test('cumulative 0.01 m drift bound does not reset each frame', () => {
  const o = fixture();
  for (let i = 121; i < o.samples.length; i++)
    for (const w of o.samples[i].wheels) w.spin -= (i - 120) * 0.0001 / w.radius;
  const r = score(o);
  assert.equal(r.status, 'fail');
  assert.ok(r.metrics.maxWheelError > 0.01);
});
test('adapter modules are data URLs and never import /src', () => {
  for (const url of Object.values(compiledModules)) {
    assert.ok(url.startsWith('data:text/javascript;base64,'));
    assert.ok(!Buffer.from(url.split(',')[1], 'base64').toString().includes('/src/'));
  }
});

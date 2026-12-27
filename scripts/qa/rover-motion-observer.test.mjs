/* global globalThis */
import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreRoverMotion } from './rover-motion-observer.mjs';
const limits = {
  maxSpeed: 2,
  maxAngularSpeed: Math.PI / 3,
  acceleration: 0.8,
  deceleration: 1.5,
  trackHalfWidth: 0.95,
};
function fixture() {
  const samples = [];
  let heading = 0,
    odometer = 0,
    x = 0,
    z = 0;
  for (let i = 0; i <= 300; i++) {
    const speed = Math.min(i, 300 - i, 100) * 0.016 * 0.8;
    if (i > 50 && i <= 200) heading += 0.016;
    odometer += speed * 0.016;
    x -= Math.sin(heading) * speed * 0.016;
    z -= Math.cos(heading) * speed * 0.016;
    const position = { x, y: 0, z };
    samples.push({
      timeMs: i * 16,
      frameSeconds: 0.016,
      renderSequence: i + 1,
      instance: 1,
      chart: 'raster',
      render: {
        position,
        expectedPosition: { ...position },
        heading,
        expectedHeading: heading,
        speed,
        expectedSpeed: speed,
        expectedVelocity: { x: -Math.sin(heading) * speed, z: -Math.cos(heading) * speed },
        angularVelocity: i > 50 && i <= 200 ? 1 : 0,
        expectedAngularVelocity: i > 50 && i <= 200 ? 1 : 0,
        odometer,
        resyncCount: 0,
        replayUnderruns: 0,
        emergencyStops: 0,
        traceAvailable: true,
      },
      committed: { position: { ...position } },
      wheels: Array.from({ length: 6 }, (_, w) => ({
        id: 100 + w,
        name: 'wheel',
        identity: 'mesh.uniqueId',
        side: w < 3 ? -1 : 1,
        radius: 0.325,
        spin: -(odometer + (w < 3 ? -1 : 1) * heading * 0.95) / 0.325,
      })),
    });
  }
  return { version: 2, samples };
}
const result = (report, id) => report.gates.find((g) => g.id === id)?.result;
test('scores bounded motion, replay pose and both wheel arcs using explicit runtime limits', () => {
  const report = scoreRoverMotion(fixture(), limits);
  assert.equal(report.status, 'assessed-gates-pass');
  assert.equal(report.assessed.passed, 6);
  assert.equal(report.gaps.length, 0);
  assert.ok(report.unmeasured.some((s) => s.includes('terrain contact')));
});
test('rejects a one-frame heading flip, acceleration spike, render mismatch and unannounced resync', () => {
  const data = fixture();
  data.samples[150].render.heading += Math.PI;
  data.samples[150].render.speed += 0.5;
  data.samples[151].render.position = { x: 99, y: 0, z: 0 };
  for (const s of data.samples.slice(150)) s.render.resyncCount = 1;
  const report = scoreRoverMotion(data, limits);
  for (const id of ['MOTION02', 'MOTION03', 'MOTION04', 'MOTION05', 'MOTION06'])
    assert.equal(result(report, id), 'fail');
});
test('does not certify heading or acceleration from a stationary clip or continuity across a long frame gap', () => {
  const idle = fixture();
  for (const s of idle.samples) {
    Object.assign(s.render, {
      heading: 0,
      expectedHeading: 0,
      speed: 0,
      expectedSpeed: 0,
      angularVelocity: 0,
      expectedAngularVelocity: 0,
      odometer: 0,
      position: { x: 0, y: 0, z: 0 },
      expectedPosition: { x: 0, y: 0, z: 0 },
      expectedVelocity: { x: 0, z: 0 },
    });
    for (const w of s.wheels) w.spin = 0;
  }
  const report = scoreRoverMotion(idle, limits);
  for (const id of ['MOTION01', 'MOTION02', 'MOTION03', 'MOTION05'])
    assert.equal(result(report, id), 'unmeasured');
  const gap = fixture();
  for (const s of gap.samples.slice(150)) s.timeMs += 150;
  const missing = scoreRoverMotion(gap, limits);
  assert.equal(missing.gaps.length, 1);
  assert.equal(result(missing, 'MOTION01'), 'unmeasured');
  assert.equal(missing.status, 'partially-assessed');
});
test('rejects center-only wheel animation on turns and refuses missing runtime bounds', () => {
  const data = fixture();
  for (const s of data.samples) for (const w of s.wheels) w.spin = -s.render.odometer / 0.325;
  assert.equal(result(scoreRoverMotion(data, limits), 'MOTION05'), 'fail');
  assert.throws(() => scoreRoverMotion(data, {}), /runtime limit/);
});
test('missing trace pose and incomplete wheel metadata remain unmeasured', () => {
  const data = fixture();
  for (const s of data.samples) {
    delete s.render.expectedPosition;
    delete s.wheels[0].radius;
  }
  const report = scoreRoverMotion(data, limits);
  assert.equal(result(report, 'MOTION05'), 'unmeasured');
  assert.equal(result(report, 'MOTION06'), 'unmeasured');
});

test('browser installer copies selected real state and ignores offscreen meshes without mutating production', async () => {
  const { installRoverMotionObserver } = await import('./rover-motion-observer.mjs');
  const keys = ['window', 'document', '__qaProduction', '__qaWorld'];
  const saved = new Map(keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  try {
    let callback,
      active = true;
    const wheel = {
      name: 'wheel',
      uniqueId: 42,
      position: { x: -1 },
      rotation: { x: 0 },
      isVisible: true,
      metadata: { roverWheel: true, roverWheelRadius: 0.325 },
    };
    const root = {
      uniqueId: 7,
      isEnabled: () => true,
      metadata: {
        isMobile: true,
        renderedHeading: Math.PI / 2,
        renderedSpeedMps: 0.5,
        renderedOdometer: 0,
        renderResyncCount: 0,
        renderedReplayUnderruns: 0,
        renderedEmergencyStops: 2,
        renderedEmergencyStop: {
          time: 0.5,
          speed: 1.2,
          angularVelocity: 0,
          reason: 'blocked',
          position: { x: 11, y: 0, z: 22 },
          legacy: false,
        },
        renderedReplayState: 'buffering',
        renderedReplayBuffering: true,
        renderedReplayBufferSeconds: 0.2,
        renderedMetricPosition: { x: 11, y: 0, z: 22 },
        renderedTraceSample: {
          from: {
            position: { x: 10, y: 0, z: 20 },
            heading: 0,
            speed: 0,
            angularVelocity: 0,
            odometer: 0,
            turnOdometer: 0,
          },
          to: {
            position: { x: 12, y: 0, z: 24 },
            heading: Math.PI,
            speed: 1,
            angularVelocity: 0,
            odometer: 1,
            turnOdometer: 0,
          },
          elapsed: 0.5,
          duration: 1,
          timeScale: 1,
        },
      },
      computeWorldMatrix() {
        return undefined;
      },
      getWorldMatrix: () => ({ m: [1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 2, 1] }),
      getChildMeshes: () => [wheel],
    };
    globalThis.__qaProduction = {
      data: {
        units: {
          rover: {
            motion: {
              position: { x: 11, y: 0, z: 22 },
              heading: Math.PI / 2,
              odometer: 0,
              path: [],
              waypoint: 0,
              phase: 'to-destination',
            },
            cargo: { itemId: 'iron_ore', quantity: 4 },
            energyWh: 150,
          },
        },
      },
    };
    globalThis.__qaWorld = { terrainChart: 'north', getSpatialOrigin: () => ({ x: 10, z: 20 }) };
    globalThis.document = { hidden: false };
    globalThis.window = {
      scene: {
        getTransformNodeByName: () => root,
        getEngine: () => ({ getDeltaTime: () => 16 }),
        isActiveMesh: () => active,
        onAfterRenderObservable: {
          add(fn) {
            callback = fn;
            return fn;
          },
          remove(fn) {
            assert.equal(fn, callback);
          },
        },
      },
    };
    const before = JSON.stringify(globalThis.__qaProduction);
    await installRoverMotionObserver({
      roverId: 'rover',
      productionModule:
        'data:text/javascript,export function useProductionStore(){return globalThis.__qaProduction}',
      worldModule: 'data:text/javascript,export default globalThis.__qaWorld',
      navigationModule:
        'data:text/javascript,export function sceneGroundNavigation(){return {engineOrigin:{x:5,z:20/3},ground:{frame:{project:p=>({x:p.x*2,z:p.z*3})}}}}',
    });
    callback();
    const terminal = {
      from: {
        position: { x: 10, y: 0, z: 20 },
        heading: 0,
        speed: 0.06,
        angularVelocity: 0,
        odometer: 0,
        turnOdometer: 0,
      },
      to: {
        position: { x: 10.0012, y: 0, z: 20 },
        heading: 0,
        speed: 0,
        angularVelocity: 0,
        odometer: 0.0012,
        turnOdometer: 0,
      },
      elapsed: 0.02,
      duration: 0.05,
      timeScale: 1,
      linearStopSeconds: 0.04,
    };
    root.metadata.renderedTraceSample = terminal;
    for (const elapsed of [0.02, 0.04, 0.05]) {
      terminal.elapsed = elapsed;
      callback();
    }
    root.metadata.renderedTraceSample = {
      ...terminal,
      elapsed: 0.02,
      duration: 0.1,
      timeScale: 0.5,
      linearStopSeconds: 0.08,
    };
    callback();
    root.metadata.renderedTraceSample = {
      from: { ...terminal.from, speed: 0, angularVelocity: -0.06 },
      to: {
        ...terminal.to,
        position: { ...terminal.from.position },
        odometer: 0,
        heading: -0.0006,
      },
      elapsed: 0.01,
      duration: 0.05,
      timeScale: 1,
      angularStopSeconds: 0.02,
    };
    callback();
    root.metadata.renderedTraceSample = { ...terminal, linearStopSeconds: 0.01 };
    callback();
    const geometricCase = (fromOdo, toOdo, fromSpeed, toSpeed, elapsed, samePosition = false) => {
      root.metadata.renderedTraceSample = {
        from: { ...terminal.from, odometer: fromOdo, speed: fromSpeed },
        to: {
          ...terminal.to,
          position: samePosition ? { ...terminal.from.position } : { x: 11, y: 0, z: 20 },
          odometer: toOdo,
          speed: toSpeed,
        },
        elapsed,
        duration: 1,
        timeScale: 1,
      };
      callback();
    };
    geometricCase(10, 10, 1.92, 0, 0.5, true);
    geometricCase(0, 1, 10, 0, 0.5);
    geometricCase(0, 1, 0, 10, 0.25);
    geometricCase(0, 1, 1, 1, 0);
    geometricCase(0, 1, 1, 1, 1);
    active = false;
    callback();
    const output = window.__TERRAFORM_ROVER_QA__.rover.stop();
    assert.equal(output.samples.length, 12);
    assert.equal(output.samples[0].chart, 'north');
    assert.equal(output.samples[0].render.position.x, 11);
    assert.equal(output.samples[0].render.heading, Math.PI / 2);
    assert.equal(output.samples[0].render.expectedHeading, Math.PI / 2);
    assert.equal(output.samples[0].render.expectedPosition.x, 10.75);
    assert.equal(output.samples[0].committed.metricPosition.x, 22);
    assert.equal(output.samples[0].render.expectedSpeed, Math.hypot(2.5, 5));
    assert.equal(output.samples[0].cargo.quantity, 4);
    assert.equal(output.samples[0].wheels[0].id, 42);
    assert.equal(output.samples[0].wheels[0].identity, 'mesh.uniqueId');
    assert.equal(output.samples[0].render.replayUnderruns, 0);
    assert.equal(output.samples[0].render.emergencyStops, 2);
    assert.equal(output.samples[0].render.emergencyStop.reason, 'blocked');
    assert.equal(output.samples[0].render.emergencyStop.legacy, false);
    assert.equal(output.samples[0].render.replayState, 'buffering');
    assert.equal(output.samples[0].render.replayBuffering, true);
    assert.equal(output.samples[0].render.replayBufferSeconds, 0.2);
    const close = (actual, expected) =>
      assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} != ${expected}`);
    close(output.samples[1].render.expectedPosition.x, 10.0009);
    close(output.samples[1].render.expectedSpeed, 0.03);
    assert.equal(output.samples[1].render.linearTrajectoryMode, 'analytic-stop-rest');
    for (const index of [2, 3]) {
      close(output.samples[index].render.expectedPosition.x, 10.0012);
      close(output.samples[index].render.expectedSpeed, 0);
    }
    close(output.samples[4].render.expectedPosition.x, 10.000525);
    close(output.samples[4].render.expectedSpeed, 0.0225);
    assert.equal(output.samples[4].render.traceSample.linearStopSeconds, 0.08);
    close(output.samples[5].render.expectedHeading, -0.00045);
    close(output.samples[5].render.expectedAngularVelocity, -0.03);
    assert.equal(output.samples[5].render.angularTrajectoryMode, 'analytic-stop-rest');
    assert.equal(output.samples[6].render.trajectoryDeclarationValid, false);
    assert.equal(output.samples[6].render.linearTrajectoryMode, 'invalid-stop-declaration');
    for (const index of [7, 8, 9]) {
      close(output.samples[index].render.expectedSpeed, 0);
      close(output.samples[index].render.expectedVelocity.x, 0);
      close(output.samples[index].render.expectedVelocity.z, 0);
      assert.notEqual(output.samples[index].render.expectedScalarOdometerVelocity, 0);
    }
    close(output.samples[7].render.expectedScalarOdometerVelocity, -0.48);
    close(output.samples[8].render.geometricFraction, 1);
    close(output.samples[9].render.geometricFraction, 0);
    for (const index of [10, 11]) close(output.samples[index].render.expectedSpeed, 1);
    assert.equal(JSON.stringify(globalThis.__qaProduction), before);
    assert.equal(output.events.at(-1).type, 'not-rendered');
  } finally {
    for (const key of keys) {
      const old = saved.get(key);
      if (old) Object.defineProperty(globalThis, key, old);
      else delete globalThis[key];
    }
  }
});

test('uses engine frame deltas despite alternating after-render wall-clock jitter', () => {
  const data = fixture();
  for (let i = 0; i < data.samples.length; i++) data.samples[i].timeMs = i * 16 + (i % 2 ? 12 : 0);
  const report = scoreRoverMotion(data, limits);
  assert.equal(report.status, 'assessed-gates-pass');
  assert.equal(report.clocks.rate, 'recorded-engine-frameSeconds');
  assert.equal(report.clocks.gaps, 'after-render-performance.now');
  assert.ok(report.metrics.maxYawRate <= 1.000001);
  assert.ok(Math.abs(report.clocks.maxClockDifferenceSeconds - 0.012) < 1e-10);
  assert.equal(report.gaps.length, 0);
  delete data.samples[150].frameSeconds;
  const missing = scoreRoverMotion(data, limits);
  assert.equal(result(missing, 'MOTION01'), 'unmeasured');
  assert.deepEqual(missing.clocks.missingRateClockIndices, [150]);
});

test('matches six identical wheel names through unique mesh IDs even when child order changes', () => {
  const data = fixture();
  assert.equal(new Set(data.samples[0].wheels.map((w) => w.name)).size, 1);
  for (let i = 1; i < data.samples.length; i += 2) data.samples[i].wheels.reverse();
  const report = scoreRoverMotion(data, limits);
  assert.equal(result(report, 'MOTION05'), 'pass');
  assert.ok(report.metrics.maxWheelError < 1e-10);
  assert.equal(report.wheelIdentity.legacyIndexedDiagnosticOnly, false);
});

test('retains a true queue-underflow acceleration failure with the corrected clock and identity', () => {
  const data = fixture(),
    before = data.samples[149],
    empty = data.samples[150];
  empty.render.speed = 0;
  empty.render.traceAvailable = false;
  empty.render.position = { ...before.render.position };
  empty.render.odometer = before.render.odometer;
  for (const w of empty.wheels)
    w.spin = -(empty.render.odometer + w.side * empty.render.heading * 0.95) / 0.325;
  const report = scoreRoverMotion(data, limits);
  assert.equal(result(report, 'MOTION03'), 'fail');
  assert.ok(report.metrics.maxAcceleration > limits.acceleration);
  assert.ok(report.metrics.maxDeceleration > limits.deceleration);
  assert.equal(report.clocks.rate, 'recorded-engine-frameSeconds');
});

test('legacy indexed wheel comparisons remain explicitly diagnostic and never certify wheel identity', () => {
  const data = fixture();
  data.version = 1;
  for (const sample of data.samples)
    for (const w of sample.wheels) {
      w.id = 'duplicated-wheel-name';
      delete w.identity;
    }
  const report = scoreRoverMotion(data, limits);
  assert.equal(result(report, 'MOTION05'), 'unmeasured');
  assert.equal(report.wheelIdentity.legacyIndexedDiagnosticOnly, true);
  assert.ok(report.metrics.maxWheelError < 1e-10);
  assert.ok(report.unmeasured.some((text) => text.includes('Legacy indexed')));
  data.version = 2;
  const invalidNew = scoreRoverMotion(data, limits);
  assert.equal(invalidNew.wheelIdentity.legacyIndexedDiagnosticOnly, false);
  assert.equal(result(invalidNew, 'MOTION05'), 'unmeasured');
});

test('fails continuous replay underruns even without a resync and leaves missing telemetry unmeasured', () => {
  const data = fixture();
  for (const sample of data.samples.slice(150)) sample.render.replayUnderruns = 1;
  const report = scoreRoverMotion(data, limits);
  assert.equal(result(report, 'MOTION04'), 'fail');
  assert.equal(report.metrics.unexpectedResyncs, 0);
  assert.equal(report.metrics.unexpectedReplayUnderruns, 1);
  for (const sample of data.samples) delete sample.render.replayUnderruns;
  assert.equal(result(scoreRoverMotion(data, limits), 'MOTION04'), 'unmeasured');
});

test('does not divide movement across an unsampled render frame by a single engine delta', () => {
  const data = fixture();
  for (const sample of data.samples.slice(150)) sample.renderSequence++;
  const report = scoreRoverMotion(data, limits);
  assert.equal(result(report, 'MOTION01'), 'unmeasured');
  assert.deepEqual(report.boundaries, [{ index: 150, kind: 'unsampled-render-frames', count: 1 }]);
  assert.equal(result(report, 'MOTION04'), 'unmeasured');
  assert.equal(report.gaps.length, 0);
});

test('trace gate rejects a false terminal declaration or mismatched actual derivative velocity', () => {
  const invalid = fixture();
  invalid.samples[150].render.trajectoryDeclarationValid = false;
  assert.equal(result(scoreRoverMotion(invalid, limits), 'MOTION06'), 'fail');
  const velocity = fixture();
  velocity.samples[150].render.expectedVelocity.x += 0.1;
  assert.equal(result(scoreRoverMotion(velocity, limits), 'MOTION06'), 'fail');
  const angular = fixture();
  angular.samples[150].render.expectedAngularVelocity += 0.1;
  assert.equal(result(scoreRoverMotion(angular, limits), 'MOTION06'), 'fail');
});

test('zero or clamped geometry with false positive velocity still fails the trace gate', () => {
  for (const mode of ['zero-span', 'upper-clamp', 'lower-clamp']) {
    const data = fixture();
    data.samples[150].render.expectedVelocity = { x: 0, z: 0 };
    data.samples[150].render.expectedSpeed = 0;
    data.samples[150].render.linearTrajectoryMode = mode;
    assert.equal(result(scoreRoverMotion(data, limits), 'MOTION06'), 'fail');
  }
});

test('stationary body cannot certify ghost odometer and matching wheel animation', () => {
  const data = fixture();
  for (const sample of data.samples) sample.render.position = { x: 0, y: 0, z: 0 };
  const report = scoreRoverMotion(data, limits);
  assert.equal(result(report, 'MOTION05'), 'fail');
  assert.ok(report.metrics.maxWheelError > 0.01);
  assert.ok(report.metrics.maxMileageError > 0.01);
});

test('stationary wheel arcs cannot hide fake mileage and metadata cannot replace body measurements', () => {
  const data = fixture();
  for (const sample of data.samples) {
    sample.render.position = { x: 0, y: 0, z: 0 };
    for (const w of sample.wheels) w.spin = (-w.side * sample.render.heading * 0.95) / 0.325;
  }
  const report = scoreRoverMotion(data, limits);
  assert.equal(result(report, 'MOTION05'), 'fail');
  assert.ok(report.metrics.maxWheelError < 1e-10);
  assert.ok(report.metrics.maxMileageError > 0.01);
  for (const sample of data.samples) delete sample.render.position;
  assert.equal(result(scoreRoverMotion(data, limits), 'MOTION05'), 'unmeasured');
});

test('emergency stop telemetry remains an unexpected boundary without hiding hard-stop rate failures', () => {
  const data = fixture();
  for (const sample of data.samples.slice(150)) sample.render.emergencyStops = 1;
  data.samples[150].render.emergencyStop = {
    time: 0.5,
    speed: 1.2,
    reason: 'blocked',
    legacy: false,
  };
  data.samples[150].render.speed = 0;
  const report = scoreRoverMotion(data, limits);
  assert.equal(result(report, 'MOTION04'), 'fail');
  assert.equal(result(report, 'MOTION03'), 'fail');
  assert.equal(report.metrics.unexpectedEmergencyStops, 1);
  assert.equal(report.boundaries.find((b) => b.kind === 'emergency-stop').index, 150);
  for (const sample of data.samples) delete sample.render.emergencyStops;
  assert.equal(result(scoreRoverMotion(data, limits), 'MOTION04'), 'unmeasured');
});

// Exercises the actual browser-installed reference without importing runtime math.
async function observeTraceReferences(traces) {
  const { installRoverMotionObserver } = await import('./rover-motion-observer.mjs');
  const keys = ['window', 'document', '__qaReferenceProduction', '__qaReferenceWorld'];
  const saved = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  try {
    let callback;
    const metadata = { isMobile: true };
    const root = {
      uniqueId: 9,
      metadata,
      isEnabled: () => true,
      computeWorldMatrix: () => undefined,
      getWorldMatrix: () => ({ m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }),
      getChildMeshes: () => [
        {
          uniqueId: 10,
          name: 'wheel',
          isVisible: true,
          metadata: { roverWheel: true },
          position: { x: 1 },
          rotation: { x: 0 },
        },
      ],
    };
    globalThis.document = { hidden: false };
    globalThis.__qaReferenceProduction = {
      data: {
        units: {
          rover: {
            motion: {
              position: { x: 0, y: 0, z: 0 },
              heading: 0,
              odometer: 0,
              path: [],
              waypoint: 0,
            },
          },
        },
      },
    };
    globalThis.__qaReferenceWorld = { terrainChart: 'raster' };
    globalThis.window = {
      scene: {
        getTransformNodeByName: () => root,
        isActiveMesh: () => true,
        getEngine: () => ({ getDeltaTime: () => 16 }),
        onAfterRenderObservable: {
          add(fn) {
            callback = fn;
            return fn;
          },
          remove() {
            return undefined;
          },
        },
      },
    };
    await installRoverMotionObserver({
      roverId: 'rover',
      productionModule:
        'data:text/javascript,export function useProductionStore(){return globalThis.__qaReferenceProduction}',
      worldModule: 'data:text/javascript,export default globalThis.__qaReferenceWorld',
      navigationModule:
        'data:text/javascript,export function sceneGroundNavigation(){return {engineOrigin:{x:0,z:0},ground:{}}}',
    });
    for (const trace of traces) {
      metadata.renderedTraceSample = structuredClone(trace);
      callback();
    }
    return window.__TERRAFORM_ROVER_QA__.rover.stop().samples.map((s) => s.render);
  } finally {
    for (const key of keys) {
      const previous = saved.get(key);
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    }
  }
}

test('exact paid09 endpoint samples retain their positive one-sided velocities without tolerance changes', async () => {
  const cases = [
    {
      index: 603,
      trace: {
        from: {
          position: {
            x: 4.608237001434481,
            y: 242.67686301044148,
            z: 38.13549498175302,
          },
          heading: -8.895502292672777,
          speed: 0.9326019612403924,
          angularVelocity: 0,
          odometer: 1682.0710803297961,
          turnOdometer: 59.71993294561952,
          time: 0.5,
        },
        to: {
          position: {
            x: 4.630834219673734,
            y: 242.67858965851457,
            z: 38.17412637482253,
          },
          heading: -8.895502292672777,
          speed: 0.8576019612403972,
          angularVelocity: 0,
          odometer: 1682.1158354278582,
          turnOdometer: 59.71993294561952,
          time: 0.55,
        },
        elapsed: 0.049999999999999975,
        duration: 0.050000000000000044,
        timeScale: 1,
      },
      reportedSpeed: 0.8576019612403973,
      reportedHeading: -2.6123169695492714,
    },
    {
      index: 998,
      trace: {
        from: {
          position: {
            x: 4.754617715392386,
            y: 242.68723047243063,
            z: 38.38574219531271,
          },
          heading: -11.78097245096163,
          speed: 0,
          angularVelocity: 0,
          odometer: 1682.360995802498,
          turnOdometer: 62.46112959599398,
          time: 0.1,
        },
        to: {
          position: {
            x: 4.7539106086113225,
            y: 242.68710609826087,
            z: 38.38503508853236,
          },
          heading: -11.78097245096163,
          speed: 0.04000000000000001,
          angularVelocity: 0,
          odometer: 1682.361995802498,
          turnOdometer: 62.46112959599398,
          time: 0.15000000000000002,
        },
        elapsed: 0.05,
        duration: 0.05000000000000002,
        timeScale: 1,
      },
      reportedSpeed: 0.04,
      reportedHeading: 0.7853981633974483,
    },
    {
      index: 1007,
      trace: {
        from: {
          position: {
            x: 4.748253754361893,
            y: 242.686111104902,
            z: 38.379378234283664,
          },
          heading: -11.78097245096163,
          speed: 0.12000000000000002,
          angularVelocity: 0,
          odometer: 1682.3699958024981,
          turnOdometer: 62.46112959599398,
          time: 0.25,
        },
        to: {
          position: {
            x: 4.743304006893349,
            y: 242.68524048571336,
            z: 38.37442848681329,
          },
          heading: -11.78097245096163,
          speed: 0.16000000000000003,
          angularVelocity: 0,
          odometer: 1682.3769958024982,
          turnOdometer: 62.46112959599398,
          time: 0.30000000000000004,
        },
        elapsed: 0.050000000000000024,
        duration: 0.050000000000000044,
        timeScale: 1,
      },
      reportedSpeed: 0.16,
      reportedHeading: 0.7853981633974483,
    },
  ];
  const references = await observeTraceReferences(cases.map((c) => c.trace));
  for (const [i, ref] of references.entries()) {
    const sample = cases[i];
    assert.ok(ref.referenceArcRemaining > 0, `sample ${sample.index} is strictly before endpoint`);
    assert.ok(ref.expectedSpeed > 0, `sample ${sample.index} velocity was incorrectly clamped`);
    assert.ok(Math.abs(ref.expectedSpeed - sample.reportedSpeed) < 1e-8);
    const error = Math.hypot(
      ref.expectedVelocity.x + Math.sin(sample.reportedHeading) * sample.reportedSpeed,
      ref.expectedVelocity.z + Math.cos(sample.reportedHeading) * sample.reportedSpeed
    );
    assert.ok(error < 3e-8, `sample ${sample.index} vector mismatch ${error}`);
  }
});

test('relative Hermite reference is invariant under large accumulated-odometer translation', async () => {
  const traces = [0, 2 ** 40].map((base) => ({
    from: {
      position: { x: 0, y: 0, z: 0 },
      heading: -Math.PI / 2,
      speed: 0.5625,
      angularVelocity: 0,
      odometer: base,
      turnOdometer: 0,
    },
    to: {
      position: { x: 0.0625, y: 0, z: 0 },
      heading: -Math.PI / 2,
      speed: 0.4375,
      angularVelocity: 0,
      odometer: base + 0.0625,
      turnOdometer: 0,
    },
    elapsed: 0.12499999999999999,
    duration: 0.125,
    timeScale: 1,
  }));
  const [near, far] = await observeTraceReferences(traces);
  assert.deepEqual(far.expectedVelocity, near.expectedVelocity);
  assert.equal(far.expectedSpeed, near.expectedSpeed);
  assert.equal(far.geometricFraction, near.geometricFraction);
  assert.ok(far.expectedSpeed > 0);
  assert.ok(far.referenceArcRemaining > 0);
});

test('relative endpoint evaluation preserves a genuine interior overshoot clamp and false-velocity failure', async () => {
  const base = 2 ** 40;
  const [ref] = await observeTraceReferences([
    {
      from: {
        position: { x: 0, y: 0, z: 0 },
        heading: -Math.PI / 2,
        speed: 10,
        angularVelocity: 0,
        odometer: base,
        turnOdometer: 0,
      },
      to: {
        position: { x: 1, y: 0, z: 0 },
        heading: -Math.PI / 2,
        speed: 0,
        angularVelocity: 0,
        odometer: base + 1,
        turnOdometer: 0,
      },
      elapsed: 0.5,
      duration: 1,
      timeScale: 1,
    },
  ]);
  assert.ok(ref.referenceArcRemaining < 0);
  assert.equal(ref.geometricFraction, 1);
  assert.equal(ref.expectedSpeed, 0);
  const data = fixture();
  Object.assign(data.samples[150].render, {
    expectedSpeed: ref.expectedSpeed,
    expectedVelocity: ref.expectedVelocity,
  });
  assert.equal(result(scoreRoverMotion(data, limits), 'MOTION06'), 'fail');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPolarRoverParked,
  polarOreExtractionPlan,
  choosePolarOperatorPosition,
  findReachablePolarOperatorPosition,
  canReusePolarDeliveryWindow,
  polarMotionClipDeadline,
  polarRoverAimTarget,
} from './polar-ore.mjs';

test('frozen custody requires completed braking, an empty replay trace and a settled queue', () => {
  const parked = {
    productionBusy: false,
    colony: { disabled: { d: true } },
    production: { units: { d: { motion: { speed: 0, angularVelocity: 0 } } } },
  };
  assert.equal(isPolarRoverParked(parked, 'd'), true);
  for (const change of [
    (s) => (s.production.units.d.motion.speed = 0.01),
    (s) => (s.production.units.d.motion.angularVelocity = 0.01),
    (s) => (s.production.units.d.motion.stepTrace = { points: [] }),
    (s) => (s.productionBusy = true),
    (s) => (s.colony.disabled.d = false),
    (s) => (s.production.units.d.motion.speed = NaN),
  ]) {
    const snapshot = structuredClone(parked);
    change(snapshot);
    assert.equal(isPolarRoverParked(snapshot, 'd'), false);
  }
});

test('delivery retries reuse proved extraction and never require a new reserve when stock exists', () => {
  assert.deepEqual(polarOreExtractionPlan(true, 6, 0), {
    stockTarget: 4,
    productionNeeded: 0,
    reuseEvidence: true,
  });
  assert.deepEqual(polarOreExtractionPlan(true, 4, 0), {
    stockTarget: 4,
    productionNeeded: 0,
    reuseEvidence: true,
  });
  assert.deepEqual(polarOreExtractionPlan(true, 3, 1), {
    stockTarget: 4,
    productionNeeded: 1,
    reuseEvidence: true,
  });
  assert.deepEqual(polarOreExtractionPlan(false, 0, 6), {
    stockTarget: 6,
    productionNeeded: 6,
    reuseEvidence: false,
  });
  assert.deepEqual(polarOreExtractionPlan(false, 6, 4), {
    stockTarget: 6,
    productionNeeded: 4,
    reuseEvidence: false,
  });
  assert.throws(() => polarOreExtractionPlan(true, 3, 0), /Insufficient finite reserve/);
});

test('operator planning stays five metres clear and prefers space beside the route', () => {
  const context = {
    foot: { x: 1, z: 0 },
    rover: { x: 0, z: 0 },
    route: [
      { x: 0, z: 0 },
      { x: 20, z: 0 },
    ],
    obstacles: [{ x: 0, z: 7, radius: 2 }],
    candidates: [
      { x: 4, y: 0, z: 0 },
      { x: 7, y: 0, z: 0 },
      { x: 0, y: 0, z: 7 },
      { x: 7, y: 0, z: 7 },
      { x: 9, y: NaN, z: 8 },
    ],
  };
  const before = structuredClone(context),
    chosen = choosePolarOperatorPosition(context);
  assert.deepEqual(chosen, { x: 7, y: 0, z: 7, routeGap: 7, score: Math.hypot(6, 7) });
  assert.deepEqual(context, before);
  assert.equal(
    choosePolarOperatorPosition({
      ...context,
      candidates: [
        { x: 4, y: 0, z: 0 },
        { x: 0, y: 0, z: 7 },
      ],
    }),
    null
  );
  assert.ok(choosePolarOperatorPosition({ ...context, candidates: [{ x: 7, y: 0, z: 0 }] }));
});
test('quiet motion deadline is fixed at eighteen seconds before any periodic twenty-second evidence work', () => {
  const started = 1200,
    deadline = polarMotionClipDeadline(started);
  assert.equal(deadline - started, 18000);
  assert.ok(deadline < started + 20000);
  assert.equal(polarMotionClipDeadline(started), deadline);
});

test('standing route trials skip blocked and unloaded destinations before selecting ready human route', async () => {
  const points = [
      { x: 7, y: 0, z: 0 },
      { x: 8, y: 0, z: 1 },
      { x: 9, y: 0, z: 2 },
    ],
    seen = [];
  const result = await findReachablePolarOperatorPosition(points, async (p) => {
    seen.push(p.x);
    return {
      status: p.x === 7 ? 'blocked' : p.x === 8 ? 'unloaded' : 'ready',
      reason: 'real planner result',
    };
  });
  assert.equal(result.point, points[2]);
  assert.deepEqual(seen, [7, 8, 9]);
  assert.deepEqual(
    result.trials.map((t) => t.status),
    ['blocked', 'unloaded', 'ready']
  );
  const bounded = await findReachablePolarOperatorPosition(
    points,
    async () => ({ status: 'blocked', reason: 'obstructed' }),
    2
  );
  assert.equal(bounded.point, null);
  assert.equal(bounded.trials.length, 2);
});

test('only paid current-runtime initial receipts may reuse partially assessed motion', () => {
  const context = {
    frame: 'north',
    suffix: 'initial',
    runtimeSourceSha256: 'r6',
    stagePassed: true,
  };
  const partial = {
    frame: 'north',
    window: 'initial',
    deliveryCompleted: true,
    runtimeSourceSha256: 'r6',
    score: { status: 'partially-assessed', assessed: { failed: 0 } },
  };
  assert.equal(canReusePolarDeliveryWindow(partial, context), true);
  assert.equal(canReusePolarDeliveryWindow(partial, { ...context, stagePassed: false }), false);
  assert.equal(
    canReusePolarDeliveryWindow(partial, { ...context, runtimeSourceSha256: 'r7' }),
    false
  );
  assert.equal(
    canReusePolarDeliveryWindow({ ...partial, deliveryCompleted: false }, context),
    false
  );
  assert.equal(
    canReusePolarDeliveryWindow(
      { ...partial, window: 'resumed' },
      { ...context, suffix: 'resumed' }
    ),
    false
  );
  assert.equal(
    canReusePolarDeliveryWindow(
      {
        ...partial,
        window: 'resumed',
        score: { status: 'assessed-gates-pass', assessed: { failed: 0 } },
      },
      { ...context, suffix: 'resumed' }
    ),
    true
  );
  assert.equal(
    canReusePolarDeliveryWindow(
      { ...partial, score: { status: 'needs-attention', assessed: { failed: 1 } } },
      context
    ),
    false
  );
});

test('rover framing offsets camera-right for cardinal and diagonal views', () => {
  for (const [camera, rover, expected] of [
    [
      { x: 0, z: 0 },
      { x: 0, y: 7, z: 10 },
      { x: 2.5, y: 7, z: 10 },
    ],
    [
      { x: 10, z: 0 },
      { x: 0, y: 3, z: 0 },
      { x: 0, y: 3, z: 2.5 },
    ],
    [
      { x: -4, z: -6 },
      { x: 4, y: 9, z: 0 },
      { x: 5.5, y: 9, z: -2 },
    ],
  ]) {
    const result = polarRoverAimTarget({ camera, rover });
    assert.deepEqual(result.point, expected);
    assert.ok(Math.abs(Math.hypot(result.offset.x, result.offset.z) - 2.5) < 1e-12);
    assert.ok(
      Math.abs((rover.x - camera.x) * result.offset.x + (rover.z - camera.z) * result.offset.z) <
        1e-12
    );
    assert.equal(result.direction, 'camera-right');
  }
});

test('framing keeps input poses unchanged and uses camera yaw when horizontally coincident', () => {
  const view = { rover: { x: 2, y: 8, z: 3 }, camera: { x: 2, z: 3, yaw: Math.PI / 2 } };
  const before = structuredClone(view),
    result = polarRoverAimTarget(view);
  assert.deepEqual(view, before);
  assert.equal(result.point.y, 8);
  assert.ok(Math.abs(result.point.x - 2) < 1e-12);
  assert.equal(result.point.z, 0.5);
  assert.equal(result.basis, 'camera-yaw-fallback');
  result.point.x = 99;
  assert.deepEqual(view, before);
  assert.throws(
    () => polarRoverAimTarget({ rover: { x: NaN, y: 0, z: 0 }, camera: { x: 0, z: 0 } }),
    /Finite camera/
  );
});

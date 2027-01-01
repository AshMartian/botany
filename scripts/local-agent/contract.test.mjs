import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { createControls } from './controls.mjs';
import {
  localURL,
  mapDistance,
  mapDelta,
  validateAction,
  buildAllowed,
  progressKey,
  walkKey,
  playerName,
  cachedTarget,
  cachedAutopilot,
  flightOutcome,
  cachedWalk,
  allowedWhilePaused,
  guardInteraction,
  guardPlayerButton,
  progressTracker,
  MAP_WIDTH,
  MAP_HEIGHT,
  CAP_CHART_EDGE,
  interactionSnapshot,
  lookInput,
  gatherInput,
  gatherAction,
  packCount,
  identitySnapshot,
} from './contract.mjs';
test('browser identity observations exclude social history, credentials and unknown future fields', () => {
  const input = { id: 'imposter', code: 'EWDSSUWB', name: 'Explorer', connection: 'connected',
    token: 'private-token', social: { messages: Array(200).fill({ text: 'HISTORY'.repeat(400) }) },
    peers: Array.from({ length: 32 }, (_, i) => ({ id: 'crew_' + i, name: 'Peer',
      pose: { x: i, y: 1, z: 2, yaw: 0, secret: 'private-token' }, social: 'HISTORY' })) };
  const result = runInNewContext('(' + identitySnapshot.toString() + ')("crew_self", input)', { input });
  assert.equal(result.id, 'crew_self');
  assert.equal(result.peerCount, 32);
  assert.equal(result.peers.length, 8);
  assert.equal(result.peers[1].pose.x, 1);
  assert.equal(result.social, undefined);
  assert.equal(result.token, undefined);
  assert.equal(JSON.stringify(result).includes('HISTORY'), false);
  assert.equal(JSON.stringify(result).includes('private-token'), false);
  assert.ok(JSON.stringify(result).length < 2000);
});
test('offline endpoints reject remote hosts, credentials and non-HTTP protocols', () => {
  for (const s of [
    'https://127.0.0.1',
    'http://example.com',
    'http://u:p@localhost',
    'file:///tmp/a',
  ])
    assert.throws(() => localURL(s));
  assert.equal(localURL('http://127.0.0.1:14175').port, '14175');
});
test('model input cannot become arbitrary evaluation or unbounded held input', () => {
  for (const s of [
    { action: 'eval' },
    { action: 'hold', key: 'KeyW', ms: 4000 },
    { action: 'hold', key: 'KeyM', ms: 1000 },
    { action: 'key', key: 'F12' },
    { action: 'click', ref: 'button' },
    { action: 'ground', x: NaN, y: 1 },
  ])
    assert.throws(() => validateAction(s));
  assert.equal(validateAction({ action: 'hold', key: 'KeyD', ms: 3000 }).ms, 3000);
});
test('paid construction requires outpost position and separation from shared depots', () => {
  const zone = { x: 500, z: 0, radius: 64 };
  assert.throws(() => buildAllowed({ position: { x: 0, z: 0 }, sites: [] }, zone));
  assert.throws(() =>
    buildAllowed(
      {
        position: { x: 500, z: 0 },
        sites: [{ owned: false, blueprint: 'storage_depot_01', x: 200, z: 0 }],
      },
      zone
    )
  );
  assert.doesNotThrow(() =>
    buildAllowed(
      {
        position: { x: 500, z: 0 },
        sites: [{ owned: false, blueprint: 'storage_depot_01', x: 0, z: 0 }],
      },
      zone
    )
  );
});
test('actual material access cannot silently fund the outpost from another player’s depot', () => {
  const zone = { x: 500, z: 0, radius: 64 };
  const state = {
    position: { x: 500, z: 0 },
    sites: [],
    materials: { sources: [{ id: 'shared', owned: false }] },
  };
  assert.throws(() => buildAllowed(state, zone), /shared storage/);
  assert.doesNotThrow(() =>
    buildAllowed({ ...state, materials: { sources: [{ id: 'earned', owned: true }] } }, zone)
  );
});
test('time passing alone cannot satisfy the progress detector', () => {
  const s = { position: { x: 1, z: 1 }, owned: [], pack: { iron: 1 }, ui: 'waiting', units: {} };
  assert.equal(progressKey({ ...s, clock: 1 }), progressKey({ ...s, clock: 100 }));
  assert.notEqual(progressKey(s), progressKey({ ...s, position: { x: 3, z: 1 } }));
});
test('walking follows measured camera-relative axes and rejects blocked calibration', () => {
  const at = { x: 0, z: 0 };
  assert.equal(walkKey({ x: 100, z: 1 }, at, { x: 1, z: 0 }, { x: 0, z: 1 }), 'KeyD');
  assert.equal(walkKey({ x: 100, z: 1 }, at, { x: -1, z: 0 }, { x: 0, z: -1 }), 'KeyA');
  assert.equal(walkKey({ x: 0, z: -100 }, at, { x: 1, z: 0 }, { x: 0, z: 1 }), 'KeyS');
  assert.throws(() => walkKey({ x: 1, z: 1 }, at, { x: 0, z: 0 }, { x: 0, z: 1 }));
  assert.equal(
    walkKey({ x: 2, z: 0 }, { x: MAP_WIDTH - 2, z: 0 }, { x: 1, z: 0 }, { x: 0, z: 1 }),
    'KeyD'
  );
  assert.equal(mapDelta(MAP_WIDTH - 2, 2), 4);
  assert.equal(mapDistance({ x: MAP_WIDTH * 2 - 2, z: 1 }, { x: 2, z: 1 }), 4);
});

test('callsigns are short player text and offline flight requires prepared neighbouring tiles', () => {
  assert.equal(playerName('  Harbor  '), 'Harbor');
  for (const name of ['', 'x'.repeat(25), 'bad\nname', '\nHarbor', '\u0085Harbor', null])
    assert.throws(() => playerName(name));
  const manifest = {};
  for (let x = 28; x <= 30; x++)
    for (let z = 28; z <= 30; z++) manifest[`patch_${z}_${x}.raw`] = 'verified';
  assert.deepEqual(cachedTarget(manifest, 3744, 3744, 1), { x: 3744, z: 3744 });
  assert.throws(() => cachedTarget(manifest, NaN, 3744));
  delete manifest['patch_30_30.raw'];
  assert.throws(() => cachedTarget(manifest, 3744, 3744, 1), /offline terrain/);
});

test('native flight and confirmed settings count as progress while camera jitter does not', () => {
  const s = {
    position: { x: 1, z: 1 },
    owned: [],
    pack: [],
    ui: 'same',
    units: {},
    ship: { mode: 'autopilot', position: { x: 1, y: 50, z: 1 } },
    camera: { name: 'ship', position: { x: 1, y: 55, z: 1 } },
  };
  assert.notEqual(
    progressKey(s),
    progressKey({ ...s, ship: { ...s.ship, position: { x: 10, y: 50, z: 1 } } })
  );
  assert.equal(
    progressKey(s),
    progressKey({ ...s, camera: { name: 'ship', position: { x: 1.001, y: 55.001, z: 1.001 } } })
  );
  assert.notEqual(
    progressKey(s),
    progressKey({ ...s, navigation: { waypoint: { x: 10, z: 20 } } })
  );
  assert.notEqual(progressKey(s), progressKey({ ...s, identity: { name: 'New callsign' } }));
});

test('terrain coverage follows quality, rejects invalid and polar points and wraps longitude', () => {
  const manifest = {};
  for (let x = -3; x <= 3; x++)
    for (let z = -3; z <= 3; z++)
      if (x * x + z * z <= 9) manifest[`patch_${29 + z}_${(144 + x) % 144}.raw`] = 'verified';
  assert.equal(mapDistance({ x: MAP_WIDTH - 1, z: 3744 }, { x: 1, z: 3744 }), 2);
  const check = (radius) => cachedTarget(manifest, 0, 3744, radius);
  assert.deepEqual(check(), { x: 0, z: 3744 });
  delete manifest['patch_29_141.raw'];
  assert.throws(() => check(), /offline terrain/);
  assert.doesNotThrow(() => check(2));
  delete manifest['patch_29_142.raw'];
  assert.throws(() => check(2), /offline terrain/);
  assert.doesNotThrow(() => check(1));
  for (const radius of [0, 1.5, 4, NaN]) assert.throws(() => check(radius), /radius/);
  for (const [x, z] of [
    [-1, 3744],
    [MAP_WIDTH, 3744],
    [0, -1],
    [0, MAP_HEIGHT],
  ])
    assert.throws(() => cachedTarget(manifest, x, z), /Mars map/);
  for (const z of [0, CAP_CHART_EDGE, MAP_HEIGHT - CAP_CHART_EDGE])
    assert.throws(() => cachedTarget(manifest, 0, z), /Polar/);
});

test('autopilot validates the native waypoint and short continuous flight path', () => {
  const manifest = {};
  const state = {
    terrainRadius: 1,
    ship: { piloting: true, position: { x: 3744, z: 3744 } },
  };
  assert.throws(() => cachedAutopilot(manifest, state), /waypoint/);
  state.navigation = { waypoint: { x: 4000, z: 4000 } };
  for (let x = 28; x <= 32; x++)
    for (let z = 28; z <= 32; z++) manifest[`patch_${z}_${x}.raw`] = 'verified';
  assert.doesNotThrow(() => cachedAutopilot(manifest, state));
  delete manifest['patch_31_29.raw'];
  assert.throws(() => cachedAutopilot(manifest, state), /offline terrain/);
  assert.throws(() => cachedAutopilot(manifest, { ...state, terrainChart: 'north' }), /Polar/);
});

test('walking can leave the original corridor only over bounded prepared terrain', () => {
  const manifest = {};
  for (let x = 68; x <= 75; x++)
    for (let z = 28; z <= 32; z++) manifest[`patch_${z}_${x}.raw`] = 'verified';
  const state = { position: { x: 9000, z: 3744 }, terrainRadius: 1, terrainChart: 'raster' };
  assert.deepEqual(cachedWalk(manifest, state, { x: 9400, z: 3744 }), { x: 9400, z: 3744 });
  delete manifest['patch_29_71.raw'];
  assert.throws(() => cachedWalk(manifest, state, { x: 9400, z: 3744 }), /offline terrain/);
  manifest['patch_29_71.raw'] = 'verified';
  assert.throws(() => cachedWalk(manifest, state, { x: 9520, z: 3744 }), /512 m/);
  assert.throws(
    () => cachedWalk(manifest, { ...state, terrainChart: 'north' }, state.position),
    /Polar/
  );
});

test('short cached walking checks the wrapped route rather than the whole map', () => {
  const manifest = {};
  for (const x of [142, 143, 0, 1])
    for (let z = 28; z <= 30; z++) manifest[`patch_${z}_${x}.raw`] = 'verified';
  const state = { position: { x: MAP_WIDTH - 8, z: 3744 }, terrainRadius: 1 };
  assert.deepEqual(cachedWalk(manifest, state, { x: 8, z: 3744 }), { x: 8, z: 3744 });
  delete manifest['patch_30_1.raw'];
  assert.throws(() => cachedWalk(manifest, state, { x: 8, z: 3744 }), /offline terrain/);
});

test('only explicit operators can inspect, checkpoint or adjust player preferences while paused', () => {
  for (const command of ['view', 'name', 'waypoint']) {
    assert.equal(allowedWhilePaused({ command, operator: true }), true);
    assert.equal(allowedWhilePaused({ command }), false);
  }
  for (const action of ['inspect', 'checkpoint']) {
    assert.equal(allowedWhilePaused({ command: 'act', action, operator: true }), true);
    assert.equal(allowedWhilePaused({ command: 'act', action, operator: 'true' }), false);
  }
  for (const action of ['open', 'close', 'track']) {
    assert.equal(allowedWhilePaused({ command: 'quest', action, operator: true }), true);
    assert.equal(allowedWhilePaused({ command: 'quest', action }), false);
  }
  assert.equal(allowedWhilePaused({ command: 'quest', action: 'turn-in', operator: true }), false);
  for (const command of ['walk_to', 'fly_to', 'ship', 'act'])
    assert.equal(allowedWhilePaused({ command, action: 'key', operator: true }), false);
});

test('raw inputs cannot bypass flight gates, leave the game, or treat G as regolith', () => {
  assert.throws(() => guardPlayerButton('Fly shuttle to destination'), /fly_to/);
  for (const label of ['Return to main menu', 'Return to menu', 'Leave colony'])
    assert.throws(() => guardPlayerButton(label), /Leaving/);
  const zone = { x: 0, z: 0, radius: 64 };
  const state = { position: zone, sites: [] };
  assert.throws(() => guardInteraction('KeyG', state, zone), /polar ice/);
  assert.doesNotThrow(() => guardInteraction('KeyG', { ...state, polarHarvest: true }, zone));
  assert.doesNotThrow(() => guardInteraction('KeyF', state, zone));
  const pilot = { ship: { piloting: true } };
  for (const key of ['KeyG', 'KeyF'])
    assert.throws(() => guardInteraction(key, pilot, zone), /exit the ship/);
  for (const key of ['KeyQ', 'KeyE']) assert.doesNotThrow(() => guardInteraction(key, pilot, zone));
});

test('the third no-op is detected from startup and an operator resets the baseline', () => {
  const s = { position: { x: 1, z: 1 }, ui: 'idle' };
  const track = progressTracker(s);
  assert.deepEqual([track(s), track(s), track(s)], [1, 2, 3]);
  assert.equal(track(s, true), 0);
  assert.equal(track(s), 1);
  assert.equal(track({ ...s, ui: 'changed' }), 0);
});

test('interaction observations expose bounded scalar fields without game objects or functions', () => {
  const rows = interactionSnapshot([{ text: 'Collect Regolith', key: 'f', targetId: 'terrain-1', disabled: false,
    resourceItemId: 'regolith', resourceDelta: 1, resourceIntent: 'Collect', cooldownReadyAt: 123,
    cooldownDurationMs: 800, pending: true, mesh: { secret: true }, run: () => {} },
    { text: 'Bad', key: { toString() { throw Error('No coercion'); } } }, { key: 'F', text: {} }]);
  assert.equal(rows.length, 1); assert.equal(rows[0].key, 'F'); assert.equal(rows[0].cooldownReadyAt, 123);
  assert.equal(rows[0].pending, true); assert.ok(!('mesh' in rows[0])); assert.ok(!('run' in rows[0]));
  assert.ok(Object.values(rows[0]).every((value) => ['string', 'number', 'boolean'].includes(typeof value)));
  assert.equal(interactionSnapshot(Array.from({ length: 50 }, () => ({ text: 'x', key: 'F' }))).length, 20);
});

test('look and gather inputs reject taps, oversized drags and unbounded strike budgets', () => {
  assert.deepEqual(lookInput({}), { dx: 0, dy: 80 });
  for (const body of [{ dx: 0, dy: 0 }, { dx: 7, dy: 0 }, { dx: 301, dy: 0 }, { dx: NaN }, { dy: '80' }]) assert.throws(() => lookInput(body));
  assert.deepEqual(gatherInput({}), { item: 'regolith', strikes: 3, seconds: 10 });
  for (const body of [{ strikes: 4 }, { strikes: 0 }, { strikes: 1.5 }, { seconds: 11 }, { seconds: 0 }, { item: '../save' }]) assert.throws(() => gatherInput(body));
  for (const command of ['look', 'gather']) assert.equal(allowedWhilePaused({ command, operator: true }), false);
});

const gatherZone = { x: 4256, z: 3744, radius: 64 };
function gatheringState() {
  return { position: { ...gatherZone }, sites: [], placing: false, view: 'ground', camera: { name: 'player', rotation: { x: 0, y: 0, z: 0 } },
    pack: [{ id: 'regolith', quantity: 0 }], interactions: [{ key: 'F', text: 'Collect Regolith', disabled: false,
      resourceItemId: 'regolith', resourceDelta: 1, resourceIntent: 'Collect', targetId: 'terrain-1' }] };
}
test('gathering requires matching positive offered F and protects outpost ownership', () => {
  const s = gatheringState();
  assert.equal(gatherAction(s, 'regolith', gatherZone).key, 'F');
  assert.equal(gatherAction(s, 'soil', gatherZone), null);
  for (const change of [{ key: 'E' }, { resourceDelta: -1 }, { resourceIntent: 'build' }])
    assert.equal(gatherAction({ ...s, interactions: [{ ...s.interactions[0], ...change }] }, 'regolith', gatherZone), null);
  assert.throws(() => gatherAction({ ...s, position: { x: 3744, z: 3744 } }, 'regolith', gatherZone), /outpost/);
  assert.throws(() => gatherAction({ ...s, sites: [{ x: 4260, z: 3744, owned: false }] }, 'regolith', gatherZone), /other players/);
  assert.throws(() => gatherAction({ ...s, sites: [{ id: 'terrain-1', x: 4300, z: 3744, owned: false }] }, 'regolith', gatherZone), /another player/);
  for (const change of [{ placing: true }, { ship: { piloting: true } }, { view: 'drone' }]) assert.throws(() => gatherAction({ ...s, ...change }, 'regolith', gatherZone));
  assert.equal(packCount([{ id: 'regolith', quantity: 2 }, { id: 'regolith', quantity: 4 }, { id: 'soil', quantity: 50 }], 'regolith'), 6);
});

test('native mining offers may omit yield but never override explicit zero or negative yield', () => {
  const s = gatheringState();
  for (const intent of ['collect', 'mine', 'dig', 'pickup']) {
    const action = { ...s.interactions[0], resourceItemId: 'iron', resourceIntent: intent };
    delete action.resourceDelta;
    assert.equal(gatherAction({ ...s, interactions: [action] }, 'iron', gatherZone).resourceItemId, 'iron');
    assert.equal(gatherAction({ ...s, interactions: [action] }, 'aluminium', gatherZone), null);
    for (const resourceDelta of [0, -1])
      assert.equal(gatherAction({ ...s, interactions: [{ ...action, resourceDelta }] }, 'iron', gatherZone), null);
  }
});

test('bounded native look rotation counts as action progress while jitter and unchanged aim still stall', () => {
  const s = { position: { x: 4256, z: 3744 }, ui: 'same', camera: { name: 'player', position: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: 0, z: 0 } } };
  const rotated = (x) => ({ ...s, camera: { ...s.camera, rotation: { x, y: 0, z: 0 } } });
  assert.equal(progressKey(s), progressKey(rotated(0.00001)));
  assert.notEqual(progressKey(s), progressKey(rotated(0.032)));
  const track = progressTracker(s);
  for (const x of [0.032, 0.064, 0.096]) assert.equal(track(rotated(x)), 0);
  assert.deepEqual([track(rotated(0.096)), track(rotated(0.096)), track(rotated(0.096))], [1, 2, 3]);
});

test('gather macro issues at most three normal presses and returns only actual personal gain', async (t) => {
  let clock = 1000; t.mock.method(Date, 'now', () => clock);
  const s = gatheringState(), presses = [];
  const page = { locator: () => ({ focus: async () => {} }),
    keyboard: { press: async (key) => { presses.push(key); s.pack[0].quantity++; } },
    waitForTimeout: async (ms) => { clock += ms; } };
  const control = createControls({ page, state: async () => structuredClone(s), config: { zone: gatherZone } });
  const result = await control({ command: 'gather', item: 'regolith', strikes: 3, seconds: 10 });
  assert.deepEqual(presses, ['KeyF', 'KeyF', 'KeyF']);
  assert.equal(result.gained, 3); assert.equal(result.before, 0); assert.equal(result.after, 3);
  assert.equal(result.stopReason, 'strike-limit'); assert.equal(result.status, 'progress');
});

test('gather never repeats an unconfirmed strike or invents gain from a visible offer', async (t) => {
  let clock = 1000; t.mock.method(Date, 'now', () => clock);
  const s = gatheringState(); let presses = 0;
  s.interactions[0].resourceIntent = 'mine'; delete s.interactions[0].resourceDelta;
  const page = { locator: () => ({ focus: async () => {} }), keyboard: { press: async () => { presses++; } }, waitForTimeout: async (ms) => { clock += ms; } };
  const control = createControls({ page, state: async () => structuredClone(s), config: { zone: gatherZone } });
  const result = await control({ command: 'gather' });
  assert.equal(presses, 1); assert.equal(result.gained, 0); assert.equal(result.status, 'blocked');
  assert.equal(result.stopReason, 'no-confirmed-pack-gain'); assert.ok(clock <= 11000);
  s.interactions[0].resourceItemId = 'soil';
  const mismatch = await control({ command: 'gather' });
  assert.equal(presses, 1); assert.equal(mismatch.stopReason, 'matching-action-unavailable');
});

test('look uses a native right drag, always releases it and measures actual rotation', async () => {
  const s = gatheringState(), buttons = []; let dragging = false;
  const page = { evaluate: async () => ({ x: 500, y: 300 }), waitForTimeout: async () => {}, mouse: {
    move: async () => { if (dragging) s.camera.rotation.x += 0.2; },
    down: async ({ button }) => { buttons.push(['down', button]); dragging = true; },
    up: async ({ button }) => { buttons.push(['up', button]); dragging = false; },
  } };
  const control = createControls({ page, state: async () => structuredClone(s), config: { zone: gatherZone } });
  assert.equal((await control({ command: 'look', dx: 0, dy: 80 })).changed, true);
  assert.deepEqual(buttons, [['down', 'right'], ['up', 'right']]);
  page.mouse.move = async () => { if (dragging) throw Error('Pointer failure'); };
  await assert.rejects(control({ command: 'look' }), /Pointer failure/);
  assert.equal(dragging, false);
});

test('flight arrival requires the actor and landed ship near the destination', () => {
  const target = { x: 4000, z: 3744 };
  const ship = Object.freeze({ landed: true, position: target, fuel: 0.6 });
  const near = Object.freeze({ position: target, ship });
  const remote = flightOutcome({ position: { x: 4200, z: 3744 }, ship }, target);
  assert.equal(remote.arrived, false);
  assert.equal(remote.status, 'blocked');
  assert.equal(remote.distanceRemaining, 0);
  assert.equal(remote.actorDistanceRemaining, 200);
  const first = flightOutcome(near, target);
  assert.equal(first.arrived, true);
  assert.equal(first.status, 'arrived');
  assert.deepEqual(flightOutcome(near, target), first);
  assert.equal(ship.fuel, 0.6);
  assert.equal(
    flightOutcome({ ...near, ship: { landed: true, anchor: target } }, target).arrived,
    true
  );
  assert.equal(flightOutcome({ ...near, ship: { position: target } }, target).arrived, false);
});

test('busy transfer and piloted autopilot cannot claim touchdown', () => {
  const target = { x: 4000, z: 3744 };
  for (const flight of [{ busy: true }, { piloting: true, mode: 'autopilot' }]) {
    const result = flightOutcome(
      { position: target, ship: { landed: true, position: target, ...flight } },
      target
    );
    assert.equal(result.arrived, false);
    assert.equal(result.status, 'in-flight');
  }
});

test('flight outcomes reject missing, nonfinite and out-of-map coordinates', () => {
  const target = { x: 4000, z: 3744 };
  const invalid = [
    undefined,
    {},
    { x: NaN, z: 3744 },
    { x: 4000, z: Infinity },
    { x: -1, z: 3744 },
    { x: MAP_WIDTH, z: 3744 },
    { x: 4000, z: -1 },
    { x: 4000, z: MAP_HEIGHT },
  ];
  for (const point of invalid) {
    const missingActor = flightOutcome(
      { position: point, ship: { landed: true, position: target } },
      target
    );
    assert.equal(missingActor.arrived, false);
    assert.equal(missingActor.status, 'blocked');
    assert.equal(missingActor.actorDistanceRemaining, null);
    const missingShip = flightOutcome(
      { position: target, ship: { landed: true, position: point } },
      target
    );
    assert.equal(missingShip.arrived, false);
    assert.equal(missingShip.distanceRemaining, null);
    assert.equal(
      flightOutcome({ position: target, ship: { landed: true, position: target } }, point).arrived,
      false
    );
  }
  assert.equal(flightOutcome({ position: target }, target).arrived, false);
});

test('flight arrival wraps the longitude seam and keeps the strict landing tolerance', () => {
  const target = { x: 0, z: 3744 };
  const state = {
    position: { x: MAP_WIDTH - 4, z: 3744 },
    ship: { landed: true, position: { x: 2, z: 3744 } },
  };
  const result = flightOutcome(state, target);
  assert.equal(result.arrived, true);
  assert.equal(result.actorDistanceRemaining, 4);
  assert.equal(result.distanceRemaining, 2);
  assert.equal(flightOutcome({ ...state, position: { x: 46, z: 3744 } }, target).arrived, false);
  assert.equal(
    flightOutcome({ ...state, ship: { landed: true, position: { x: 46, z: 3744 } } }, target)
      .arrived,
    false
  );
});

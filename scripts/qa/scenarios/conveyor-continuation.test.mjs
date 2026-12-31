import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  actualEntry,
  settlePlayerSave,
  connectionQuote,
  verifyConnectionPayment,
  paidLineConfig,
} from './conveyor-common.mjs';
import fixture from './conveyor-automation.mjs';
import cycle, { cycleRouteContract } from './conveyor-cycle.mjs';
import reading from './conveyor-reading.mjs';
import ui from './conveyor-ui.mjs';
import pan from './conveyor-pan.mjs';

for (const [name, make] of Object.entries({ cycle, reading, ui, pan })) {
  test(
    name + ' requires both exact continuation files and declares no new fixture assistance',
    () => {
      for (const options of [{}, { resume: 'save.json' }, { 'prior-report': 'report.json' }])
        assert.throws(() => make(options));
      const scenario = make({ resume: 'save.json', 'prior-report': 'report.json', touch: 'true' });
      assert.equal(scenario.mode, 'fixture');
      assert.equal(typeof scenario.run, 'function');
      assert.equal(typeof scenario.afterReload, 'function');
      assert.equal(scenario.inventory, undefined);
      assert.equal(scenario.layout, undefined);
      assert.equal(scenario.site, undefined);
    }
  );
}

test('actual entry hashes loaded document module independently of newer release metadata', async () => {
  const body = Buffer.from('actual loaded app'),
    logs = [];
  const qa = {
    log: (...args) => logs.push(args),
    page: {
      url: () => 'https://example.test:4175/?quality=low',
      viewportSize: () => ({ width: 390, height: 844 }),
      locator: () => ({ first: () => ({ getAttribute: async () => './assets/old-entry.js' }) }),
      context: () => ({
        request: {
          get: async (url) =>
            url.endsWith('/build-info.json')
              ? { json: async () => ({ revision: 'newer-release' }) }
              : { ok: () => true, body: async () => body },
        },
      }),
    },
  };
  await actualEntry(qa, 'observed');
  assert.equal(logs[0][1].moduleUrl, 'https://example.test:4175/assets/old-entry.js');
  assert.equal(logs[0][1].sha256, createHash('sha256').update(body).digest('hex'));
  assert.equal(logs[0][1].metadata.revision, 'newer-release');
});

const oldLine = {
  id: 'old',
  kind: 'belt',
  from: 'storage',
  to: 'refinery',
  bends: [],
  item: 'auto',
  auto: true,
  reserve: 0,
  fast: false,
  sections: 2,
  paidSections: 2,
  fromPort: 'out',
  toPort: 'in',
  paused: false,
  progress: 0.7,
};
const state = (wire, lines) => ({
  inventory: [{ id: 'wire', quantity: wire }],
  production: { lines },
});
const check = (name, condition) => assert.ok(condition, name);

test('wrong draft endpoint is rejected before payment', async () => {
  const qa = { check };
  const ui = {
    getByRole: (_, { name }) => ({
      getAttribute: async () => (name === 'Line source' ? 'pylon' : 'wrong'),
    }),
  };
  await assert.rejects(connectionQuote(qa, ui, 'wire', 'pylon', 'miner'), /draft-endpoints/);
});

test('one paid line accepts only correct endpoints, exact single debit and preserved old configuration', async () => {
  const before = state(88, [oldLine]),
    added = { id: 'new', kind: 'wire', from: 'pylon', to: 'miner' };
  const payment = { kind: 'wire', from: 'pylon', to: 'miner', cost: { wire: 3 }, before };
  const run = (after) => verifyConnectionPayment({ check, waitFor: async () => after }, payment);
  await run(state(85, [{ ...oldLine, progress: 0.9, reverse: false }, added]));
  await assert.rejects(run(state(84, [oldLine, added])), /connection-debited-once/);
  await assert.rejects(
    run(state(85, [oldLine, { ...added, to: 'processor' }])),
    /persisted-paid-endpoints/
  );
  await assert.rejects(
    run(state(85, [{ ...oldLine, fromPort: 'changed' }, added])),
    /previous-paid-configuration/
  );
  await assert.rejects(
    run(state(85, [oldLine, added, { ...added, id: 'duplicate' }])),
    /persisted-paid-endpoints/
  );
});

test('operational reverse/progress differ from paid route and material configuration', () => {
  assert.deepEqual(
    paidLineConfig([oldLine]),
    paidLineConfig([{ ...oldLine, reverse: false, progress: 0, status: 'Waiting' }])
  );
  assert.notDeepEqual(paidLineConfig([oldLine]), paidLineConfig([{ ...oldLine, paidSections: 3 }]));
  assert.notDeepEqual(
    paidLineConfig([oldLine]),
    paidLineConfig([{ ...oldLine, bends: [{ x: 2, z: 8 }] }])
  );
});

test('obsolete inline readout path is rejected before setup', () => {
  assert.throws(() => fixture({ readout: 'true' }), /conveyor-ui/);
  assert.equal(fixture({}).inventory.wire, 100);
});

test('cycle preflight rejects wrong rover endpoints/item or either non-Auto/missing belt', () => {
  const aliases = { miner: 'C', rover: 'D', storage: 'S', refinery: 'R', processor: 'B' };
  const snapshot = {
    production: {
      units: { D: { sourceId: 'C', destinationId: 'S', itemId: 'iron_ore' } },
      lines: [
        { kind: 'belt', from: 'S', to: 'R', auto: true, paused: false },
        { kind: 'belt', from: 'R', to: 'B', auto: true, paused: false },
      ],
    },
  };
  assert.equal(cycleRouteContract(snapshot, aliases).valid, true);
  for (const change of [{ sourceId: 'wrong' }, { destinationId: 'B' }, { itemId: 'silica_ore' }]) {
    const bad = structuredClone(snapshot);
    Object.assign(bad.production.units.D, change);
    assert.equal(cycleRouteContract(bad, aliases).valid, false);
  }
  for (const index of [0, 1])
    for (const change of [{ auto: false }, { to: 'wrong' }, { from: 'wrong' }, { paused: true }]) {
      const bad = structuredClone(snapshot);
      Object.assign(bad.production.lines[index], change);
      assert.equal(cycleRouteContract(bad, aliases).valid, false);
    }
  const missing = structuredClone(snapshot);
  missing.production.lines.pop();
  assert.equal(cycleRouteContract(missing, aliases).valid, false);
  assert.equal(cycleRouteContract(snapshot, {}).valid, false);
});

test('save convergence observes acknowledged player positions without forcing a save', async (t) => {
  const position = { x: 0.25, z: 0.5 };
  const samples = [];
  let reads = 0;
  const stores = new Map([
    ['player', {
      selfPlayer: { move: { forward: {}, speed: 0, rollSpeed: 0 } },
      getPlayerGlobalPosition() {
        return ++reads === 1 ? undefined : reads === 2 ? { x: 0, z: 0 } : position;
      },
    }],
    ['building', { worldBuild: false }],
  ]);
  const previous = globalThis.window;
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  globalThis.window = {
    __colonyStores: () => stores,
    __GAME_DEBUG__: { getState: () => ({ playerPosition: { x: 0, z: 0 } }) },
    __colonyGeographic: () => ({ x: 4608, z: 4608 }),
  };
  await settlePlayerSave({
    page: { evaluate: (read) => read(), waitForTimeout: async () => {} },
    log: (_, sample) => samples.push(sample.stable),
    check: (_, passed) => assert.equal(passed, true),
  });
  assert.deepEqual(samples, [0, 0, 1, 2, 3]);
});

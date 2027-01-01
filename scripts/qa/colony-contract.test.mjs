import test from 'node:test';
import assert from 'node:assert/strict';
import { validateScenario, measureLayout, durableLayout } from './colony-contract.mjs';
import scenario from './scenarios/colony-layout.mjs';

const fresh = () => ({
  mode: 'fresh',
  hypothesis: 'Starter kit can fund the next tool',
  async run() {
    // This test exercises validation only.
  },
});
test('controller-only input is explicit and cannot silently fall back to a misspelled mode', () => {
  assert.equal(validateScenario({ ...fresh(), input: 'gamepad' }).input, 'gamepad');
  assert.throws(() => validateScenario({ ...fresh(), input: 'game-pad' }), /input mode/);
  assert.equal(validateScenario({ ...fresh(), traceScreenshots: false }).traceScreenshots, false);
  assert.throws(() => validateScenario({ ...fresh(), traceScreenshots: 'false' }), /capture flag/);
});
test('fresh strategy trials reject each kind of setup assistance', () => {
  for (const setup of [
    { location: { latitude: 0, longitude: 0 } },
    { layout: [{ name: 'depot', blueprint: 'storage_depot_01', x: 0, z: 8 }] },
    { inventory: { iron: 1 } },
    { terrain: 'flat' },
    { clock: 0 },
  ])
    assert.throws(() => validateScenario({ ...fresh(), ...setup }), /Fresh runs cannot seed/);
  assert.equal(validateScenario(fresh()).mode, 'fresh');
});
test('starting fuel is a finite fixture-only tank fraction, including empty and full', () => {
  for (const startingFuel of [0, 0.1, 0.3, 0.6, 1]) {
    assert.throws(() => validateScenario({ ...fresh(), startingFuel }), /startingFuel/);
    assert.equal(validateScenario({ ...scenario(), startingFuel }).startingFuel, startingFuel);
  }
  for (const startingFuel of [null, '10', -0.1, 1.1, NaN, Infinity])
    assert.throws(() => validateScenario({ ...scenario(), startingFuel }), /startingFuel/);
});
test('fixtures reject ambiguous location and layout inputs before opening a browser', () => {
  const base = scenario();
  assert.equal(validateScenario({ ...base, terrain: 'flat' }).terrain, 'flat');
  assert.throws(() => validateScenario({ ...base, terrain: 'unknown' }), /Fixture terrain/);
  for (const location of [
    { latitude: 91, longitude: 0 },
    { latitude: 0, longitude: 180 },
    { latitude: NaN, longitude: 0 },
  ])
    assert.throws(() => validateScenario({ ...base, location }), /Location requires/);
  assert.throws(
    () => validateScenario({ ...base, layout: [base.layout[0], base.layout[0]] }),
    /unique/
  );
  assert.throws(
    () => validateScenario({ ...base, layout: [{ ...base.layout[0], x: Infinity }] }),
    /finite/
  );
  assert.throws(() => validateScenario({ ...base, inventory: { iron: -1 } }), /positive/);
  assert.equal(validateScenario(scenario({ variant: 'spread' })).layout[0].z, -24);
});
test('distance measurements use horizontal engine metres and retain slope separately', () => {
  const pairs = measureLayout([
    { name: 'a', position: { x: 0, y: 7, z: 0 } },
    { name: 'b', position: { x: 3, y: 19, z: 4 } },
  ]);
  assert.deepEqual(pairs, [
    { from: 'a', to: 'b', horizontalMetres: 5, heightDifferenceMetres: 12 },
  ]);
});
test('reload comparison tolerates rebasing but detects lost rotation and planetary anchors', () => {
  const site = {
    id: 'a',
    blueprintId: 'storage_depot_01',
    globalPosition: { x: 3744, y: 10, z: 3744 },
    position: { x: 5, y: 10, z: 5 },
    rotation: { x: 0, y: 1, z: 0, w: 0 },
  };
  assert.deepEqual(
    durableLayout([site]),
    durableLayout([{ ...site, position: { x: 0, y: 10, z: 0 } }])
  );
  assert.notDeepEqual(
    durableLayout([site]),
    durableLayout([{ ...site, rotation: { x: 0, y: 0, z: 0, w: 1 } }])
  );
  assert.notDeepEqual(
    durableLayout([site]),
    durableLayout([{ ...site, globalPosition: { x: 0, y: 10, z: 0 } }])
  );
});

test('optional first landing input is fresh-only', () => {
  const onArrival = async () => undefined;
  assert.equal(validateScenario({ ...fresh(), onArrival }).onArrival, onArrival);
  assert.throws(() => validateScenario({ ...scenario(), onArrival }), /onArrival/);
  assert.throws(() => validateScenario({ ...fresh(), onArrival: true }), /onArrival/);
});

test('declared gas fixtures use the crafting registry and unknown grants fail before adding', async () => {
  const { fixtureItems } = await import('./colony-session.mjs');
  const store = { createItemFromId: (id, quantity) => (id === 'iron' ? { id, quantity } : null) };
  const load = async () => ({
    createCraftedItem: (id, quantity) => ({ id, quantity, crafted: true }),
  });
  assert.deepEqual(await fixtureItems({ iron: 2, methane: 4, oxygen: 16 }, store, load), {
    iron: { id: 'iron', quantity: 2 },
    methane: { id: 'methane', quantity: 4, crafted: true },
    oxygen: { id: 'oxygen', quantity: 16, crafted: true },
  });
  await assert.rejects(
    fixtureItems({ missing: 1 }, store, load),
    /Unknown fixture inventory item: missing/
  );
  await assert.rejects(
    fixtureItems({ methane: 1 }, store, async () => ({ createCraftedItem: () => null })),
    /Unknown fixture inventory item: methane/
  );
});

test('prepared support deficits are bounded and fixture-only', () => {
  const base = scenario();
  assert.equal(
    validateScenario({ ...base, layout: [{ ...base.layout[0], supportOffset: -0.6 }] }).layout[0]
      .supportOffset,
    -0.6
  );
  for (const supportOffset of [NaN, -1.1, Infinity])
    assert.throws(
      () => validateScenario({ ...base, layout: [{ ...base.layout[0], supportOffset }] }),
      /finite/
    );
});

test('only fixtures may declare an initial durable clock', () => {
  const base = scenario();
  assert.equal(validateScenario({ ...base, clock: 840 }).clock, 840);
  for (const clock of [-1, NaN, Infinity])
    assert.throws(() => validateScenario({ ...base, clock }), /Fixture clock/);
});

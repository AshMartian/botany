import test from 'node:test';
import assert from 'node:assert/strict';
import {
  comparePolarMigration,
  qualifyPolarBaseline,
  polarCustodySnapshot,
  comparePolarCustody,
  comparePolarIrrigation,
  compareInactiveSiteAnchors,
} from './polar-ore-contracts.mjs';

test('inactive static elevations stay exact while active native support can repair', () => {
  const before = { spatial: { chart: 'north' }, sites: [
    { id: 'north-pipe', blueprintId: 'pipe_joint_01', geographicChart: 'north',
      globalPosition: { x: 18151, y: 240.4, z: 62 } },
    { id: 'south-depot', blueprintId: 'storage_depot_01', geographicChart: 'south',
      globalPosition: { x: 9217, y: 275.6, z: 8799 } },
  ] };
  const after = structuredClone(before);
  after.spatial.chart = 'south';
  after.sites[1].globalPosition.y = 275.7;
  assert.equal(compareInactiveSiteAnchors(before, after).pass, true);
  after.sites[0].globalPosition.y = 275.6;
  assert.equal(compareInactiveSiteAnchors(before, after).pass, false);
  const returned = structuredClone(before);
  returned.sites[1].globalPosition.y = 240.4;
  assert.equal(compareInactiveSiteAnchors(before, returned).pass, false);
});

test('travel retains water trunks, active farm inlets and finite lens addresses', () => {
  const before = {
    sites: [
      { id: 'pump', blueprintId: 'water_extractor_01' },
      { id: 'tank', blueprintId: 'water_tank_01' },
      { id: 'farm', blueprintId: 'hydroponics_01' },
    ],
    irrigation: [
      { id: 'pump', depositKey: '1,3', sourceId: null, links: [], status: 'Irrigating' },
      { id: 'tank', depositKey: null, sourceId: null, links: ['pump'], status: 'Filling' },
      { id: 'farm', depositKey: null, sourceId: 'tank', links: ['tank'], status: 'Irrigating' },
    ],
  };
  assert.equal(comparePolarIrrigation(before, structuredClone(before)).pass, true);
  const disconnected = structuredClone(before);
  disconnected.irrigation[1].links = [];
  disconnected.irrigation[2] = {
    ...disconnected.irrigation[2], sourceId: null, links: [], status: 'No pump in range',
  };
  assert.equal(comparePolarIrrigation(before, disconnected).pass, false);
  const full = structuredClone(before);
  full.irrigation[2] = { ...full.irrigation[2], sourceId: null, links: [], status: 'Pantry full' };
  assert.equal(comparePolarIrrigation(before, full).pass, true);
  const wrongLens = structuredClone(before);
  wrongLens.irrigation[0].depositKey = '2,3';
  assert.equal(comparePolarIrrigation(before, wrongLens).pass, false);
});
function paid() {
  return {
    counts: { Water: 9, 'Iron Ore': 2 },
    surfaceIceSpent: { ice: 7 },
    colony: { spent: { lens: 7 } },
    sources: [{ id: 'pump', blueprintId: 'water_extractor_01', capacity: 19, left: 12 }],
    production: {
      ore: {
        version: 1,
        deposits: {
          v: {
            itemId: 'silica_ore',
            center: { x: 2, y: -8, z: 3 },
            frame: 'north',
            capacity: 48,
            spent: 6,
          },
        },
        loose: { v: 1 },
        delivered: { iron_ore: 0, silica_ore: 4 },
      },
      excavation: {
        version: 1,
        patches: {
          old: {
            origin: { x: 1, y: -32, z: 1 },
            width: 8,
            depth: 8,
            nx: 2,
            nz: 2,
            heights: [0, 0, 0, 0],
            cuts: [{ id: 'physical' }],
          },
        },
      },
      groundSpent: { old: 22 },
      groundCapacity: { old: 360 },
      units: {
        c: {
          oreDepositId: 'v',
          oreCursor: 4,
          stock: { silica_ore: 2 },
          produced: { silica_ore: 6 },
        },
        d: {
          stock: {},
          cargo: { itemId: 'silica_ore', quantity: 2 },
          sourceId: 'c',
          destinationId: 's',
          itemId: 'silica_ore',
          energyWh: 170,
          chargedWh: 0,
          motion: {
            position: { x: 3, y: 10, z: 4 },
            phase: 'to-destination',
            odometer: 30,
            path: [],
          },
        },
        s: { stock: { silica_ore: 4 } },
      },
    },
  };
}
const ids = { miner: 'c', rover: 'd', storage: 's', vein: 'v' };
test('paid migration allows actual consumption but rejects finite-water/ore/ice refills and grants', () => {
  const before = paid(),
    after = paid();
  after.sources[0].left = 11;
  after.colony.spent.lens = 8;
  assert.equal(comparePolarMigration(before, after).pass, true);
  for (const change of [
    (s) => (s.production.ore.deposits.v.spent = 0),
    (s) => (s.sources[0].left = 19),
    (s) => (s.production.groundSpent.old = 0),
    (s) => (s.production.ore.loose.v = 10),
    (s) => (s.counts.Water = 99),
    (s) => (s.surfaceIceSpent.ice = 0),
    (s) => (s.production.units.d.stock.iron_ore = 9),
  ]) {
    const bad = paid();
    change(bad);
    assert.equal(comparePolarMigration(before, bad).pass, false);
  }
});
test('archived raster geometry and ore cannot be relabelled as new cap resources', () => {
  const before = paid();
  before.production.ore.deposits.v.frame = 'raster';
  const bad = structuredClone(before);
  bad.production.ore.deposits.v.frame = 'north';
  assert.equal(comparePolarMigration(before, bad).pass, false);
  const geometry = structuredClone(before);
  geometry.production.excavation.patches.old.origin.x = 100;
  assert.equal(comparePolarMigration(before, geometry).pass, false);
  const cap = structuredClone(before);
  cap.production.excavation.patches['cap-aeqd-v1:north:old'] =
    cap.production.excavation.patches.old;
  delete cap.production.excavation.patches.old;
  assert.equal(
    comparePolarMigration(before, cap, { patchKeyMap: { old: 'cap-aeqd-v1:north:old' } }).pass,
    false
  );
});
test('projected-cap qualification requires explicit paid before/after evidence and matching frame', () => {
  const state = paid(),
    q = {
      completed: true,
      inputSaveSha256: 'a'.repeat(64),
      targetFrame: 'north',
      before: state,
      after: state,
    },
    o = {
      chart: 'north',
      projectedAPI: true,
      terrainOrigin: { x: 4, z: 9 },
      geographicOrigin: { x: 40, z: 60 },
      state,
    };
  assert.equal(qualifyPolarBaseline(o, q).pass, true);
  assert.equal(qualifyPolarBaseline({ ...o, chart: 'raster' }, q).pass, false);
  assert.equal(qualifyPolarBaseline(o, undefined).pass, false);
  const reset = paid();
  reset.sources[0].left = 19;
  assert.equal(qualifyPolarBaseline({ ...o, state: reset }, q).pass, false);
});
test('paused polar custody includes every ledger and actual cargo/route/energy, not only unit totals', () => {
  const original = paid(),
    frozen = polarCustodySnapshot(original, ids);
  assert.equal(
    comparePolarCustody(frozen, polarCustodySnapshot(structuredClone(original), ids)).pass,
    true
  );
  for (const change of [
    (s) => (s.production.ore.deposits.v.spent = 0),
    (s) => s.production.units.d.cargo.quantity++,
    (s) => (s.production.units.d.destinationId = 'wrong'),
    (s) => s.production.units.d.motion.odometer++,
    (s) => s.production.ore.delivered.silica_ore++,
    (s) => (s.surfaceIceSpent.ice = 0),
    (s) => (s.production.excavation.patches.old.cuts = []),
  ]) {
    const bad = paid();
    change(bad);
    assert.equal(comparePolarCustody(frozen, polarCustodySnapshot(bad, ids)).pass, false);
  }
  assert.deepEqual(original, paid());
});
test('South mining may add its own records while North paused custody stays exact', async () => {
  const { polarRegionalCustody, comparePolarRegionalCustody } = await import(
    './polar-ore-contracts.mjs'
  );
  const before = paid();
  before.production.excavation.patches.old.frame = 'north';
  const frozen = polarRegionalCustody(before, ids, 'north'),
    south = structuredClone(before);
  south.production.ore.deposits.south = {
    itemId: 'iron_ore',
    frame: 'south',
    center: { x: 2, y: -8, z: 3 },
    capacity: 48,
    spent: 4,
  };
  south.production.ore.loose.south = 0.5;
  south.production.ore.delivered.iron_ore = 4;
  south.production.excavation.patches.south = {
    frame: 'south',
    origin: { x: 2, y: -32, z: 3 },
    heights: [0],
    cuts: [{ id: 'south-cut' }],
  };
  assert.equal(
    comparePolarRegionalCustody(frozen, polarRegionalCustody(south, ids, 'north')).pass,
    true
  );
  south.production.units.d.cargo.quantity = 1;
  assert.equal(
    comparePolarRegionalCustody(frozen, polarRegionalCustody(south, ids, 'north')).pass,
    false
  );
});

test('regional freeze permits authorized South ice harvest but detects reset North ice', async () => {
  const { polarRegionalCustody, comparePolarRegionalCustody } = await import(
    './polar-ore-contracts.mjs'
  );
  const before = paid();
  before.surfaceIceSpent = { 'polar-v1:water_ice:3:4': 1 };
  const north = polarRegionalCustody(before, ids, 'north'),
    after = structuredClone(before);
  after.surfaceIceSpent['polar-v1:frozen_co2:7:570'] = 1;
  assert.equal(
    comparePolarRegionalCustody(north, polarRegionalCustody(after, ids, 'north')).pass,
    true
  );
  after.surfaceIceSpent['polar-v1:water_ice:3:4'] = 0;
  assert.equal(
    comparePolarRegionalCustody(north, polarRegionalCustody(after, ids, 'north')).pass,
    false
  );
  assert.equal(
    comparePolarCustody(polarCustodySnapshot(before, ids), polarCustodySnapshot(after, ids)).pass,
    false
  );
});

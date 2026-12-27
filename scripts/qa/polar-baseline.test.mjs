import test from 'node:test';
import assert from 'node:assert/strict';
import { assessPolarBaseline } from './polar-baseline.mjs';
function fixture() {
  return {
    counts: { Iron: 2 },
    spatial: { projected: true, chart: 'north' },
    sites: [{ id: 'w', blueprintId: 'water_extractor_01' }],
    surfaceIceSpent: { 'polar-v1:water:0': 3 },
    colony: {
      settlers: 4,
      shortage: { active: false },
      waterProduced: { w: 17 },
      spent: { '1,3': 17 },
    },
    sources: [{ id: 'w', blueprintId: 'water_extractor_01', key: '1,3', capacity: 37, left: 20 }],
    production: {
      ore: {
        deposits: {
          old: {
            id: 'old',
            itemId: 'iron_ore',
            center: { x: 1, y: -8, z: 2 },
            frame: 'raster',
            capacity: 48,
            spent: 48,
          },
        },
        loose: { old: 1 },
        delivered: { iron_ore: 48, silica_ore: 0 },
      },
      excavation: {
        patches: {
          old: {
            frame: 'raster',
            origin: { x: 0, y: 0, z: 0 },
            width: 8,
            depth: 8,
            nx: 2,
            nz: 2,
            heights: [0, 0, 0, 0],
            cuts: [],
          },
        },
      },
      units: {
        C: { stock: { regolith: 1 }, produced: { regolith: 1 }, oreDepositId: 'old' },
        D: {
          stock: {},
          cargo: { itemId: 'iron_ore', quantity: 2 },
          energyWh: 80,
          motion: { odometer: 50, position: { x: 2, y: 0, z: 2 } },
        },
      },
      completed: { refine_iron_ore: 1 },
      hauled: 48,
      groundSpent: { old: 360 },
      groundCapacity: { old: 360 },
    },
  };
}
test('qualifies pose migration and actual elapsed water output without changing custody', () => {
  const before = fixture(),
    after = structuredClone(before);
  after.production.units.D.motion.position = { x: 600, y: 0, z: 30 };
  after.production.units.D.motion.speed = 0;
  after.colony.waterProduced.w = 17.2;
  after.sources[0].left = 19.8;
  assert.equal(assessPolarBaseline(before, after).pass, true);
});
test('rejects shifted pump identity even when spent dictionary and remaining quantity look unchanged', () => {
  const before = fixture(),
    after = structuredClone(before);
  after.sources[0].key = '0,3';
  const result = assessPolarBaseline(before, after);
  assert.equal(result.pass, false);
  assert.equal(
    result.checks.find((c) => c.id === 'water-pump-field-identities-retained').result,
    'fail'
  );
});
test('rejects archived ore reinterpretation, stock loss, granted inventory, ice reset and fake odometer', () => {
  const before = fixture(),
    after = structuredClone(before);
  after.production.ore.deposits.old.frame = 'north';
  after.production.units.C.stock = {};
  after.counts.Iron = 3;
  after.surfaceIceSpent = {};
  after.production.units.D.motion.odometer = 51;
  const result = assessPolarBaseline(before, after);
  for (const id of [
    'finite-history-retained',
    'whole-archived-ore-unchanged',
    'carried-inventory-unchanged',
    'buffers-and-mobile-custody-retained',
    'surface-ice-history-retained',
  ])
    assert.equal(result.checks.find((c) => c.id === id).result, 'fail');
});

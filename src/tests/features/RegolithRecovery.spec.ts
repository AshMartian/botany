import { expect, it } from 'vitest';
import { CraftingRegistry, recipeOutputs, possibleOutputs } from '@/models/building/CraftingRecipe';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  unitFor,
} from '@/models/machines/Production';
import {
  assay,
  metals,
  recoverSoil,
  validResidue,
  type Residue,
} from '@/models/machines/RegolithRecovery';
import { cycleSeconds } from '@/models/machines/ProcessorQueue';
import { describeQueue } from '@/views/gui/replicatorQueue';
import { emptyBays } from '@/models/machines/FactoryBays';

const wet = 'refine_iron';
const dry = 'recover_aluminium';
const lithium = 'recover_lithium';
const mill = { id: 'mill', blueprintId: 'refinery_01', position: { x: 0, y: 0, z: 0 } };

it('conserves each recovered element across mixed targets and thousands of threshold crossings', () => {
  const made: Record<string, number> = {};
  const recovered: Record<string, number> = {};
  let residue: Residue | undefined;
  for (let i = 0; i < 10000; i++) {
    const id = [wet, dry, lithium, 'refine_silicon'][i % 4];
    const recipe = CraftingRegistry.getById(id);
    const next = recoverSoil(id, residue);
    if (!recipe || !next) throw Error('missing recovery data');
    residue = next.residue;
    for (const key of metals) {
      const count = next.outputs[key] ?? 0;
      made[key] = (made[key] ?? 0) + count;
      const { ppm, wet, dry, item } = assay[key];
      recovered[key] =
        (recovered[key] ?? 0) +
        (recipe.inputs.Regolith * ppm * (recipe.inputs.Water ? wet : dry)) / 100;
      if (
        made[key] * item + residue[key] !== recovered[key] ||
        residue[key] < 0 ||
        residue[key] >= item ||
        count < (recipeOutputs(recipe)[key] ?? 0) ||
        count > possibleOutputs(recipe)[key]
      )
        throw Error('Conservation failure at ' + i + ' for ' + key);
    }
  }
  expect(made).toEqual({ iron: 14220, silicon: 19789, aluminium: 26720, lithium: 4468 });
});

it('three standard washes and the lithium order take the same time and leave identical residues', () => {
  const wash = recoverSoil(wet, undefined, 3);
  expect(wash).toEqual(recoverSoil(lithium));
  expect(cycleSeconds(lithium)).toBe(3 * cycleSeconds(wet));
  expect(wash?.outputs).toEqual({ iron: 3, silicon: 4, aluminium: 5, lithium: 1 });
  expect(wash?.residue).toEqual({ iron: 240000, silicon: 509000, aluminium: 246400, lithium: 5 });
  expect(recoverSoil('refine_iron_ore')).toBeUndefined();
});

it('does not mint material during preview, idle time, missing inputs, or a power cut', () => {
  let state = newProduction();
  const u = unitFor(state, mill.id);
  Object.assign(u, {
    recipeId: wet,
    batches: 1,
    refinery: { auto: false, goal: 'iron', allowRegolith: true },
    stock: { regolith: 15, iron_ore: 2 },
  });
  const tick = (seconds: number, power = 1) => {
    for (let i = 0; i < seconds; i++) advanceProduction(state, [mill], () => power, {});
  };
  tick(40);
  expect(u.residue).toBeUndefined();
  u.stock.water = 1;
  tick(19);
  tick(30, 0);
  expect(u.residue).toBeUndefined();
  expect(u.stock.regolith).toBe(15);
  state = restoreProduction(JSON.parse(JSON.stringify(state)));
  tick(1);
  const paid = state.units.mill;
  expect(paid.stock).toEqual({
    iron: 1,
    silicon: 1,
    aluminium: 1,
    regolith: 0,
    water: 0,
    iron_ore: 2,
  });
  expect(paid.residue).toEqual({ iron: 80000, silicon: 503000, aluminium: 288800, lithium: 135 });
  const before = JSON.stringify(paid.residue);
  tick(40);
  expect(JSON.stringify(paid.residue)).toBe(before);
  expect(state.completed).toEqual({ refine_iron: 1 });
});

it('keeps an interrupted long order and its correct ETA, and rejects malformed remainders', () => {
  const state = newProduction();
  const u = unitFor(state, mill.id);
  Object.assign(u, {
    recipeId: wet,
    batches: 1,
    stock: { regolith: 60, water: 4 },
    upcoming: [{ recipeId: lithium, batches: 1, progress: 44 }],
  });
  const restored = restoreProduction(JSON.parse(JSON.stringify(state)));
  const before = JSON.stringify(restored);
  expect(describeQueue(restored.units.mill, true, 1, 1, true).time).toBe('ETA 36s');
  expect(JSON.stringify(restored)).toBe(before);
  const carry = recoverSoil(wet)?.residue;
  if (!carry) throw Error('No carry');
  for (const lithium of [-1, 0.3, 400, Infinity]) {
    u.residue = { ...carry, lithium };
    expect(validResidue(u.residue)).toBe(false);
    expect(() => restoreProduction(state)).toThrow();
  }
});

it('only blocks a mill on an occupied side belt if that metal is actually due, and reloads bonus cargo', () => {
  const state = newProduction(),
    u = unitFor(state, mill.id);
  const site = { ...mill, blueprintId: 'industrial_factory_01', factoryLayout: 1 as const };
  u.bays = emptyBays();
  u.bays[0] = { kind: 'mill', recipeId: wet, batches: 3, progress: 0 };
  u.stock = { regolith: 45, water: 3 };
  u.belts = [
    { from: 0, to: -1, item: 'lithium', cargo: { quantity: 1, progress: 0 }, off: true },
    { from: 0, to: -1, item: 'silicon', off: true },
  ];
  const run = (n: number) => {
    for (let i = 0; i < n; i++) advanceProduction(state, [site], () => 1, {});
  };
  run(20);
  expect(u.belts[1].cargo?.quantity).toBe(1);
  u.belts[1].off = false;
  run(24);
  expect(state.completed.refine_iron).toBe(2);
  expect(u.bays[0].status).toMatch(/output belt/);
  expect(u.residue?.lithium).toBe(270);
  expect(u.stock.silicon).toBe(1);
  expect(u.belts[1].cargo?.quantity).toBe(2);
  expect(
    restoreProduction(JSON.parse(JSON.stringify(state))).units.mill.belts?.[1].cargo?.quantity
  ).toBe(2);
  u.belts[0].off = false;
  run(24);
  expect(state.completed.refine_iron).toBe(3);
  expect(u.residue?.lithium).toBe(5);
  expect(() => restoreProduction(JSON.parse(JSON.stringify(state)))).not.toThrow();
});

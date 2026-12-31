import { expect, it } from 'vitest';
import { BATTERY_KWH, dispatchFactoryEnergy } from '@/models/machines/FactoryEnergy';
import { emptyBays } from '@/models/machines/FactoryBays';
import {
  advanceProduction,
  newProduction,
  unitFor,
  restoreProduction,
  type ProductionSite,
} from '@/models/machines/Production';
import type { SiteLine } from '@/models/building/SitePlan';

const site = (id: string, blueprintId = 'industrial_factory_01'): ProductionSite => ({
  id,
  blueprintId,
  factoryLayout: blueprintId === 'industrial_factory_01' ? 1 : undefined,
  position: { x: 0, y: 0, z: 0 },
});
const plant = site('a'),
  generator = site('sun', 'solar_array_01');
const line = (from: string, to: string, kind: 'wire' | 'belt' = 'wire'): SiteLine => ({
  from,
  to,
  id: from + '-' + to + '-' + kind,
  kind,
  item: 'iron',
  sections: 1,
  paused: false,
  progress: 0,
  reserve: 0,
  bends: [],
  fast: false,
});
const build = () => {
  const state = newProduction();
  const unit = unitFor(state, 'a');
  unit.bays = emptyBays();
  unit.bays[0] = { kind: 'mill', recipeId: 'refine_iron_ore', batches: 5, progress: 0 };
  unit.bays[1] = { kind: 'press', recipeId: 'craft_wire', batches: 2, progress: 0 };
  unit.belts = [{ from: 0, to: 1, item: 'iron' }];
  unit.stock = { iron_ore: 10 };
  state.lines = [line('sun', 'a')];
  return { state, unit };
};
const step = (state: ReturnType<typeof newProduction>, seconds: number) => {
  const sites = [plant, generator];
  for (let i = 0; i < seconds; i++) {
    const power = dispatchFactoryEnergy(state, sites, {});
    advanceProduction(
      state,
      sites,
      () => 1,
      {},
      undefined,
      undefined,
      1,
      power.gridEfficiency,
      power
    );
  }
};
it('accounts for motor work and freezes orders on loss of charge', () => {
  const { state, unit } = build();
  step(state, 21);
  expect(unit.meter?.usedKwh).toBeCloseTo((11.5 * 21) / 3600, 10);
  expect(unit.meter?.chargeKwh).toBeCloseTo((0.5 * 21) / 3600, 10);
  expect(unit.belts?.[0].cargo?.progress).toBeCloseTo(0.25);
  const wire = state.lines?.[0];
  if (!wire) throw Error('missing supply');
  wire.paused = true;
  step(state, 1);
  expect(unit.bays?.[1]?.status).toBe('Power deficit');
  expect(unit.meter?.powered).toEqual([0]);
  expect(unit.belts?.[0].cargo?.progress).toBe(0.5);
  step(state, 24);
  const used = unit.meter?.usedKwh;
  const restored = restoreProduction(JSON.parse(JSON.stringify(state)));
  step(restored, 5);
  expect(restored.units.a.meter?.usedKwh).toBe(used);
  expect(restored.units.a.bays?.[0]?.progress).toBe(unit.bays?.[0]?.progress);
  restored.lines = [line('sun', 'a')];
  step(restored, 70);
  expect(restored.units.a.stock.wire).toBeGreaterThanOrEqual(3);
});
it('retains a pileup at a stopped press, then drains it without changing material totals', () => {
  const { state, unit } = build();
  const press = unit.bays?.[1];
  if (!press) throw Error('missing press');
  press.off = true;
  step(state, 100);
  expect(unit.meter?.drawKw).toBe(5.5);
  expect(unit.bays?.[0]?.status).toBe('Waiting for output belt');
  expect(unit.stock.iron_ore).toBe(4);
  expect(press.received?.iron).toBe(2);
  expect(unit.belts?.[0].cargo).toEqual({ quantity: 1, progress: 1 });
  const restored = restoreProduction(JSON.parse(JSON.stringify(state)));
  const second = restored.units.a.bays?.[1];
  if (!second) throw Error('missing saved press');
  second.off = false;
  step(restored, 130);
  expect(restored.units.a.stock.wire).toBe(6);
  expect(restored.units.a.stock.iron_ore).toBe(0);
  expect(second.received?.iron).toBe(1);
  expect(restored.completed.refine_iron_ore).toBe(5);
});
it('shares a generator on branching or cyclic cables, caps packs and isolates a cut relay', () => {
  const { state, unit } = build();
  const sites = [
    plant,
    site('b'),
    generator,
    site('p', 'power_pylon_01'),
    site('q', 'power_pylon_01'),
  ];
  state.lines = [
    line('sun', 'p'),
    line('p', 'q'),
    line('q', 'p'),
    line('q', 'a'),
    line('q', 'b'),
    line('sun', 'a'),
  ];
  const other = unitFor(state, 'b');
  other.bays = emptyBays();
  other.bays[0] = { kind: 'assembler', batches: 1, progress: 0 };
  dispatchFactoryEnergy(state, sites, {});
  expect(unit.meter?.inputKw).toBe(6);
  expect(other.meter?.inputKw).toBe(6);
  dispatchFactoryEnergy(state, sites, { p: true });
  expect(other.meter?.connected).toBe(false);
  state.lines.push(line('a', 'b'));
  dispatchFactoryEnergy(state, sites, { p: true });
  expect(other.meter?.connected).toBe(false);
  expect(unit.meter?.inputKw).toBe(12);
  for (let i = 0; i < 250; i++) dispatchFactoryEnergy(state, sites, { a: true });
  expect(other.meter?.chargeKwh).toBe(BATTERY_KWH);
  expect(unit.meter?.inputKw).toBe(0);
  expect(unit.meter?.drawKw).toBe(0);
});
it('bills the sending plant once per external conveyor and never charges a stopped belt', () => {
  const { state, unit } = build();
  state.lines?.push(line('a', 'b', 'belt'));
  const sites = [generator, plant, site('b')];
  const external = state.lines?.[1],
    belt = unit.belts?.[0];
  if (!external || !belt) throw Error('missing belts');
  external.fast = true;
  const active = dispatchFactoryEnergy(state, sites, {});
  expect(active.line(external.id)).toBe(true);
  expect(unit.meter?.demandKw).toBe(13.5);
  external.paused = true;
  belt.off = true;
  const paused = dispatchFactoryEnergy(state, sites, {});
  expect(unit.meter?.drawKw).toBe(11);
  expect(paused.belt('a', belt)).toBe(false);
  expect(paused.line(external.id)).toBe(false);
});

it('continues powering a new section after its first metered tick and a reload', () => {
  const state = newProduction();
  const unit = unitFor(state, 'a');
  unit.expanded = 2;
  unit.bays = emptyBays(2);
  unit.bays[8] = { kind: 'press', recipeId: 'craft_wire', batches: 1, progress: 0 };
  unit.stock = { iron: 2 };
  state.lines = [line('sun', 'a')];
  step(state, 1);
  expect(unit.meter?.powered).toContain(8);
  const restored = restoreProduction(JSON.parse(JSON.stringify(state)));
  step(restored, 25);
  expect(restored.units.a.stock.wire).toBe(3);
  expect(restoreProduction(JSON.parse(JSON.stringify(restored))).units.a.stock.wire).toBe(3);
});

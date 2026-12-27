import { expect, it } from 'vitest';
import { emptyBays } from '@/models/machines/FactoryBays';
import { dispatchFactoryEnergy } from '@/models/machines/FactoryEnergy';
import { activeFreight, setManualFreight, switchAutopilot } from '@/models/machines/FreightOrders';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  unitFor,
  type ProductionSite,
} from '@/models/machines/Production';

const site = (id: string, blueprintId: string, x: number, z = 0): ProductionSite => ({
  id,
  blueprintId,
  position: { x, y: 0, z },
});
const pit = site('pit', 'excavator_01', -28);
const rig = site('rig', 'hauler_01', 1, 6);
const mill = site('mill', 'replicator_01', 24);
const surface = { engineOrigin: { x: 0, z: 0 }, ground: { obstacles: [], sample: () => 0 } };
const copy = (value: unknown) => restoreProduction(JSON.parse(JSON.stringify(value)));
function setup() {
  const state = newProduction();
  unitFor(state, pit.id).stock.iron_ore = 9;
  Object.assign(unitFor(state, mill.id), { recipeId: 'refine_iron_ore', batches: 1 });
  const truck = unitFor(state, rig.id);
  switchAutopilot(truck, true);
  const step = () => advanceProduction(state, [pit, rig, mill], () => 1, {}, surface);
  return { state, truck, step };
}

it('extracts finite ground, honors reserves, runs two mill orders through two depots and stops', () => {
  const factory = { ...site('factory', 'industrial_factory_01', 32), factoryLayout: 1 as const };
  const sites = [
    pit,
    site('out', 'storage_depot_01', -15),
    rig,
    site('in', 'storage_depot_01', 15),
    factory,
    site('power', 'solar_array_01', 32, 14),
    site('extra', 'solar_array_01', -28, 14),
  ];
  let state = newProduction();
  state.lines = [
    ['pit', 'out'],
    ['in', 'factory'],
    ['power', 'factory'],
  ].map(([from, to]) => ({
    from,
    to,
    id: from + '-' + to,
    kind: from === 'power' ? 'wire' : 'belt',
    sections: 2,
    item: 'regolith',
    reserve: from === 'pit' ? 2 : 0,
    bends: [],
    fast: false,
    progress: 0,
    paused: false,
  }));
  const machine = unitFor(state, 'factory');
  machine.bays = emptyBays();
  machine.bays[0] = { kind: 'mill', recipeId: 'refine_iron', batches: 2, progress: 0 };
  machine.stock.water = 2;
  machine.belts = [
    { from: -1, to: 0, item: 'regolith' },
    { from: -1, to: 0, item: 'water' },
  ];
  switchAutopilot(unitFor(state, rig.id), true);
  let debits = 0;
  const trips: number[] = [];
  let last = 0;
  for (let i = 0; i < 600; i++) {
    const power = dispatchFactoryEnergy(state, sites, {});
    advanceProduction(
      state,
      sites,
      () => 1,
      {},
      {
        ...surface,
        excavate: () => {
          debits++;
          return true;
        },
      },
      undefined,
      1,
      power.gridEfficiency,
      power
    );
    const u = state.units.rig;
    if (u.cargo && !last) {
      expect(activeFreight(u)).toEqual({
        sourceId: 'out',
        destinationId: 'in',
        itemId: 'regolith',
      });
      trips.push(u.cargo.quantity);
      state = copy(state);
    }
    last = u.cargo?.quantity ?? 0;
    const units = state.units;
    const buffers = Object.values(units).reduce((n, b) => n + (b.stock.regolith ?? 0), 0);
    const staged =
      (units.factory.belts?.[0]?.cargo?.quantity ?? 0) +
      (units.factory.bays?.[0]?.received?.regolith ?? 0);
    expect(
      (units.factory.stock.water ?? 0) +
        (units.factory.belts?.[1]?.cargo?.quantity ?? 0) +
        (units.factory.bays?.[0]?.received?.water ?? 0) +
        (state.completed.refine_iron ?? 0)
    ).toBe(2);
    expect(buffers + staged + last + 15 * (state.completed.refine_iron ?? 0)).toBe(debits);
  }
  expect(state.hauled).toBe(30);
  expect(trips.length).toBeGreaterThanOrEqual(8);
  expect(trips.reduce((sum, quantity) => sum + quantity, 0)).toBe(30);
  expect(state.units.factory.stock.iron).toBe(2);
  expect(state.units.pit.stock.regolith).toBeGreaterThanOrEqual(2);
  expect(state.units.rig.sourceId).toBeUndefined();
  expect(state.units.rig.status).toMatch(/Autopilot/);
  expect(state.units.rig.motion?.odometer).toBeGreaterThan(65);
});

it('takes only outstanding demand after a manual top-up during approach', () => {
  const { state, truck, step } = setup();
  step();
  expect(truck.dispatchQuantity).toBe(2);
  state.units.mill.stock.iron_ore = 1;
  for (let i = 0; i < 80 && !truck.cargo; i++) step();
  expect(truck.cargo?.quantity).toBe(1);
  for (let i = 0; i < 100; i++) step();
  expect(state.hauled).toBe(1);
  expect(state.completed.refine_iron_ore).toBe(1);
});

it('drops an empty assignment after cancellation, but delivers loaded freight and resumes the saved route', () => {
  const { state, truck, step } = setup();
  const manual = { sourceId: 'mill', destinationId: 'pit', itemId: 'iron' };
  setManualFreight(truck, manual);
  switchAutopilot(truck, true);
  step();
  state.units.mill.batches = 0;
  for (let i = 0; i < 55; i++) step();
  expect(truck.sourceId).toBeUndefined();
  expect(truck.cargo).toBeUndefined();
  state.units.mill.batches = 1;
  for (let i = 0; i < 60 && !truck.cargo; i++) step();
  expect(truck.cargo?.quantity).toBe(2);
  expect(() => setManualFreight(truck, manual)).toThrow(/cargo/);
  switchAutopilot(truck, false);
  expect(copy(state).units.rig.stopAfterDelivery).toBe(true);
  switchAutopilot(truck, true);
  expect(truck.stopAfterDelivery).toBeUndefined();
  switchAutopilot(truck, false);
  for (let i = 0; i < 80 && truck.cargo; i++) step();
  expect(state.hauled).toBe(2);
  expect(activeFreight(truck)).toEqual(manual);
  expect(truck.autopilot).toBeFalsy();
});

it('tries a different source if a nearer one has no approach, and never takes custody for a blocked destination', () => {
  const { state, truck } = setup();
  const near = site('near', 'excavator_01', 10);
  unitFor(state, 'near').stock.iron_ore = 7;
  const other = site('other', 'excavator_01', -10, -6);
  unitFor(state, 'other').stock.iron_ore = 7;
  const step = () =>
    advanceProduction(
      state,
      [pit, rig, mill, near, other],
      () => 1,
      {},
      {
        ...surface,
        ground: {
          obstacles: [],
          sample: ({ x, z }) =>
            Math.hypot(x - 10, z) < 8 || Math.hypot(x + 10, z + 6) < 8 || x > 16 ? null : 0,
        },
      }
    );
  step();
  expect(truck.blockedJobs?.[0].key).toContain('near');
  step();
  expect(copy(state).units.rig.blockedJobs?.[1].key).toContain('other');
  step();
  expect(truck.sourceId).toBe('pit');
  for (let i = 0; i < 75; i++) step();
  expect(truck.cargo).toBeUndefined();
  expect(state.hauled).toBe(0);
  expect(state.units.pit.stock.iron_ore).toBeGreaterThanOrEqual(9);
});

it('rejects malformed saved orders and leaves older route records intact', () => {
  const { state, truck, step } = setup();
  step();
  expect(copy(state).units.rig.dispatchQuantity).toBe(2);
  for (const dispatchQuantity of [-1, 0, 2.2, 5]) {
    truck.dispatchQuantity = dispatchQuantity;
    expect(() => copy(state)).toThrow(/freight/);
  }
  delete truck.dispatchQuantity;
  truck.manualRoute = { sourceId: 'x', destinationId: 'x', itemId: 'iron_ore' };
  expect(() => copy(state)).toThrow(/freight/);
  delete truck.manualRoute;
  delete truck.autopilot;
  delete truck.dispatchReason;
  expect(copy(state).units.rig.sourceId).toBe('pit');
});

it('drops a vanished destination while approaching off road and chooses a new consumer', () => {
  const { state, truck, step } = setup();
  step();
  expect(truck.destinationId).toBe('mill');
  const next = site('next', 'replicator_01', 18);
  Object.assign(unitFor(state, next.id), { recipeId: 'refine_iron_ore', batches: 1 });
  advanceProduction(state, [pit, rig, next], () => 1, {}, surface);
  expect(truck.destinationId).toBe('next');
  expect(truck.cargo).toBeUndefined();
});

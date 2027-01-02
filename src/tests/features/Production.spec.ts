import { expect, it } from 'vitest';
import {
  advanceProduction,
  groundDeposit,
  restoreProduction,
  newProduction,
  type ProductionSite,
} from '@/models/machines/Production';
import { polarDepositAt } from '@/models/terrain/PolarBiome';
import WorldManager from '@/models/terrain/WorldManager';
import { advanceGroundMotion, type HaulMotion } from '@/models/machines/HaulJob';

const sites: ProductionSite[] = [
  { id: 'b', blueprintId: 'replicator_01', position: { x: 0, y: 0, z: 0 } },
  {
    id: 'c',
    blueprintId: 'excavator_01',
    position: { x: 20, y: 0, z: 0 },
    globalPosition: { x: 20, y: 0, z: 0 },
  },
  { id: 'd', blueprintId: 'hauler_01', position: { x: 5, y: 0, z: 0 } },
  { id: 'store', blueprintId: 'storage_depot_01', position: { x: 10, y: 0, z: 0 } },
];
const power = () => 1;
it('restores legacy mobile jobs and rejects malformed bounded dynamics without changing cargo', () => {
  const state = newProduction();
  const motion: HaulMotion = {
    version: 1,
    position: { x: 0, y: 0, z: 0 },
    heading: 0,
    odometer: 0,
    path: [{ x: 0, y: 0, z: 10 }],
    waypoint: 0,
    phase: 'to-destination',
    dockSeconds: 2,
  };
  state.units.d = {
    stock: {},
    batches: 0,
    progress: 0,
    cargo: { itemId: 'iron_ore', quantity: 4, remaining: 0 },
    motion,
  };
  expect(restoreProduction(JSON.parse(JSON.stringify(state))).units.d.cargo?.quantity).toBe(4);
  advanceGroundMotion(motion, 1, { obstacles: [], sample: () => 0 });
  const saved = JSON.stringify(state);
  expect(restoreProduction(JSON.parse(saved)).units.d.motion).toEqual(motion);
  for (const corrupt of [
    (m: HaulMotion) => {
      m.speed = Infinity;
    },
    (m: HaulMotion) => {
      m.angularVelocity = 100;
    },
    (m: HaulMotion) => {
      m.stepTrace!.points[1].time = 0;
    },
    (m: HaulMotion) => {
      m.stepTrace!.points[1].position.x = NaN;
    },
    (m: HaulMotion) => {
      m.stepTrace!.points.push(m.stepTrace!.points[0]);
    },
  ]) {
    const candidate = JSON.parse(saved);
    corrupt(candidate.units.d.motion);
    expect(() => restoreProduction(candidate)).toThrow(/mobile job/);
    expect(candidate.units.d.cargo.quantity).toBe(4);
  }
  expect(JSON.stringify(state)).toBe(saved);
});
const ticks = (
  state: ReturnType<typeof newProduction>,
  seconds: number,
  actualSites = sites,
  powered: (site: ProductionSite) => number = power,
  polar: Record<string, number> = {}
) => {
  for (let i = 0; i < seconds; i++)
    advanceProduction(state, actualSites, powered, polar, {
      engineOrigin: { x: 0, z: 0 },
      ground: { sample: () => 0, obstacles: [] },
    });
};
it('charges fifteen regolith and one litre for each of ten timed fallback batches', () => {
  const state = newProduction();
  state.units.b = {
    stock: { regolith: 15, water: 1 },
    recipeId: 'refine_iron',
    batches: 10,
    progress: 0,
  };
  for (let batch = 0; batch < 10; batch++) {
    ticks(state, 19);
    expect(state.units.b.stock.iron ?? 0).toBe(batch);
    expect(state.units.b.stock.regolith).toBe(15);
    expect(state.units.b.stock.water).toBe(1);
    ticks(state, 1);
    expect(state.units.b.stock.iron).toBe(batch + 1);
    if (batch < 9) Object.assign(state.units.b.stock, { regolith: 15, water: 1 });
  }
  expect(state.units.b.stock).toEqual({ regolith: 0, water: 0, iron: 10, silicon:15, aluminium:19, lithium:3 });
  expect(state.completed.refine_iron).toBe(10);
  ticks(state, 100);
  expect(state.units.b.stock.iron).toBe(10);
});
it('pauses without power and preserves partial work over a save round trip', () => {
  let state = newProduction();
  state.units.b = {
    stock: { regolith: 15, water: 1 },
    recipeId: 'refine_iron',
    batches: 1,
    progress: 0,
  };
  ticks(state, 10);
  state = JSON.parse(JSON.stringify(state));
  ticks(state, 40, sites, () => 0);
  expect(state.units.b.progress).toBe(10);
  expect(state.units.b.stock.regolith).toBe(15);
  ticks(state, 20, sites, () => 0.5);
  expect(state.units.b.stock.iron).toBe(1);
});
it('stops extraction at buffer capacity and shares finite ground stock between excavators', () => {
  const state = newProduction();
  const miners = ['c', 'c2'].map((id) => ({ ...sites[1], id }));
  state.units.c = { stock: { regolith: 32 }, batches: 0, progress: 0 };
  ticks(state, 500, miners);
  expect(state.units.c.stock.regolith).toBe(32);
  expect(state.units.c2.stock.regolith).toBe(32);
  expect(Object.values(state.groundSpent).reduce((a, b) => a + b, 0)).toBe(32);
  expect(state.units.c.produced).toBeUndefined();
  expect(state.units.c2.produced).toEqual({ regolith: 32 });
  state.units.c2.stock.regolith = 0;
  const restored = restoreProduction(JSON.parse(JSON.stringify(state)));
  expect(restored.units.c2.produced?.regolith).toBe(32);
  ticks(restored, 5, miners);
  expect(restored.units.c2.produced?.regolith).toBe(33);
  restored.units.c2.produced = { regolith: NaN };
  expect(() => restoreProduction(restored)).toThrow(/collected-output/);
});
it('holds a processor batch when its output cannot fit and does not consume ingredients', () => {
  const state = newProduction();
  state.units.b = { stock: { iron: 64 }, recipeId: 'craft_wire', batches: 1, progress: 0 };
  ticks(state, 100);
  expect(state.units.b.stock).toEqual({ iron: 64 });
  expect(state.units.b.status).toMatch(/full/i);
  state.units.b.stock.iron = 2;
  ticks(state, 20);
  expect(state.units.b.stock.wire).toBe(3);
});
it('moves bounded cargo between zones and holds it when the destination fills or disappears', () => {
  const state = newProduction();
  state.units.c = { stock: { regolith: 8 }, batches: 0, progress: 0 };
  state.units.d = {
    stock: {},
    batches: 0,
    progress: 0,
    sourceId: 'c',
    destinationId: 'store',
    itemId: 'regolith',
  };
  const haulingPower = (site: ProductionSite) => (site.id === 'c' ? 0 : 1);
  for (let i = 0; i < 30 && !state.units.d.cargo; i++) ticks(state, 1, sites, haulingPower);
  expect(state.units.d.cargo?.quantity).toBe(4);
  expect(state.units.c.stock.regolith).toBe(4);
  ticks(
    state,
    40,
    sites.filter((s) => s.id !== 'store'),
    haulingPower
  );
  expect(state.units.d.cargo?.quantity).toBe(4);
  ticks(state, 80, sites, haulingPower);
  expect(state.units.store.stock.regolith).toBe(8);
  expect(state.hauled).toBe(8);
  expect(state.units.d.cargo).toBeUndefined();
});
it('shares the polar depletion ledger with manual harvesting and respects covering CO2', () => {
  const state = newProduction(),
    polar: Record<string, number> = {};
  const point = { x: 0, y: 0, z: WorldManager.WORLD_HEIGHT - 64 };
  const harvester = [
    { id: 'e', blueprintId: 'polar_harvester_01', position: point, globalPosition: point },
  ];
  const co2 = polarDepositAt(point, 'frozen_co2'),
    water = polarDepositAt(point, 'water_ice');
  expect(co2.left).toBeGreaterThan(0);
  polar[co2.key] = co2.capacity - 1;
  polar[water.key] = water.capacity - 1;
  ticks(state, 10, harvester, power, polar);
  expect(state.units.e.stock.frozen_co2).toBe(1);
  ticks(state, 10, harvester, power, polar);
  expect(state.units.e.stock.water_ice).toBe(1);
  ticks(state, 100, harvester, power, polar);
  expect(state.units.e.stock).toEqual({ frozen_co2: 1, water_ice: 1 });
  expect(polar[water.key]).toBe(water.capacity);
});

it('pins new quarry capacity without renewing a legacy depleted cell', () => {
  const state = newProduction(),
    site = sites.find((s) => s.blueprintId === 'excavator_01')!;
  const cell = groundDeposit(site, state.groundSpent, state.groundCapacity);
  expect(cell.capacity).toBe(360);
  ticks(state, 5, [site]);
  expect(state.groundCapacity?.[cell.key]).toBe(360);
  const restored = restoreProduction(JSON.parse(JSON.stringify(state)));
  expect(groundDeposit(site, restored.groundSpent, restored.groundCapacity).left).toBe(359);
  const legacy = newProduction();
  legacy.groundSpent[cell.key] = 120;
  ticks(legacy, 50, [site]);
  expect(legacy.units[site.id].stock.regolith ?? 0).toBe(0);
  expect(groundDeposit(site, legacy.groundSpent, legacy.groundCapacity)).toMatchObject({
    capacity: 120,
    left: 0,
  });
});

it('retains one completed Terr-C powered cycle while worker terrain is pending, then consumes it once', () => {
  const state = newProduction(),
    site = sites[1];
  state.units.c = { stock: {}, progress: 4, batches: 0 };
  let calls = 0;
  const nav = {
    engineOrigin: { x: 0, z: 0 },
    ground: { sample: () => 0, obstacles: [] },
    excavate: () =>
      ++calls < 3
        ? { itemReady: false, worked: false, pending: true, status: 'Preparing terrain' }
        : { itemReady: true, worked: true, status: 'One committed bucket' },
  };
  for (let i = 0; i < 2; i++) {
    advanceProduction(state, [site], power, {}, nav);
    expect(state.units.c.progress).toBe(5);
    expect(state.units.c.stock.regolith ?? 0).toBe(0);
    expect(Object.values(state.groundSpent).reduce((a, b) => a + b, 0)).toBe(0);
  }
  advanceProduction(state, [site], power, {}, nav);
  expect(state.units.c.stock.regolith).toBe(1);
  expect(state.units.c.progress).toBe(0);
  expect(Object.values(state.groundSpent).reduce((a, b) => a + b, 0)).toBe(1);
  advanceProduction(state, [site], power, {}, nav);
  expect(calls).toBe(3);
  expect(state.units.c.stock.regolith).toBe(1);
});


it('updates storage status through empty, partial, mixed full, reload and withdrawal without moving stock', () => {
  const depot = sites.find((site) => site.id === 'store')!;
  let state = newProduction();
  const cases: Array<{ stock: Record<string, number>; status: string }> = [
    { stock: {}, status: 'Storage ready' },
    { stock: { iron: 239 }, status: 'Storage ready' },
    { stock: { iron: 120, water: 120 }, status: 'Storage full' },
    { stock: { iron: 120, water: 119 }, status: 'Storage ready' },
    { stock: {}, status: 'Storage ready' },
  ];
  for (const { stock, status } of cases) {
    state.units.store = { stock: { ...stock }, batches: 0, progress: 0 };
    ticks(state, 1, [depot]);
    expect(state.units.store.status).toBe(status);
    expect(state.units.store.stock).toEqual(stock);
    if (status === 'Storage full') {
      state = restoreProduction(JSON.parse(JSON.stringify(state)));
      ticks(state, 1, [depot]);
      expect(state.units.store.status).toBe('Storage full');
      expect(state.units.store.stock).toEqual(stock);
    }
  }
});

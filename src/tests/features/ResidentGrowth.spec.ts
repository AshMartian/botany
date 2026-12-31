import { seedColony, freshStorage } from '../persistence/gameStorage';
import { beforeEach, expect, test } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { computePowerGridStats } from '@/stores/machineStore';
import { useColonyStore, readiness } from '@/stores/colonyStore';
import {
  routeWater,
  survey,
  pantryCapacity,
  FARM,
  TANK,
  EXTRACTOR,
  LANDER,
  type Site,
} from '@/models/machines/Irrigation';
import { allocateBeds, restoreResidents, swapRole } from '@/services/Residents';

freshStorage();

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});

test('retains valid later arrivals and repairs a double-booked workstation without reversing custom shifts', () => {
  const residents = restoreResidents(
    [
      { id: 1, home: 'tower', bed: 0 },
      { id: 1 },
      { id: 2, home: 'tower', bed: 1 },
      { id: 3, home: 'tower', bed: 1 },
      { id: 4 },
    ],
    4
  );
  const population = { residents, settlers: 8, nextResident: 5, clock: 0 };
  allocateBeds(population, ['tower', 'tower']);
  expect(residents.map((r) => r.id)).toEqual([1, 2, 3, 4]);
  expect(residents.map((r) => r.bed)).toEqual([0, 1, 2, 3]);
  expect(residents.map((r) => r.role)).toEqual(['tend', 'operate', 'tend', 'operate']);
  swapRole(residents, residents[0]);
  allocateBeds(population, ['tower', 'new']);
  expect(residents.map((r) => r.home)).toEqual([
    ...Array(4).fill('tower'),
    ...Array(4).fill('new'),
  ]);
  expect(residents.slice(0, 2).map((r) => r.role)).toEqual(['operate', 'tend']);
});

function district() {
  // Test utility topology independently from structural placement.
  const sites: Site[] = [];
  function add(blueprintId: string, count: number, z = 0) {
    for (let i = 0; i < count; i++)
      sites.push({ id: blueprintId + i, blueprintId, position: { x: i * 12, y: 0, z } });
  }
  add('residential_tower_01', 52);
  add('mycelium_dome_01', 9);
  add('industrial_factory_01', 20);
  add(LANDER, 1);
  add(TANK, 18);
  add(FARM, 21, 6);
  const wells = sites
    .filter((s) => s.blueprintId === TANK)
    .map((s) => ({ ...s.position, z: -6 }))
    .filter((p) => survey(p).left > 0)
    .slice(0, 11);
  expect(wells).toHaveLength(11);
  wells.forEach((position, i) => sites.push({ id: 'well' + i, blueprintId: EXTRACTOR, position }));
  // Keep each farm in hose range of the connected tanks.
  for (const s of sites) if (s.blueprintId === FARM) s.position.x *= 0.8;
  const generators = Array.from({ length: 70 }, (_, i) => ({
    id: 'wind' + i,
    blueprintId: 'wind_turbine_01',
  }));
  const grid = computePowerGridStats([...sites, ...generators]);
  expect(grid).toMatchObject({ totalDemandKw: 1252, totalGenerationKw: 1260, efficiency: 1 });
  const colony = useColonyStore();
  const d = colony.data;
  const tick = async () => {
    const routes = routeWater(
      sites,
      d.disabled,
      grid.efficiency,
      d.spent,
      d.stored,
      1,
      d.food < pantryCapacity(sites)
    );
    await colony.tick(sites, routes, grid.efficiency, grid.netPowerKw);
  };
  return { sites, d, tick };
}
test('the 208th resident arrives on a functioning water network and survives reload', async () => {
  const { sites, d, tick } = district();
  d.settlers = 207;
  d.food = pantryCapacity(sites);
  for (const s of sites) if (s.blueprintId === TANK) d.stored[s.id] = 24;
  expect(readiness(sites, d.disabled, d.stored, d.food, 1)).toMatchObject({
    capacity: 208,
    homes: 208,
    jobs: 214,
    recreation: 216,
    water: 432,
    food: 264,
  });
  await seedColony();
  for (let t = 0; t < 30; t++) {
    await tick();
    expect(d.settlers).toBe(t === 29 ? 208 : 207);
  }
  expect(Object.values(d.spent).reduce((a, b) => a + b, 0)).toBeGreaterThan(29);
  expect(d.shortage.active).toBe(false);
  expect(d.residents.some((r) => r.harvest > 0)).toBe(true);
  setActivePinia(createPinia());
  const saved = useColonyStore().data;
  expect(saved.residents).toHaveLength(208);
  expect(saved.nextResident).toBe(209);
  expect(new Set(saved.residents.map((r) => r.home + '-' + r.bed)).size).toBe(208);
  expect(saved.food).toBeCloseTo(d.food);
  const homes = [...new Set(saved.residents.map((r) => r.home))];
  allocateBeds(saved, homes.slice(1));
  expect(saved.residents.filter((r) => !r.home)).toHaveLength(4);
  allocateBeds(saved, [...homes.slice(1), 'replacement']);
  expect(saved.residents.filter((r) => r.home === 'replacement')).toHaveLength(4);
  expect(saved.nextResident).toBe(209);
});

// Full campaign timings are opt-in to keep the normal suite fast.
if (import.meta.env.VITE_GROWTH_STRESS === '1') {
  test('supports all 208 consecutive arrivals with replacement ice fields', async () => {
    const { sites, d, tick } = district();
    const tanks = sites.filter((s) => s.blueprintId === TANK);
    const pumps = sites.filter((s) => s.blueprintId === EXTRACTOR);
    const farms = sites.filter((s) => s.blueprintId === FARM);
    for (let t = 0; t < 7200 && d.settlers < 208; t++) {
      // Treat a freshly surveyed network as connected every two minutes.
      // Construction, terrain clearance and transfer costs are outside this test.
      if (t % 120 === 0) {
        for (const site of [...tanks, ...farms]) site.position.z += 60;
        const wells = tanks
          .map((tank) => ({ ...tank.position, z: tank.position.z - 6 }))
          .filter((p) => survey(p).left > 0);
        pumps.forEach((pump, i) => {
          if (wells[i]) pump.position = wells[i];
        });
      }
      await tick();
    }
    expect(d.settlers).toBe(208);
    expect(d.shortage.evacuated).toBe(0);
    expect(d.clock).toBe(6242);
    setActivePinia(createPinia());
    expect(useColonyStore().data.residents).toHaveLength(208);
  }, 150000);
}

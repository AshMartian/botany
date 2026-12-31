import { freshStorage } from '../persistence/gameStorage';
import { ExclusiveTestLocks } from '../persistence/exclusiveTestLocks';
import 'fake-indexeddb/auto';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { forestColony } from './ForestColony';
import { DOME, advanceBiology, newBiosphere, newHabitat } from '@/models/biology/Biosphere';
import { advanceGarden, gardenBeds, gardenStop } from '@/models/biology/Garden';
import { graftRoute } from '@/models/biology/Grafts';
import { domeNeighbors } from '@/models/biology/Union';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { newProduction, type ProductionSite } from '@/models/machines/Production';
import { districtRoutes } from '@/services/DistrictRoutes';
import { visitRoute } from '@/services/DomeVisits';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';

freshStorage();

let originalLocks: PropertyDescriptor | undefined;
beforeEach(() => {
  originalLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');
  // Exercise the preferred HTTPS ownership path for this long progression trial.
  // The real save protocol/commits remain; dedicated mutex tests cover the IDB fallback.
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: new ExclusiveTestLocks(),
  });
  localStorage.clear();
  setActivePinia(createPinia());
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0 }) });
});
afterEach(() => {
  if (originalLocks) Object.defineProperty(navigator, 'locks', originalLocks);
  else Reflect.deleteProperty(navigator, 'locks');
  vi.unstubAllGlobals();
});

it('grows a connected district from a single belt, including a saved, staffed garden shift', async () => {
  const run = await forestColony();
  const { production, buildings, step, report, colony } = run;
  expect(useMachineStore().powerGridStats).toMatchObject({ totalGenerationKw: 36, efficiency: 1 });
  expect(report().domes).toBe(1);
  for (const a of run.sites)
    for (const b of run.sites) {
      if (a === b) continue;
      const radius = (s: ProductionSite) =>
        BuildRegistry.getById(s.blueprintId)?.footprintRadius ?? 2;
      expect(
        Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z),
        a.id + '/' + b.id
      ).toBeGreaterThan(radius(a) + radius(b) + 128 / 127);
    }
  const until = async (t: number) => {
    while (colony.data.clock < t) {
      const before = colony.data.clock;
      await step();
      if (colony.data.clock <= before) throw Error('Colony clock stalled at ' + before);
    }
  };
  await until(305);
  expect(production.data.biology?.beds.iris.garden).toBeUndefined();
  expect(report().visits).toEqual(['Iris']);
  await step();
  expect(production.data.biology?.beds.iris.garden?.plots[0]?.crop).toBe('cap');
  // Reload the actual inventory, structures and settlement records mid-tour.
  expect(await colony.save()).toBe(true);
  const first = report();
  buildings.placedBuildings = [];
  colony.$reset();
  production.$reset();
  await buildings.initializeBuildingStore();
  expect(await production.load()).toBe(true);
  expect(report().domes).toBe(first.domes);
  expect(report().second).toBe(first.second);
  await step();
  expect(report().visits).toEqual(['Iris']);
  for (const phase of [19, 25, 29]) {
    await until(288 + phase);
    const r = colony.data.residents[0];
    const get = (id: string) => run.sites.find((s) => s.id === id);
    const home = get('home'),
      dome = get('iris');
    const { index } = gardenStop(phase);
    if (!home || !dome || index === undefined) throw Error('Missing visit');
    const pose = visitRoute(home, dome, r, colony.data.clock);
    const bed = gardenBeds[index];
    expect(pose.activity).toBe(1);
    expect(
      Math.hypot(home.position.x + pose.x - bed.x, home.position.z + pose.z - bed.z)
    ).toBeCloseTo(1.38);
    expect(production.data.biology?.beds.iris.garden?.plots[index]).toBeTruthy();
  }
  await until(932);
  expect(report()).toMatchObject({
    domes: 13,
    mature: 13,
    generation: 7,
    delivered: 32,
    settlers: 2,
  });
  expect(report().harvest).toBeGreaterThan(10);
  expect(report().received).toBeGreaterThan(1);
  expect(report().received).toBeLessThan(report().harvest);
  const { sites } = run;
  const state = production.data;
  const domes = sites.filter((s) => s.blueprintId === DOME);
  expect(state.lines?.map((l) => l.to)).toEqual(['iris']);
  expect(new Set(domes.map((s) => s.id)).size).toBe(13);
  for (const site of domes) {
    expect(state.biology?.beds[site.id]).toMatchObject({ growth: 1, health: 1, forest: 1 });
    expect(state.biology?.beds[site.id].pollinators).toBeGreaterThan(0);
    if (!site.parentDomeId) continue;
    const parent = domes.filter((s) => s.id === site.parentDomeId);
    expect(domeNeighbors(site, parent, state.biology).joints).toHaveLength(1);
  }
  const tips = domes.filter((s) => s.lineage?.generation === 7);
  expect(graftRoute(tips[0], tips[1], sites, state.lines ?? [])?.d).toBeCloseTo(29.11);
  const link = districtRoutes(sites, () => 0, [], state.lines).find(
    (l) => l.a.id === 'home' && l.b.id === 'iris'
  );
  expect(link?.length).toBeCloseTo(8.02);

  // No new regolith enters the reclaimer. When all queued soil runs out,
  // both the founder and its farthest living descendants begin to starve.
  await until(1850);
  const health = (id: string) => production.data.biology?.beds[id].health ?? 1;
  const low = tips.map((t) => health(t.id));
  expect(health('iris')).toBeLessThan(1);
  expect(low.every((v) => v > 0 && v < 1)).toBe(true);
  expect(production.data.units.iris.stock.soil).toBe(0);
  expect(
    await production.transact(({ production: draft }) => {
      draft.units.soil.stock.regolith = 12;
      return '';
    })
  ).toBe(true);
  await until(2150);
  expect(health('iris')).toBe(1);
  expect(tips.every((t, i) => health(t.id) > low[i])).toBe(true);
  // 2,150 ticks each traverse the real staged worker protocol and native commit path.
  // Allow the full durability trial to finish on the shared publisher; this is not an FPS gate.
}, 600000);

it('conserves nutrients at the reserve floor and stops transfers when a seam is disabled or lost', () => {
  const sites: ProductionSite[] = ['root', 'left', 'right'].map((id, i) => ({
    id,
    blueprintId: DOME,
    position: { x: [0, -13, 13][i], y: 0, z: 0 },
    parentDomeId: i ? 'root' : undefined,
  }));
  const state = newProduction();
  const b = (state.biology = newBiosphere());
  b.research = 96;
  for (const s of sites)
    b.beds[s.id] = {
      ...newHabitat(s.id),
      growth: 1,
      forest: 1,
      contained: true,
      nutrients: s.id === 'root' ? 31.15 : 2,
    };
  const { root, left, right } = b.beds;
  const tick = (off = '') =>
    advanceBiology(state, sites, (s) => Number(s.id !== off), { x: 0, z: 0 });
  tick();
  expect(root.nutrients).toBeCloseTo(30);
  expect(left.nutrients).toBeCloseTo(2.35);
  expect(right.nutrients).toBeCloseTo(2.35);
  root.nutrients = 58;
  right.health = 0;
  tick('left');
  expect(left.nutrients).toBeCloseTo(2.35);
  expect(right.nutrients).toBe(0);
  expect(root.nutrients).toBeCloseTo(57.85);
  sites[1].position.x = -40;
  tick();
  expect(left.nutrients).toBeCloseTo(2.2);
});

it('prioritizes short crops when food is scarce and preserves hand-managed beds', () => {
  const h = { ...newHabitat('new'), growth: 1, nutrients: 48 };
  advanceGarden(h, true, { index: 1, hungry: true });
  expect(h.garden?.plots[1]?.crop).toBe('cap');
  if (!h.garden) throw Error('Missing garden');
  h.garden.manual = true;
  advanceGarden(h, true, { index: 0, hungry: false });
  expect(h.garden.plots[0]).toBeNull();
  expect(h.nutrients).toBe(40);
});

it('credits a waiting harvest before earlier domes refill the pantry with wild fruit', async () => {
  const colony = useColonyStore(),
    production = useProductionStore();
  const b = newBiosphere();
  b.beds.first = { ...newHabitat('first'), forest: 1, nutrients: 30 };
  b.beds.last = { ...newHabitat('last'), garden: { plots: [null, null, null], produce: 2 } };
  await production.transact(({ production: draft }) => {
    draft.biology = b;
    return '';
  });
  await colony.edit((d) => {
    d.food = 23.99;
  });
  const sites = ['first', 'last'].map((id, x) => ({
    id,
    blueprintId: DOME,
    position: { x, y: 0, z: 0 },
  }));
  await colony.tick(sites, new Map(), 1, 0);
  expect(colony.data.gardenReceipts.last).toBeCloseTo(0.01);
});

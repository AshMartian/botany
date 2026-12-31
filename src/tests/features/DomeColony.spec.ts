import { seedProduction, seedColony, freshStorage } from '../persistence/gameStorage';
import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  DOME,
  advanceBiology,
  newBiosphere,
  newHabitat,
  gardenFood,
} from '@/models/biology/Biosphere';
import { manageGarden } from '@/models/biology/Garden';
import { quoteLine, type SiteLine } from '@/models/building/SitePlan';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  unitFor,
} from '@/models/machines/Production';
import { readiness, useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { visitRoute } from '@/services/DomeVisits';
import { SOL, restoreResidents } from '@/services/Residents';
import { NullEngine, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import { airlock } from '@/models/biology/Airlock';

freshStorage();

const make = (id: string, blueprintId: string, x: number, z = 0) => ({
  id,
  blueprintId,
  position: { x, y: 0, z },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'plan',
});
const home = make('home', 'habitat_dome_01', 0),
  dome = make('plant', DOME, 22),
  depot = make('s', 'storage_depot_01', -4);
const origin = { x: 0, z: 0 };
function start() {
  const state = newProduction();
  const bio = (state.biology = newBiosphere());
  bio.research = 96;
  const h = (bio.beds.plant = newHabitat('plant'));
  h.growth = 1;
  const advance = (n: number) => {
    for (let i = 0; i < n; i++) advanceBiology(state, [dome], () => 1, origin);
  };
  return { state, bio, h, advance };
}
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});

it('grows a wild understory, withers over four sols and leaves a dead shell after reload', () => {
  const { state, bio, h, advance } = start();
  advance(60);
  expect(h.forest).toBeGreaterThan(0);
  expect(h.forest).toBeLessThan(0.1);
  expect(h.pods).toBe(1);
  h.forest = 1;
  h.pollinators = 5;
  h.garden = { plots: [{ crop: 'cap', growth: 0.8 }, null, null], produce: 2 };
  advance(3.5 * SOL - 60);
  expect(h.health).toBeCloseTo(0.125);
  expect(h.forest).toBeCloseTo(0.5);
  expect(h.pollinators).toBeLessThan(5);
  const loaded = restoreProduction(JSON.parse(JSON.stringify(state)));
  for (let i = 0; i < SOL / 2; i++) advanceBiology(loaded, [dome], () => 1, origin);
  const remains = loaded.biology?.beds.plant;
  expect(remains).toMatchObject({
    health: 0,
    forest: 0,
    pods: 0,
    pollinators: 0,
    garden: { produce: 2, plots: [null, null, null] },
  });
  expect(gardenFood(remains)).toBe(0);
  loaded.units.plant.stock.soil = 1;
  advanceBiology(loaded, [dome], () => 1, origin);
  expect(loaded.units.plant.stock.soil).toBe(1);
  expect(remains?.health).toBe(0);
  expect(readiness([dome], {}, {}, 0, 1, loaded.biology)).toMatchObject({ jobs: 0, recreation: 0 });
  bio.beds.plant.health = 1.1;
  expect(() => restoreProduction(state)).toThrow(/biosphere/);
});

it.each(['soil', 'water'])(
  'recovers from a powered belt carrying %s and keeps the source reserve',
  (item) => {
    const { state, h } = start();
    const belt: SiteLine = {
      id: 'feed',
      from: 's',
      to: 'plant',
      item,
      kind: 'belt',
      reserve: 1,
      sections: 3,
      bends: [],
      progress: 0,
      paused: false,
      fast: false,
    };
    expect(quoteLine(belt, [depot, dome], []).issue).toBe('');
    state.lines = [belt];
    h.health = 0.5;
    unitFor(state, 's').stock[item] = 2;
    for (let i = 0; i < 10; i++) advanceProduction(state, [depot, dome], () => 1, {});
    expect(state.units.s.stock[item]).toBe(1);
    expect(h.nutrients).toBe(item === 'soil' ? 83 : 29);
    expect(h.health).toBeGreaterThan(0.5);
    expect(h.forest).toBeGreaterThan(0.075);
    h.health = 0;
    state.units.s.stock[item] = 2;
    for (let i = 0; i < 5; i++) advanceProduction(state, [depot, dome], () => 1, {});
    expect(state.units.s.stock[item]).toBe(2);
    expect(belt.status).toBe('Dome lost');
  }
);

it('walks to the garden, tends and replants, then takes a leisure shift among the trees', async () => {
  const { state, bio, h } = start();
  h.forest = 1;
  h.nutrients = 100;
  manageGarden(bio, dome.id, { kind: 'sow', index: 0, crop: 'cap' });
  const plant = h.garden?.plots[0];
  if (!plant) throw new Error('no plot');
  plant.growth = 1;
  const colony = useColonyStore();
  useProductionStore().data = state;
  const d = colony.data;
  const sites = [home, dome, make('tank', 'water_tank_01', -8)];
  d.settlers = 1;
  d.food = 6;
  d.stored.tank = 12;
  d.clock = 47;
  await seedColony();
  const tick = async () => {
    await seedProduction();
    await colony.tick(sites, new Map(), 1, 0);
    advanceBiology(state, sites, () => 1, origin, d);
  };
  await tick();
  const r = d.residents[0];
  expect(r.dome).toBe(dome.id);
  expect(visitRoute(home, dome, r, 62.5).z).toBeCloseTo(6.22);
  expect(visitRoute(home, dome, r, 70)).toMatchObject({ activity: 1, job: 'tend', floor: 1 });
  expect(visitRoute(home, dome, r, 70).x).toBeCloseTo(23.72);
  for (let i = 0; i < 21; i++) await tick();
  expect(h.garden?.produce).toBe(1);
  expect(h.garden?.plots[0]?.growth).toBeLessThan(0.2);
  expect(d.gardenReceipts.plant).toBe(1);
  expect(readiness(sites, {}, {}, 0, 1, bio)).toMatchObject({ jobs: 1, recreation: 6 });
  d.clock = 95;
  await seedColony();
  await tick();
  expect(r.dome).toBe(dome.id);
  expect(visitRoute(home, dome, r, 118)).toMatchObject({ job: 'gather', floor: 1, activity: 0 });
  sites.push(make('obstacle', 'storage_depot_01', 10, 8));
  d.clock = SOL - 1;
  await seedColony();
  await tick();
  expect(r.dome).toBeUndefined();
});

it('credits hand-picked food only once and retains overflow when the pantry is full', async () => {
  const { state, h } = start();
  h.garden = { plots: [null, null, null], produce: 5 };
  useProductionStore().data = state;
  const colony = useColonyStore();
  colony.data.food = 23;
  await seedColony();
  await seedProduction();
  await colony.tick([dome], new Map(), 1, 0);
  expect(colony.data.gardenReceipts.plant).toBe(1);
  expect(colony.data.food).toBe(24);
  setActivePinia(createPinia());
  useProductionStore().data = state;
  const reloaded = useColonyStore();
  reloaded.data.food = 0;
  await seedColony();
  await reloaded.tick([dome], new Map(), 1, 0);
  await reloaded.tick([dome], new Map(), 1, 0);
  expect(reloaded.data.food).toBe(4);
  expect(reloaded.data.gardenReceipts.plant).toBe(5);
});

it('cycles both seals before a walking gardener crosses them in either direction', () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const arch = new TransformNode('route', scene);
    arch.position.x = dome.position.x;
    const lock = airlock(arch);
    const r = restoreResidents([{ id: 1, home: 'home', bed: 0 }], 1)[0];
    const crossings = [0, 0];
    for (let i = 0; i < 480; i++) {
      const t = i * 0.1;
      const p = visitRoute(home, dome, r, t);
      if (i % 2 === 0) lock.sense([new Vector3(p.x, 0.11, p.z)]);
      lock.update(t, 0.1);
      if (Math.abs(p.x - 22) > 0.25) continue;
      [7.82, 4.65].forEach((z, j) => {
        if (Math.abs(p.z - z) < 0.15) {
          expect(lock.folds[j].isEnabled(), 'seal ' + j + ' at ' + t).toBe(false);
          crossings[j]++;
        }
      });
    }
    expect(crossings.every((n) => n >= 2)).toBe(true);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

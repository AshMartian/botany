import { expect, it } from 'vitest';
import {
  newHabitat,
  GLASSHOUSE,
  advanceBiology,
  newBiosphere,
  soilAt,
  validBiosphere,
  splitGround,
} from '@/models/biology/Biosphere';
import { advanceStands, newStand, sowOutside } from '@/models/biology/Outdoor';
import {
  readChunk,
  packChunk,
  chunkOrigin,
  standCenter,
  forestStats,
  standAt,
  newForest,
  period,
  capacity,
} from '@/models/biology/ForestGrid';
import { patchKey } from '@/models/biology/Wilderness';
import {
  crossFlower,
  flowerBeds,
  pioneerSeed,
  wildPlant,
  witherSeconds,
} from '@/models/biology/FlowerGenes';
import { discover, book } from '@/models/biology/Botany';
import { newAtmosphere, advanceAtmosphere } from '@/models/scene/Climate';
import { AIR_TERMINAL, SOLAR_MIRROR } from '@/models/machines/PlanetIndustry';
import { newProduction } from '@/models/machines/Production';
import { SEEDER } from '@/models/machines/Irrigation';
const origin = { x: 256, z: 512 };
const site = { id: 'field', blueprintId: SEEDER, position: { x: 0, y: 0, z: 0 } };
function setup() {
  const b = newBiosphere(),
    s = newStand();
  b.research = 96;
  book(b).xp = 275;
  b.stands = { field: s };
  s.water = 1;
  expect(sowOutside(b, site, [site], origin, s, pioneerSeed('moss'))).toBe(true);
  return { b, s };
}
it('spreads a single watered patch beyond the machine, survives removal and develops a forest as the colony warms', () => {
  let { b } = setup();
  let air = newAtmosphere();
  const production = newProduction();
  const machines = [AIR_TERMINAL, AIR_TERMINAL, SOLAR_MIRROR, SOLAR_MIRROR].map(
    (blueprintId, i) => ({ blueprintId, id: 'air' + i, position: { x: -15 + i * 6, y: 0, z: 16 } })
  );
  const counters: Record<string, number> = (production.planetCycles = {});
  const home = { id: 'home', blueprintId: 'habitat_dome_01', position: { x: 10, y: 0, z: 0 } };
  let firstTrees = 0;
  for (let t = 1; t <= 3350; t++) {
    if (t === 1100) {
      firstTrees = forestStats(b).trees;
      expect(firstTrees).toBeGreaterThan(10);
    }
    if (t === 301) {
      expect(forestStats(b).trees).toBe(0);
      expect(forestStats(b).count).toBeGreaterThan(2);
      expect(b.stands).toEqual({});
      b = JSON.parse(JSON.stringify(b));
      expect(validBiosphere(b)).toBe(true);
    }
    const sites = [...machines, home, ...(t <= 90 ? [site] : [])];
    for (const s of machines) counters[s.id] = t;
    production.biology = b;
    air = advanceAtmosphere(air, {
      sites,
      production,
      routes: new Map(),
      origin,
      efficiency: 1,
      stored: {},
      disabled: {},
      residents: [],
    }).next;
    advanceStands(b, sites, () => 1, origin, air);
  }
  const total = forestStats(b);
  expect(total.trees).toBeGreaterThan(firstTrees);
  expect(total.count).toBeGreaterThan(768);
  expect(total.generation).toBeGreaterThan(3);
  expect(Object.keys(b.forest?.chunks ?? {}).length).toBeGreaterThan(4);
  expect(JSON.stringify(b.forest).length).toBeLessThan(total.count * 6);
  expect(JSON.stringify(b.forest)).not.toContain('genes');
  expect(Object.values(b.wild ?? {}).every((c) => !c.plant && !c.mat)).toBe(true);
  expect(validBiosphere(b)).toBe(true);
}, 25000);
it('recycles the dead plant once at its roots and preserves the soil after the seeder leaves', () => {
  const { b, s } = setup();
  const p = s.plants[0];
  p.health = 0;
  p.growth = 1;
  p.wither = witherSeconds - 1;
  const point = { x: origin.x + p.x, z: origin.z + p.z };
  const before = soilAt(b, point).quality;
  advanceStands(b, [site], () => 1, origin);
  expect(s.plants).toHaveLength(0);
  const after = soilAt(b, point).quality;
  expect(after).toBeGreaterThan(before);
  expect(soilAt(b, { x: point.x + 8, z: point.z }).quality).toBe(0);
  advanceStands(b, [], () => 1, origin);
  expect(soilAt(b, point).quality).toBe(after);
  expect(splitGround(b, point, 100).soil).toBeGreaterThan(0);
  expect(validBiosphere(b)).toBe(true);
});

it('lets an outdoor tree strain reseed fertile ground outside the field and records its lineage', () => {
  const { b, s } = setup();
  const donor = crossFlower(pioneerSeed('moss'), pioneerSeed('mycelium'));
  const tree = crossFlower(crossFlower(wildPlant('mars', 2, 'tree'), donor), donor);
  b.patches.field = { ...origin, radius: 36, quality: 0.8, carry: 0 };
  s.plants = [];
  s.water = 4;
  expect(sowOutside(b, site, [site], origin, s, tree)).toBe(true);
  for (let i = 0; i < 340; i++) advanceStands(b, [site], () => 1, origin);
  const children = Object.entries(b.forest?.chunks ?? {}).flatMap(([key, data]) =>
    readChunk(data).map((s) => ({ at: standCenter(chunkOrigin(key), s.index), plant: s.plant }))
  );
  expect(
    children.some((c) => c.plant && Math.hypot(c.at.x - origin.x, c.at.z - origin.z) > 10)
  ).toBe(true);
  expect(
    children.some((c) => c.plant && book(b).species[c.plant.key].parents.includes(tree.key))
  ).toBe(true);
  expect(validBiosphere(b)).toBe(true);
});

it('gives wild vegetation a carbon sink, respects construction after an origin shift and rejects invalid cells', () => {
  const { b } = setup();
  for (let t = 0; t < 90; t++) advanceStands(b, [site], () => 1, origin);
  const forest = b.forest;
  if (!forest) throw Error('Missing forest');
  const [key, data] = Object.entries(forest.chunks)[0];
  const row = readChunk(data)[0];
  const p = standCenter(chunkOrigin(key), row.index);
  const production = newProduction();
  production.biology = b;
  const { report } = advanceAtmosphere(newAtmosphere(), {
    sites: [],
    production,
    routes: new Map(),
    origin,
    efficiency: 1,
    stored: {},
    disabled: {},
    residents: [],
  });
  expect(report.captured).toBeGreaterThan(0);
  forest.chunks[key] = data.slice(1);
  expect(validBiosphere(b)).toBe(false);
  forest.chunks[key] = data;
  expect(validBiosphere(b)).toBe(true);
  const shifted = { x: origin.x + 64, z: origin.z };
  const block = {
    id: 'home',
    blueprintId: 'habitat_dome_01',
    position: { x: p.x - shifted.x, y: 0, z: p.z - shifted.z },
  };
  for (let i = 0; i < period; i++) advanceStands(b, [block], () => 1, shifted);
  const footprint = standAt(forest, p)?.blocked ?? 0;
  // All four central root sites should be inside the new building.
  expect(footprint & 0x0660).toBe(0x0660);
  expect(soilAt(b, p).quality).toBeLessThan(0.2);
});

it('recycles wild biomass once and preserves fractional excavation credit', () => {
  const b = newBiosphere(),
    g = pioneerSeed('moss');
  discover(b, g);
  const f = (b.forest = newForest());
  f.chunks['0_0'] = packChunk([
    { index: 0, soil: 0.4, blocked: 0, mat: { key: g.key, age: 400, life: 18 } },
  ]);
  const point = { x: 6, z: 6 };
  splitGround(b, point, 1);
  const c = b.wild?.[patchKey(point)];
  expect(c?.carry).toBeCloseTo(0.3);
  for (let i = 0; i < period; i++) advanceStands(b, [], () => 1, origin);
  expect(soilAt(b, point).quality).toBeCloseTo(0.4);
  const occupied = capacity(standAt(f, point)?.blocked ?? 0);
  for (let i = 0; i < period * 3; i++) advanceStands(b, [], () => 1, origin);
  expect(soilAt(b, point).quality).toBeCloseTo(0.4 + (0.09 * occupied) / 16);
  expect(c?.carry).toBeCloseTo(0.3);
  expect(standAt(f, point)?.mat).toBeUndefined();
  expect(validBiosphere(b)).toBe(true);
});

it('composts a collapsed flower in the correct rotated greenhouse bed', () => {
  const state = newProduction(),
    b = (state.biology = newBiosphere());
  const h = (b.beds.g = newHabitat('g'));
  h.flowers = flowerBeds.map((_, i) => ({ genes: wildPlant('g', i, 'flower'), growth: 1 }));
  Object.assign(h.flowers[0], { health: 0, wither: witherSeconds - 1 });
  const g = {
    id: 'g',
    blueprintId: GLASSHOUSE,
    rotation: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 },
    position: { x: 0, y: 0, z: 0 },
  };
  advanceBiology(state, [g], () => 0, origin);
  expect(
    soilAt(b, { x: origin.x + flowerBeds[0].z, z: origin.z - flowerBeds[0].x }).quality
  ).toBeGreaterThan(0);
  expect(soilAt(b, origin).quality).toBe(0);
});

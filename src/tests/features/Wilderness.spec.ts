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
import {
  advanceStands,
  newStand,
  sowOutside,
  fieldClimate,
  fieldIssue,
} from '@/models/biology/Outdoor';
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
import { limits } from '@/models/biology/PlantClimate';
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
  expect(sowOutside(b, site, [site], origin, s, pioneerSeed('mycelium'))).toBe(true);
  return { b, s };
}
it('builds a small, local patch on one watering and leaves soil when the water runs out', () => {
  const { b, s } = setup();
  for (let i = 0; i < 90; i++) advanceStands(b, [site], () => 1, origin);
  expect(s.water).toBe(0);
  const initial = soilAt(b, origin);
  expect(initial.rooted).toBe(true);
  expect(initial.quality).toBeGreaterThan(0);
  expect(initial.quality).toBeLessThan(limits(pioneerSeed('moss')).soil);
  expect(forestStats(b).stands).toBeGreaterThan(0);
  for (let i = 0; i < 500; i++) advanceStands(b, [site], () => 1, origin);
  expect(forestStats(b).count).toBe(0);
  expect(s.plants).toHaveLength(0);
  expect(soilAt(b, origin).quality).toBeGreaterThan(initial.quality);
  expect(soilAt(b, { x: origin.x + 32, z: origin.z }).quality).toBe(0);
  expect(validBiosphere(b)).toBe(true);
});

it('extends the wet area with a primed sprayer but never turns a historical delivery into a water source', () => {
  function run(litres: number) {
    const { b, s } = setup();
    s.water = 10;
    const sites = [{ ...site, irrigatedLitres: litres }];
    for (let i = 0; i < 860; i++) advanceStands(b, sites, () => 1, origin);
    const distance = Math.max(
      ...Object.entries(b.forest?.chunks ?? {}).flatMap(([key, data]) =>
        readChunk(data).map((row) => {
          const p = standCenter(chunkOrigin(key), row.index);
          return Math.hypot(p.x - origin.x, p.z - origin.z);
        })
      )
    );
    expect(forestStats(b).trees).toBe(0);
    for (let i = 0; i < 520; i++) advanceStands(b, sites, () => 0, origin);
    expect(forestStats(b).count).toBe(0);
    expect(s.water).toBe(1);
    return distance;
  }
  expect(run(0)).toBeLessThan(24);
  const wetted = run(2);
  expect(wetted).toBeGreaterThan(24);
  expect(wetted).toBeLessThan(32);
});

it('keeps moss behind the fungal frontier and recruits trees only on wet, conditioned ground', () => {
  const air = newAtmosphere();
  air.imported = 95;
  air.solarHeat = 75;
  function run(plantMoss: boolean, depleted: boolean) {
    const start = setup();
    let b = start.b;
    const s = start.s;
    s.water = 8;
    const sites = [{ ...site, irrigatedLitres: 2 }];
    const spent: Record<string, number> = {};
    if (depleted)
      for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) spent[i + ',' + j] = 48;
    const waterFrame = { version: 1 as const, origin };
    const table = { waterFrame, spent };
    for (let t = 1; t <= 3600; t++) {
      if (t === 240 && plantMoss) {
        const moss = pioneerSeed('moss');
        expect(fieldIssue(b, moss, fieldClimate(b, site, origin, air, table))).toBe('');
        expect(sowOutside(b, site, sites, origin, s, moss)).toBe(true);
        s.water++;
      }
      if (t === 540) {
        b = JSON.parse(JSON.stringify(b));
        expect(validBiosphere(b)).toBe(true);
      }
      advanceStands(b, t <= 720 ? sites : [], () => 1, origin, air, table);
    }
    expect(b.stands).toEqual({});
    expect(JSON.stringify(b.forest)).not.toContain('genes');
    expect(validBiosphere(b)).toBe(true);
    for (const data of Object.values(b.forest?.chunks ?? {}))
      for (const row of readChunk(data))
        if (row.mat && book(b).species[row.mat.key].genes.pioneer === 'moss')
          expect(row.rooted).toBe(true);
    return forestStats(b);
  }
  expect(run(true, true).count).toBe(0);
  expect(run(false, false).trees).toBe(0);
  const thriving = run(true, false);
  expect(thriving.trees).toBeGreaterThan(0);
  expect(thriving.stands).toBeGreaterThan(12);
  expect(thriving.generation).toBeGreaterThan(3);
  expect(thriving.count).toBeLessThan(5000);
});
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
  const { b, s } = setup();
  s.water = 6;
  for (let t = 0; t < 240; t++) advanceStands(b, [site], () => 1, origin);
  expect(forestStats(b).cover).toBe(0);
  expect(sowOutside(b, site, [site], origin, s, pioneerSeed('moss'))).toBe(true);
  for (let t = 0; t < 280; t++) advanceStands(b, [site], () => 1, origin);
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
  expect(soilAt(b, p).quality).toBeGreaterThan(0);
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

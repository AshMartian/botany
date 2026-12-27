import { it, expect } from 'vitest';
import { newBiosphere, soilAt, splitGround, validBiosphere } from '@/models/biology/Biosphere';
import { book } from '@/models/biology/Botany';
import {
  advanceVitality,
  limits,
  habitatFit,
  outdoorLevel,
  witherSeconds,
} from '@/models/biology/PlantClimate';
import {
  advanceStands,
  fieldClimate,
  fieldIssue,
  newStand,
  sowOutside,
  standLimit,
  waterSeconds,
} from '@/models/biology/Outdoor';
import {
  crossFlower,
  kindOf,
  pioneerSeed,
  validFlower,
  wildPlant,
  type FlowerPlot,
} from '@/models/biology/FlowerGenes';
import { SEEDER } from '@/models/machines/Irrigation';
import { newAtmosphere } from '@/models/scene/Climate';
import { crown } from '@/models/biology/PlantSpace';

const origin = { x: 64, z: 128 };
const site = { id: 'delta', blueprintId: SEEDER, position: { x: 0, y: 0, z: 0 } };
const moss = pioneerSeed('moss'),
  mat = pioneerSeed('mycelium');
const tree = wildPlant('mars', 2, 'tree');
const donor = crossFlower(moss, mat);
const first = crossFlower(tree, donor);
const hardy = crossFlower(first, donor);
const surface = { temperature: -70, pressure: 0.61, soil: 0 };

it('keeps growth habit distinct from inherited tolerance and enforces each outdoor level', () => {
  const b = newBiosphere();
  const air = newAtmosphere();
  expect(fieldClimate(b, site, origin, air)).toEqual({ ...surface, moisture: 0, rooted: false });
  air.cells['1,2'] = { oxygen: 0, co2: 20000, heat: 9 };
  expect(fieldClimate(b, site, origin, air).temperature).toBeGreaterThan(-61);
  expect(fieldClimate(b, site, origin, air).pressure).toBeCloseTo(0.6222, 4);
  expect(fieldClimate(b, site, { x: 0, z: 0 }, air)).toMatchObject(surface);
  expect(fieldIssue(b, moss, surface)).toMatch(/Surface mycelium/);
  b.research = 18;
  expect(fieldIssue(b, mat, surface)).toBe('');
  expect(mat.hardiness).toBeGreaterThan(moss.hardiness ?? 0);
  expect(limits(mat).moisture).toBeLessThan(limits(moss).moisture);
  for (const g of [moss, donor]) {
    expect(fieldIssue(b, g, { ...surface, soil: 1, moisture: 1 })).toMatch(/mycelium spores/);
    expect(fieldIssue(b, g, { ...surface, rooted: true })).toMatch(/Poor soil/);
    expect(fieldIssue(b, g, { ...surface, rooted: true, soil: limits(g).soil })).toBe('');
  }
  expect(donor.hardiness).toBeGreaterThan(moss.hardiness ?? 0);
  expect(kindOf(hardy)).toBe('tree');
  expect(hardy.pioneer).toBeUndefined();
  expect(hardy.generation).toBe(4);
  expect(habitatFit(first, surface)).toEqual(['Poor soil', 'Too cold', 'Low pressure']);
  expect(habitatFit(hardy, surface)).toEqual(['Poor soil']);
  expect(fieldIssue(b, hardy, surface)).toMatch(/level 7/);
  expect(
    (['flower', 'mushroom', 'vine', 'tree'] as const).map((k, i) =>
      outdoorLevel(wildPlant('f', i, k))
    )
  ).toEqual([3, 3, 5, 7]);
  book(b).xp = 275;
  expect(fieldIssue(b, hardy, { ...surface, soil: limits(hardy).soil })).toBe('');
  expect(habitatFit(hardy, { soil: 1, temperature: 66, pressure: 150 })).toEqual([
    'Too hot',
    'High pressure',
  ]);
});

it('reads the same air imports, solar heating and carbon vault effects as the planet', () => {
  const b = newBiosphere();
  const air = newAtmosphere();
  air.imported = 95;
  air.solarHeat = 75;
  const warm = fieldClimate(b, site, origin, air);
  expect(warm.temperature).toBe(5);
  expect(warm.pressure).toBeCloseTo(95.61);
  expect(habitatFit(first, { ...warm, moisture: 1, soil: 0.68 })).toEqual([]);
  air.co2 -= 120000;
  air.sequestered = 120000;
  const bound = fieldClimate(b, site, origin, air);
  expect(bound.pressure).toBeLessThan(warm.pressure);
  expect(bound.temperature).toBeLessThan(warm.temperature);
});

it('simulates generations, water, harvestable soil, death and persistence through origin shifts', () => {
  const b = newBiosphere(),
    s = newStand();
  b.stands = { [site.id]: s };
  b.research = 18;
  s.water = 5;
  expect(sowOutside(b, site, [site], origin, s, mat)).toBe(true);
  const tick = (n: number, power = 1) => {
    for (let i = 0; i < n; i++) advanceStands(b, [site], () => power, origin);
  };
  tick(waterSeconds);
  expect(s.water).toBe(4);
  expect(s.plants[0].growth).toBe(1);
  tick(2 * waterSeconds);
  expect(s.plants.some((p) => p.genes.generation >= 3)).toBe(true);
  const child = s.plants[1];
  expect(b.botany?.species[child.genes.key].parents).toEqual([mat.key]);
  expect(soilAt(b, origin).quality).toBeGreaterThanOrEqual(limits(moss).soil);
  expect(fieldIssue(b, moss, fieldClimate(b, site, origin))).toBe('');
  expect(sowOutside(b, site, [site], origin, s, moss)).toBe(true);
  expect(fieldClimate(b, { ...site, position: { x: 64, y: 0, z: 128 } }, { x: 0, z: 0 }).soil).toBe(
    soilAt(b, origin).quality
  );
  const mined = splitGround(b, origin, 20);
  expect(mined.soil).toBeGreaterThan(0);
  expect(mined.regolith + mined.soil).toBe(20);
  tick(10, 0);
  expect(s.dampness).toBeLessThan(1);
  tick(40, 0);
  expect(s.plants[0].health).toBeLessThan(1);
  expect(s.water).toBe(2);
  tick(2 * waterSeconds);
  expect(s.water).toBe(0);
  expect(s.plants[0].health).toBe(1);
  expect(s.plants.length).toBeLessThanOrEqual(standLimit);
  expect(s.plants.filter((p) => p.genes.pioneer === 'moss').length).toBeGreaterThan(1);
  for (const a of s.plants)
    for (const c of s.plants)
      if (a !== c)
        expect(Math.hypot(a.x - c.x, a.z - c.z)).toBeGreaterThanOrEqual(
          crown(a, a.genes).radius + crown(c, c.genes).radius
        );
  expect(validBiosphere(JSON.parse(JSON.stringify(b)))).toBe(true);
  tick(240);
  expect(s.plants).toHaveLength(0);
  advanceStands(b, [], () => 1, origin);
  expect(b.stands).toEqual({});
  expect(soilAt(b, origin).quality).toBeGreaterThan(0.35);
});

it('uses all four tolerances independently and cannot revive a withered plant', () => {
  const ok = { soil: 1, temperature: 22, pressure: 85 };
  for (const change of [
    { soil: 0 },
    { moisture: 0 },
    { temperature: -70 },
    { temperature: 82 },
    { pressure: 0.6 },
    { pressure: 140 },
  ]) {
    const plot: FlowerPlot = { genes: tree, growth: 1, fruit: 0.5 };
    const stress = () => advanceVitality(plot, { ...ok, ...change });
    expect(stress()).toBe('stressed');
    expect(plot.fruit).toBe(0.5);
    expect(advanceVitality(plot, ok)).toBe('healthy');
    expect(plot.health).toBe(1);
    for (let i = 0; i < 300 && plot.health !== 0; i++) stress();
    expect(plot.health).toBe(0);
    expect(plot.fruit).toBe(0);
    for (let i = 1; i < witherSeconds; i++) expect(advanceVitality(plot, ok)).toBe('dead');
    expect(advanceVitality(plot, ok)).toBe('gone');
  }
});
it('rejects malformed climate genes and invalid persistent fields', () => {
  const b = newBiosphere(),
    s = newStand();
  b.stands = { test: s };
  sowOutside(b, site, [site], origin, s, moss);
  expect(validBiosphere(b)).toBe(true);
  for (const hardiness of [-1, Infinity, 1.01, undefined])
    expect(validFlower({ ...moss, hardiness })).toBe(false);
  expect(validFlower({ ...hardy, pioneer: 'moss' })).toBe(false);
  for (const invalid of [
    { water: 13 },
    { dampness: 1.01 },
    { dampness: NaN },
    { elapsed: 90 },
    { serial: 0 },
    { spray: -1 },
    { plants: [s.plants[0], s.plants[0]] },
  ]) {
    b.stands.test = { ...s, ...invalid };
    expect(validBiosphere(b)).toBe(false);
  }
});

import { expect, it } from 'vitest';
import {
  DOME,
  GLASSHOUSE,
  newBiosphere,
  newHabitat,
  advanceBiology,
} from '@/models/biology/Biosphere';
import { cutRoots, rootGroups, rootLinks, rootsNear } from '@/models/biology/RootNetwork';
import { budCenter, budStart } from '@/models/biology/DomeProfile';
import { SOL } from '@/services/Residents';
import {
  newProduction,
  restoreProduction,
  unitFor,
  type ProductionSite,
} from '@/models/machines/Production';

function grove() {
  const production = newProduction();
  const bio = (production.biology = newBiosphere());
  const sites: ProductionSite[] = ['left', 'middle', 'right'].map((id, index) => ({
    id,
    blueprintId: DOME,
    position: { x: (index - 1) * 14, y: 0, z: 0 },
  }));
  for (const { id } of sites) bio.beds[id] = { ...newHabitat(id), growth: 1 };
  return { production, bio, sites, beds: bio.beds };
}

it('joins independently planted neighbors only as their shells meet, and splits severed or dead bridges', () => {
  const { sites, beds } = grove();
  beds.middle.growth = 0.1;
  expect(rootGroups(sites, beds).get('left')).toEqual(['left']);
  beds.middle.growth = 1;
  const groups = rootGroups(sites, beds);
  expect(groups.get('right')).toEqual(['left', 'middle', 'right']);
  expect(groups.get('left')).toBe(groups.get('right'));
  expect(rootLinks(sites, beds).get('left')).toEqual(['middle']);
  beds.middle.rootIntegrity = 0;
  expect(rootGroups(sites, beds).get('right')).toEqual(['right']);
  beds.middle.rootIntegrity = 0.4;
  expect(rootGroups(sites, beds).get('middle')).toHaveLength(3);
  beds.middle.health = 0;
  expect(rootGroups(sites, beds).has('middle')).toBe(false);
  beds.middle.health = 1;
  sites[1].blueprintId = GLASSHOUSE;
  expect(rootGroups(sites, beds).get('right')).toEqual(['right']);
});
it('follows a moving bud at its current root anchor and ignores unrelated juveniles', () => {
  const { sites, beds, bio } = grove();
  sites[2].parentDomeId = 'middle';
  beds.left.growth = beds.right.growth = budStart;
  const zones = rootsNear(
    sites,
    bio,
    { center: { x: budCenter, y: 0, z: 0 }, radius: 0.5, id: 'hit' },
    (site) => site.position
  );
  expect(zones.find((z) => z.id === 'right')?.x).toBeCloseTo(budCenter);
  expect(rootLinks(sites, beds).get('middle')).toEqual(['right']);
  sites[2].position.y = 0.5;
  expect(rootLinks(sites, beds).get('middle')).toEqual([]);
});

it('feeds only direct live neighbors, persists damage and restores severed roots with local supplies', () => {
  const { sites, beds, bio, production } = grove();
  const tick = () => advanceBiology(production, sites, () => 1, { x: 0, z: 0 });
  beds.left.nutrients = 90;
  tick();
  expect(beds.middle.nutrients).toBeGreaterThan(0);
  expect(beds.right.nutrients).toBe(0);
  const before = beds.middle.health ?? 1;
  cutRoots(
    bio,
    new Map([
      ['middle', 100],
      ['right', 0],
      ['left', NaN],
    ])
  );
  expect(beds.middle).toMatchObject({ rootIntegrity: 0, health: before - 0.5 });
  expect(beds.left.rootIntegrity).toBeUndefined();
  const persisted = restoreProduction(JSON.parse(JSON.stringify(production)));
  expect(persisted.biology?.beds.middle.rootIntegrity).toBe(0);
  beds.middle.nutrients = 0;
  tick();
  expect(beds.middle.nutrients).toBe(0);
  expect(beds.middle.health).toBeCloseTo(before - 0.5 - 1 / SOL);
  unitFor(production, 'middle').stock.soil = 10;
  for (let i = 0; i <= SOL; i++) tick();
  expect(beds.middle.rootIntegrity).toBeCloseTo(1);
  expect(beds.middle.health).toBeCloseTo(1);
  beds.middle.rootIntegrity = 1.001;
  expect(() => restoreProduction(production)).toThrow(/biosphere/);
});

it('clears a lost habitat immediately, retains earned produce and never resurrects the shell', () => {
  const { bio, beds } = grove();
  Object.assign(beds.left, {
    garden: { plots: [{}, null, null], produce: 8 },
    flowers: [{}],
    plants: [{}],
    forest: 1,
    pollinators: 4,
  });
  cutRoots(bio, new Map([['left', 220]]));
  expect(beds.left).toMatchObject({
    health: 0,
    rootIntegrity: 0,
    forest: 0,
    pollinators: 0,
    garden: { plots: [null, null, null], produce: 8 },
  });
  expect(beds.left.plants).toBeUndefined();
  expect(beds.left.flowers).toBeUndefined();
  expect(cutRoots(bio, new Map([['left', 20]]))).toBe(0);
});

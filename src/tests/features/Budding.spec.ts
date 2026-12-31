import { seedSites } from '@/tests/persistence/gameStorage';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import {
  DOME,
  advanceBiology,
  budSeconds,
  budReserve,
  newHabitat,
  newBiosphere,
} from '@/models/biology/Biosphere';
import { budStart } from '@/models/biology/DomeProfile';
import { budSpacing, nextDaughter } from '@/models/biology/Budding';
import { restoreProduction } from '@/models/machines/Production';
import { domeOverlapIssue } from '@/models/biology/DomeSpacing';

beforeEach(() => setActivePinia(createPinia()));
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const sites = useBuildingStore(),
    production = useProductionStore();
  const parent: PlacedBuildingData = {
    id: 'budding',
    blueprintId: DOME,
    anchorVersion: 2,
    position: { x: 20, y: 6, z: 2 },
    globalPosition: { x: 320, y: 6, z: 52 },
    rotation: { x: 0, y: Math.sin(0.34), z: 0, w: Math.cos(0.34) },
    placedByPlayerId: 'gardener',
  };
  sites.placedBuildings = [parent];
  const bio = newBiosphere();
  bio.research = 70;
  const bed = (bio.beds[parent.id] = newHabitat(parent.id));
  Object.assign(bed, { growth: 1, forest: 1, nutrients: 110, health: 1 });
  production.data.biology = bio;
  const run = (n: number) => {
    for (let i = 0; i < n; i++)
      advanceBiology(production.data, sites.placedBuildings, () => 1, { x: 300, z: 50 });
  };
  return { sites, production, bed, run, parent };
}

it('funds two independent full-size daughters on rotated anchors, keeping spent slots across reload', async () => {
  const { sites, production, bed, run, parent } = setup();
  await seedSites([parent]);
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 6 }) });
  const stale = useBuildingStore(createPinia());
  stale.placedBuildings = [
    { ...parent, position: { ...parent.position, y: 8 }, irrigatedLitres: 2 },
  ];
  const spread = () => sites.spreadDomes(() => true);
  run(budSeconds - 1);
  expect(await spread()).toBeUndefined();
  run(1);
  expect(bed.nutrients).toBeCloseTo(110 - budReserve - 0.15 * budSeconds);
  const [id] = await Promise.all([spread(), spread()]);
  expect(sites.placedBuildings).toHaveLength(2);
  expect(sites.placedBuildings[1].id).toBe(id);
  run(budSeconds);
  expect(await spread()).toBeTruthy();
  expect(sites.placedBuildings).toHaveLength(3);
  expect(parent.expandedBuds).toBe(3);
  await stale.saveIrrigation([parent.id]);
  await stale.saveAnchor([parent.id], 'height');
  run(1);
  const buds = sites.placedBuildings.slice(1);
  expect(production.data.biology?.beds[buds[1].id].growth).toBeGreaterThanOrEqual(budStart);
  run(120);
  const saved = restoreProduction(JSON.parse(JSON.stringify(production.data)));
  const db = await openDB('game-buildings');
  expect(await db.get('placed-structures', parent.id)).toMatchObject({
    expandedBuds: 3,
    irrigatedLitres: 2,
    position: { y: 8 },
  });
  for (const child of buds) {
    const record = await db.get('placed-structures', child.id);
    expect(record).toMatchObject({ parentDomeId: parent.id, lineage: { generation: 2 } });
    expect(Math.hypot(record.globalPosition.x - 320, record.globalPosition.z - 52)).toBeCloseTo(
      budSpacing
    );
    expect(domeOverlapIssue(parent, child, sites.placedBuildings)).toBe('');
    expect(saved.biology?.beds[child.id].growth).toBe(1);
    expect(saved.biology?.beds[child.id].genes).toEqual(record.lineage);
  }
  // A daughter only has its outward side free. It can continue the
  // chain after feeding, without ever growing back through the parent.
  const daughter = buds[0];
  const descendant = production.data.biology?.beds[daughter.id];
  if (!descendant) throw Error('Missing daughter');
  Object.assign(descendant, { forest: 1, nutrients: 110, health: 1 });
  run(2 * budSeconds);
  expect(descendant.budding).toBe(budSeconds);
  const childId = await spread();
  const third = sites.placedBuildings.find((s) => s.id === childId);
  expect(third?.lineage?.generation).toBe(3);
  expect(third?.parentDomeId).toBe(daughter.id);
  db.close();
  sites.placedBuildings = [parent];
  expect(await spread()).toBeUndefined();
});

it('leaves a funded bud attached during containment or unsafe terrain and accepts a clear flank', () => {
  const { bed, sites, production, run, parent } = setup();
  const plan = (height = 6) =>
    nextDaughter(parent, sites.placedBuildings, production.data, () => height);
  bed.contained = true;
  run(90);
  expect(plan()).toBeUndefined();
  bed.contained = false;
  run(budSeconds);
  expect(plan(10)).toBeUndefined();
  const first = plan();
  if (!first) throw Error('missing funded bud');
  sites.placedBuildings.push({
    ...first.child,
    id: 'depot',
    blueprintId: 'storage_depot_01',
    parentDomeId: undefined,
  });
  expect(plan()?.bit).toBe(2);
  bed.health = 0;
  expect(plan()).toBeUndefined();
});

it('never recreates a dismantled dome from stale irrigation or anchor state', async () => {
  const { sites, parent } = setup();
  await seedSites([parent]);
  const db = await openDB('game-buildings');
  try {
    await db.delete('placed-structures', parent.id);
    await expect(sites.saveIrrigation([parent.id])).rejects.toThrow(/Structure changed/);
    await expect(sites.saveAnchor([parent.id], 'height')).rejects.toThrow(/Structure changed/);
    expect(await db.get('placed-structures', parent.id)).toBeUndefined();
  } finally {
    db.close();
  }
});

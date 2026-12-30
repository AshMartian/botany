import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Vector3 } from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import { useColonyStore } from '@/stores/colonyStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { survey, routeWater } from '@/models/machines/Irrigation';
import { SurveyMarkerCache } from '@/models/terrain/SurveyMarkerCache';

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  WorldManager.setGlobalPlayerPosition(new Vector3(100, 0, 200));
});
it('pins legacy water cells without changing their stock and retains their address after travel and reload', () => {
  localStorage.setItem(
    'terraform-colony-v1',
    JSON.stringify({ spent: { '0,0': 7.5 }, stored: { tank: 3 } })
  );
  const colony = useColonyStore();
  expect(colony.initializeWaterFrame()).toBe(true);
  expect(colony.surveyWater({ x: 0, z: 0 }).left).toBe(4.5);
  const buildings = useBuildingStore();
  for (const [id, blueprintId, x] of [
    ['pump', 'water_extractor_01', 0],
    ['tank', 'water_tank_01', 5],
    ['power', 'solar_array_01', -8],
  ] as const)
    buildings.placedBuildings.push({
      id,
      blueprintId,
      position: { x, y: 0, z: 0 },
      globalPosition: { x: 100 + x, y: 0, z: 200 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'travel',
    });
  WorldManager.setGlobalPlayerPosition(new Vector3(1000, 0, 2000));
  for (const site of buildings.placedBuildings)
    site.position = { x: site.globalPosition!.x - 1000, y: 0, z: site.globalPosition!.z - 2000 };
  expect(colony.surveyWater({ x: -900, z: -1800 }).key).toBe('0,0');
  const routes = useMachineStore().irrigation;
  const deposit = routes.get('pump')?.depositKey;
  expect(deposit).toBeTruthy();
  const before = colony.data.spent[deposit!] ?? 0;
  colony.tick(buildings.placedBuildings, routes, 1, 0);
  expect(colony.data.spent[deposit!]).toBeCloseTo(before + 0.1);
  setActivePinia(createPinia());
  expect(useColonyStore().data.spent[deposit!]).toBeCloseTo(before + 0.1);
  expect(useColonyStore().data.stored.tank).toBeCloseTo(3.1);
});
it('does not resume water simulation with an uncommitted coordinate migration', () => {
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('QuotaExceededError');
  });
  try {
    expect(useColonyStore().initializeWaterFrame()).toBe(false);
    expect(useColonyStore().data.waterFrame).toBeNull();
  } finally {
    write.mockRestore();
  }
});
it('projects the same survey marker onto its new local position after the origin moves', () => {
  const cache = new SurveyMarkerCache(),
    origin = { x: 100, z: 200 },
    frame = { version: 1 as const, origin };
  cache.refresh({ x: 0, z: 0 }, 1, origin, 0, () => ({ y: 5 }), { '0,0': 7.5 }, frame);
  expect(cache.points.find((p) => p.key === '0,0')).toMatchObject({ x: 0, z: 0, left: 4.5 });
  cache.refresh(
    { x: -900, z: -1800 },
    1,
    { x: 1000, z: 2000 },
    1,
    () => ({ y: 5 }),
    { '0,0': 7.5 },
    frame
  );
  expect(cache.points.find((p) => p.key === '0,0')).toMatchObject({ x: -900, z: -1800, left: 4.5 });
});

it('does not change the world origin or start travel when frame persistence fails', async () => {
  const { default: PlayerSpawner } = await import('@/models/playerOnline/PlayerSpawner');
  const getEngine = vi.fn();
  const spawner = new PlayerSpawner({ getEngine } as never);
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('QuotaExceededError');
  });
  try {
    expect(await spawner.teleportToVirtualPosition(new Vector3(1000, 0, 2000))).toBe(false);
    expect(getEngine).not.toHaveBeenCalled();
    expect(WorldManager.getGlobalPlayerPosition().asArray()).toEqual([100, 0, 200]);
  } finally {
    write.mockRestore();
  }
});
it('retains depletion and refuses to guess a damaged resource frame', () => {
  localStorage.setItem(
    'terraform-colony-v1',
    JSON.stringify({
      spent: { '0,0': 7.5 },
      waterFrame: { version: 1, origin: { x: 'broken', z: 200 } },
    })
  );
  const c = useColonyStore();
  expect(c.initializeWaterFrame()).toBe(false);
  expect(c.data.spent['0,0']).toBe(7.5);
  expect(c.data.waterFrame).toBeNull();
  expect(c.data.waterFrameBroken).toBe(true);
});

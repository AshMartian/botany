import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Vector3 } from '@babylonjs/core';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import WorldManager from '@/models/terrain/WorldManager';
import BuildingSpawnService from '@/services/BuildingSpawnService';

function building(id: string): PlacedBuildingData {
  return {
    id,
    blueprintId: 'replicator_01',
    position: { x: 2, y: 200, z: 4 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'test',
  };
}
describe('structure origin changes', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    WorldManager.setGlobalPlayerPosition(new Vector3(100, 0, 4200), 'raster');
  });
  it('keeps anchored buildings at their planet location through outbound and return travel', () => {
    const site = building('anchored');
    site.globalPosition = { x: 102, y: 200, z: 4204 };
    useBuildingStore().placedBuildings.push(site);
    WorldManager.setGlobalPlayerPosition(new Vector3(1000, 0, 6000), 'raster');
    BuildingSpawnService.rebaseBuildings(new Vector3(100, 0, 4200));
    expect(useBuildingStore().placedBuildings[0].position).toEqual({ x: -898, y: 200, z: -1796 });
    WorldManager.setGlobalPlayerPosition(new Vector3(100, 0, 4200), 'raster');
    BuildingSpawnService.rebaseBuildings(new Vector3(1000, 0, 6000));
    expect(useBuildingStore().placedBuildings[0].position).toEqual({ x: 2, y: 200, z: 4 });
    expect(useBuildingStore().placedBuildings[0].globalPosition).toEqual({
      x: 102,
      y: 200,
      z: 4204,
    });
  });
  it('shifts legacy buildings for the session without writing a guessed planet anchor', () => {
    useBuildingStore().placedBuildings.push(building('legacy'));
    WorldManager.setGlobalPlayerPosition(new Vector3(1000, 0, 6000), 'raster');
    BuildingSpawnService.rebaseBuildings(new Vector3(100, 0, 4200));
    expect(useBuildingStore().placedBuildings[0].position).toEqual({ x: -898, y: 200, z: -1796 });
    expect(useBuildingStore().placedBuildings[0].globalPosition).toBeUndefined();
  });
});

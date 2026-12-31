import { usePerformanceStore } from '@/stores/performanceStore';
import { QUALITY_PRESETS } from '@/models/performance/QualityProfiles';
import TerrainManager from '@/models/terrain/TerrainManager';
import { Vector3 } from '@babylonjs/core';
import { useInventoryStore } from '@/stores/inventoryStore';

export default class TerrainInitService {
  static async init(spawnPosition: Vector3, current = () => true) {
    const loaded = await useInventoryStore().loadPolarDeposits();
    if (!current()) return;
    if (!loaded) throw Error('Could not load polar deposits.');
    window.terrainManager = new TerrainManager(
      window.scene,
      128,
      QUALITY_PRESETS[usePerformanceStore().quality].terrainRadius
    );
    await window.terrainManager.initialize(spawnPosition);
  }
}

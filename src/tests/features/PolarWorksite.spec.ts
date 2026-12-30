import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { Quaternion, Vector3 } from '@babylonjs/core';
import { expect, it } from 'vitest';
import { Regolith } from '@/models/inventory/items';
import WorldManager from '@/models/terrain/WorldManager';
import BuildingSpawnService from '@/services/BuildingSpawnService';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
it.each(['north', 'south'] as const)(
  'keeps a newly planned %s site registered through its paid supply and reload',
  async (chart) => {
    const old = WorldManager.getGlobalPlayerPosition(),
      oldChart = WorldManager.terrainChart;
    try {
      setActivePinia(createPinia());
      WorldManager.setGlobalPlayerPosition(
        new Vector3(1000, 0, chart === 'north' ? 64 : 9152),
        chart
      );
      const player = 'registered-worksite-' + chart;
      usePlayerStore().setPlayerId(player);
      const inventory = useInventoryStore();
      await inventory.initializeInventory(player);
      await inventory.addItem(player, new Regolith(3));
      const buildings = useBuildingStore(),
        production = useProductionStore();
      await production.load();
      buildings.openConstruction('replicator_01');
      buildings.selectBlueprintToBuild('replicator_01');
      const position = new Vector3(8, 0, 4),
        geographic = WorldManager.toGlobal(position);
      const id = await buildings.confirmWorksite(position, Quaternion.Identity(), 0);
      expect(id, production.message).toBeDefined();
      expect(await production.deliverWorksite(id!, true), production.message).toBe(true);
      const site = production.data.worksites![id!];
      expect(site.delivered.regolith).toBe(3);
      expect(inventory.getItemById('regolith')?.quantity ?? 0).toBe(0);
      const saved = JSON.stringify(site);
      expect(BuildingSpawnService.migrateCapAnchor(site.building)).toBe(false);
      expect(site.building.globalPosition).toEqual({
        x: geographic.x,
        y: geographic.y,
        z: geographic.z,
      });
      await production.load();
      expect(JSON.stringify(production.data.worksites![id!])).toBe(saved);
      expect(BuildingSpawnService.migrateCapAnchor(production.data.worksites![id!].building)).toBe(
        false
      );
    } finally {
      WorldManager.setGlobalPlayerPosition(old, oldChart);
    }
  }
);

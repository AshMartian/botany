// Prepared, fresh browser fixtures only. Gameplay irrigation patches existing
// rows and must never recreate a removed structure from stale in-memory data.
import { buildingSchema, gameSaves } from '@/services/GameSaves';
import type { useBuildingStore } from '@/stores/buildingStore';

export async function seedSites(buildings: ReturnType<typeof useBuildingStore>, ids: string[]) {
  const sites = buildings.placedBuildings;
  await gameSaves()
    .database(buildingSchema)
    .transaction(async (tx) => {
      const store = tx.objectStore('placed-structures');
      for (const id of ids) {
        const site = sites.find((s) => s.id === id);
        if (!site) throw Error('Missing fixture site ' + id);
        await store.add(site);
      }
    });
}

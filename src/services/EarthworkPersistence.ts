import { openDB } from 'idb';
import type { TerrainChunkData } from '@/stores/terrainStore';
import type { EarthworkReceipt } from '@/models/machines/EarthworkLedger';
const STORE = 'terrain-chunks';
const marker = (id: string) => '__earthwork_receipt:' + id;
export class EarthworkTerrainConflict extends Error {}
async function database() {
  return openDB('game-terrain', 1, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    },
  });
}
/** Marker and all absolute targets share one terrain transaction, separately from the inventory journal. */
export async function persistEarthworkTerrain(
  receipt: EarthworkReceipt
): Promise<Record<string, TerrainChunkData>> {
  const db = await database(),
    tx = db.transaction(STORE, 'readwrite');
  void tx.done.catch(() => undefined);
  try {
    const applied = await tx.store.get(marker(receipt.id));
    if (applied?.earthworkReceipt === receipt.id) {
      const records = await Promise.all(receipt.chunks.map((chunk) => tx.store.get(chunk.id)));
      const current: Record<string, TerrainChunkData> = {};
      records.forEach((record, index) => {
        if (!record) throw Error('Applied earthwork terrain is unavailable.');
        current[receipt.chunks[index].id] = record;
      });
      await tx.done;
      return current;
    }
    const saved = await Promise.all(
      receipt.chunks.map((chunk) => tx.store.get(chunk.id) as Promise<TerrainChunkData | undefined>)
    );
    const changed: Record<string, TerrainChunkData> = {};
    for (let i = 0; i < receipt.chunks.length; i++) {
      const chunk = receipt.chunks[i],
        current = saved[i];
      if (current && (current.width !== chunk.resolution || current.height !== chunk.resolution))
        throw new EarthworkTerrainConflict('Terrain grid changed after review.');
      if (
        current?.baseGrid &&
        (current.baseGrid.length !== chunk.baseGrid.length ||
          !current.baseGrid.every((q, j) => q === chunk.baseGrid[j]))
      )
        throw new EarthworkTerrainConflict('Terrain base changed after review.');
      const entries = new Map((current?.vertexData ?? []).map((v) => [v.x + ',' + v.y, { ...v }]));
      for (const v of chunk.vertices) {
        const key = v.x + ',' + v.z,
          prior = entries.get(key),
          height = typeof prior?.height === 'number' ? prior.height : null;
        if (height !== v.savedBefore)
          throw new EarthworkTerrainConflict(
            'Terrain was edited after review. No earthwork applied.'
          );
        entries.set(key, { ...prior, x: v.x, y: v.z, height: v.after });
      }
      const next: TerrainChunkData = {
        ...(current ?? chunk.template),
        vertexData: [...entries.values()],
        baseGrid: new Float32Array(chunk.baseGrid),
        updatedAt: new Date().toISOString(),
      };
      changed[chunk.id] = next;
      await tx.store.put(next, chunk.id);
    }
    await tx.store.put({ earthworkReceipt: receipt.id }, marker(receipt.id));
    await tx.done;
    return changed;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /*Already ended.*/
    }
    await tx.done.catch(() => undefined);
    throw error;
  } finally {
    db.close();
  }
}
export async function hasEarthworkTerrain(id: string): Promise<boolean> {
  const db = await database();
  try {
    return (await db.get(STORE, marker(id)))?.earthworkReceipt === id;
  } finally {
    db.close();
  }
}
export async function clearEarthworkTerrainMarker(id: string): Promise<void> {
  const db = await database();
  try {
    await db.delete(STORE, marker(id));
  } finally {
    db.close();
  }
}

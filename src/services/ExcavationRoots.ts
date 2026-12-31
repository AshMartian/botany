import { afterCommit } from '@/services/shared/SharedActions';
import type { RecordTerrainChange } from '@/services/GameSaves';
import { Vector3 } from '@babylonjs/core';
import type { Biosphere } from '@/models/biology/Biosphere';
import { cutRoots, rootsNear } from '@/models/biology/RootNetwork';
import type { IInventoryItem } from '@/models/inventory/InventoryItem';
import { planInventoryAddition, useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { activeOreFrame, engineToOre, orePointInFrame } from '@/models/terrain/OreCoordinates';
import type { ProductionSite } from '@/models/machines/Production';
import type { VolumePoint } from '@/models/terrain/VolumeTypes';
import WorldManager from '@/models/terrain/WorldManager';
import { useBuildingStore } from '@/stores/buildingStore';

/** The terrain ledger is chart-relative. Saved buildings are geographic, while
 * unsaved sites still have engine-local positions. Resolve each only once. */
export function excavationSitePoint(site: ProductionSite, canonicalRaster = false): VolumePoint {
  const p = site.globalPosition;
  // Unloaded simulation has no nearby rendered copy. Keep its saved raster
  // address canonical even when the observer is over half a planet away.
  if (canonicalRaster && activeOreFrame() === 'raster' && p)
    return {
      x: ((p.x % WorldManager.WORLD_WIDTH) + WorldManager.WORLD_WIDTH) % WorldManager.WORLD_WIDTH,
      y: p.y,
      z: p.z,
    };
  const engine = p ? WorldManager.toEngine(new Vector3(p.x, p.y, p.z)) : site.position;
  // Babylon Vector3 stores components in accessors. Materialize a plain
  // point before passing through the frame helper's object spread.
  const { x, y, z } = engineToOre(engine);
  return { x, y, z };
}

export function excavationRoots(bio: Biosphere | undefined, center: VolumePoint, radius: number) {
  if (!bio) return [];
  const frame = activeOreFrame();
  return rootsNear(
    useBuildingStore().placedBuildings,
    bio,
    { id: 'risk', center, radius },
    (site) => {
      return orePointInFrame(excavationSitePoint(site), frame, center);
    }
  );
}

type LoweredSample = { center: VolumePoint; depth: number; area: number };

/** Integrate the part of each lowered surface sample that actually crossed a mat. */
export function shovelRootVolumes(bio: Biosphere | undefined, lowered: readonly LoweredSample[]) {
  const totals = new Map<string, number>();
  if (!bio || !lowered.length) return totals;
  const first = lowered[0].center;
  const reach = Math.max(
    ...lowered.map(
      ({ center, depth }) =>
        Math.hypot(center.x - first.x, center.y - first.y, center.z - first.z) + depth
    )
  );
  for (const zone of excavationRoots(bio, first, reach)) {
    let volume = 0;
    for (const { center, depth, area } of lowered) {
      if ((center.x - zone.x) ** 2 + (center.z - zone.z) ** 2 > zone.radius ** 2) continue;
      const overlap = Math.min(center.y, zone.top) - Math.max(center.y - depth, zone.bottom);
      if (overlap > 0) volume += overlap * area;
    }
    if (volume > 1e-6) totals.set(zone.id, volume);
  }
  return totals;
}

/** Called inside the shovel's exclusive inventory queue. A stale mesh or
 * switched tool must reverse both the scoop and its biological effects. */
export async function saveRootStroke(
  owned: import('@/stores/inventoryStore').InventoryCommand,
  playerId: string,
  item: IInventoryItem,
  lowered: readonly LoweredSample[],
  apply: (recordChange: RecordTerrainChange) => Promise<boolean> | boolean
) {
  const pack = useInventoryStore();
  const production = useProductionStore();
  const grant = planInventoryAddition(pack.items, item, pack.maxInventorySize);
  if (grant.added !== 1) return false;
  const saved = await pack.commitTerrainChange(
    owned,
    playerId,
    grant.items,
    apply,
    { source: 'terrain.regolith', amount: 1 },
    (state) => {
      const bio = state.biology;
      const previous: Biosphere['beds'] = {};
      if (bio) {
        const volumes = shovelRootVolumes(bio, lowered);
        for (const id of volumes.keys()) previous[id] = structuredClone(bio.beds[id]);
        cutRoots(bio, volumes);
      }
      return previous;
    }
  );
  if (!saved?.production) return false;
  const next = saved.production;
  afterCommit(owned.room, () => {
    if (playerId === pack.currentPlayerId) production.data = next;
  });
  return true;
}

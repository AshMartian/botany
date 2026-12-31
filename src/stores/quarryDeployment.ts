import { afterCommit, withSharedMutation, type RoomOwner } from '@/services/shared/SharedActions';
import { v4 as uuid } from 'uuid';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { FabricationCatalog } from '@/models/building/FabricationCatalog';
import { materialCounts, materialId } from '@/models/machines/MaterialAccess';
import { finitePoint, localPosition, type WorldPoint } from '@/models/machines/Spatial';
import type { ProductionState } from '@/models/machines/Production';
import {
  hasSavedConstruction,
  saveQuarryReplacement,
  savedQuarryReplacement,
  useBuildingStore,
  type PlacedBuildingData,
} from './buildingStore';
import { useInventoryStore } from './inventoryStore';
import { useMaterialStore } from './materialStore';
import { usePlayerStore } from './playerStore';
import { useProductionStore } from './productionStore';

const EXCAVATOR = 'excavator_01';

function quarryBill() {
  const blueprint = BuildRegistry.getById(EXCAVATOR);
  if (!blueprint) throw new Error('Terr-C construction blueprint unavailable.');
  return FabricationCatalog.bill(blueprint);
}

export function quarryFunding(position: WorldPoint, automatic: boolean) {
  const materials = useMaterialStore();
  const cost = quarryBill();
  const stock = materialCounts(
    automatic ? [] : useInventoryStore().items,
    useProductionStore().data,
    materials.sources(position)
  );
  const missing = Object.fromEntries(
    Object.entries(cost).map(([name, q]) => [name, Math.max(0, q - (stock[materialId(name)] ?? 0))])
  );
  return {
    cost,
    missing,
    affordable: Object.values(missing).every((n) => !n),
    useStorage: materials.useStorage,
  };
}

export function quarryReplacement(previousId: string): PlacedBuildingData | undefined {
  return useBuildingStore().placedBuildings.find(
    (s) => s.blueprintId === EXCAVATOR && s.replacesQuarryId === previousId
  );
}

type DeploymentResult = { ok: true; building: PlacedBuildingData } | { ok: false; message: string };

/** A dispatch never uses a placement ghost. Publish only after both the bill and
 * the anchored structure are durable, then let the normal production tick start it. */
export async function deployQuarry(
  previousId: string,
  position: WorldPoint,
  automatic: boolean,
  validate: (production: ProductionState, sites: readonly PlacedBuildingData[]) => string | null,
  parent?: RoomOwner
): Promise<DeploymentResult> {
  return withSharedMutation(async (room) => {
    const existing = quarryReplacement(previousId);
    if (existing) return { ok: true, building: existing };
    const buildings = useBuildingStore();
    const inventory = useInventoryStore();
    const materials = useMaterialStore();
    const playerId = usePlayerStore().selfPlayerId || inventory.currentPlayerId;
    if (!playerId || !inventory.isInitialized || !useProductionStore().ready)
      return { ok: false, message: 'Waiting for construction supplies to load.' };
    if (materials.pending || buildings.isPlacementPending || buildings.pendingPlacementRefund)
      return { ok: false, message: 'Waiting for another construction payment.' };
    if (!finitePoint(position) || !Number.isFinite(position.y))
      return { ok: false, message: 'Survey the replacement site again.' };
    const check = (
      production: ProductionState,
      sites: readonly PlacedBuildingData[] = buildings.placedBuildings
    ) => {
      if (automatic && !materials.useStorage)
        return 'Enable Storage Zones to automate Terr-C construction.';
      if (!sites.some((s) => s.id === previousId && s.blueprintId === EXCAVATOR))
        return 'Original excavator no longer exists.';
      return validate(production, sites);
    };
    try {
      let blocked: string | null = null;
      const anchor = { x: position.x, y: position.y, z: position.z };
      const cost = quarryBill();
      const site: PlacedBuildingData = {
        id: EXCAVATOR + '_' + uuid(),
        blueprintId: EXCAVATOR,
        replacesQuarryId: previousId,
        placedByPlayerId: playerId,
        paidMaterials: cost,
        anchorVersion: 2,
        surfaceFrameVersion: 2,
        globalPosition: anchor,
        position: localPosition(anchor, materials.spatialOrigin()),
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      };
      const paid = await materials.withConstructionPayment(
        { id: site.id, playerId, cost, center: anchor, storageOnly: automatic, validate: check },
        (state) =>
          saveQuarryReplacement(
            site,
            (saved) => {
              // Authorization, terrain or a nearby structure may have changed while queued.
              blocked = check(state, saved);
              return blocked;
            },
            room
          ),
        (key) => hasSavedConstruction(key, room),
        room
      );
      // Recover a successful insert followed by an interrupted receipt close, or
      // a competing client's already paid site. Never publish an unsaved attempt.
      const building = paid ? site : await savedQuarryReplacement(previousId, room);
      if (!building) return { ok: false, message: blocked || materials.message };
      afterCommit(room, () => {
        if (!buildings.placedBuildings.some((s) => s.id === building.id))
          buildings.placedBuildings.push(building);
      });
      return { ok: true, building };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : 'Terr-C deployment failed.',
      };
    }
  }, parent);
}

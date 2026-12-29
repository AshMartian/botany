import { shallowRef } from 'vue';
import type { PickingInfo } from '@babylonjs/core';
import { useProductionStore } from '@/stores/productionStore';
import { useColonyStore } from '@/stores/colonyStore';
import { activeOreFrame } from '@/models/terrain/OreCoordinates';

export interface ResourceReadout {
  title: string;
  itemId: string;
  distance: number;
  lines: string[];
}

/** Inspection is read-only. It never supplies an action or increases interaction reach. */
export const resourceInspection = shallowRef<ResourceReadout | null>(null);
export const inspectionReach = (tool?: string) => (tool === 'scanner' ? 48 : 22);

export function inspectResource(hit: PickingInfo | null, scanner: boolean): ResourceReadout | null {
  if (!hit?.hit || !hit.pickedMesh || !hit.pickedPoint || !Number.isFinite(hit.distance))
    return null;
  if (hit.distance > inspectionReach(scanner ? 'scanner' : undefined)) return null;
  const metadata = hit.pickedMesh.metadata;
  const production = useProductionStore();
  const distance = Math.round(hit.distance);
  if (metadata?.oreBeacon) {
    const deposit = production.data.ore?.deposits[metadata.oreBeacon];
    if (!deposit || (deposit.frame ?? 'raster') !== activeOreFrame()) return null;
    const depth = deposit.surfaceY - deposit.center.y;
    const floorOffset = Number.isFinite(metadata.surveyFloorOffset)
      ? metadata.surveyFloorOffset
      : 0;
    const top = depth - deposit.radius - floorOffset;
    const bottom = depth + deposit.radius - floorOffset;
    const depthLine =
      Math.abs(floorOffset) > 0.05
        ? bottom < 0
          ? `Vein ${(-bottom).toFixed(1)}–${(-top).toFixed(1)} m above this floor`
          : top <= 0
            ? `At vein level · extends ${bottom.toFixed(1)} m below this floor`
            : `Vein ${top.toFixed(1)}–${bottom.toFixed(1)} m below this floor`
        : `Vein ${Math.max(0, top).toFixed(1)}–${bottom.toFixed(1)} m below survey surface`;
    return {
      title: (deposit.itemId === 'iron_ore' ? 'Iron Ore' : 'Silica Ore') + ' survey flag',
      itemId: deposit.itemId,
      distance,
      lines: [
        `${Math.max(0, deposit.capacity - deposit.spent)} / ${deposit.capacity} units remaining`,
        depthLine,
        Math.abs(floorOffset) > 0.05
          ? `Floor ${Math.abs(floorOffset).toFixed(1)} m ${floorOffset > 0 ? 'below' : 'above'} the original survey surface`
          : 'Equip the auger to recover ore below this flag.',
      ],
    };
  }
  if (!scanner) return null;
  const surfaceItem = metadata?.isResource
    ? metadata.resourceType
    : metadata?.isWorldDrop
      ? metadata.itemType
      : undefined;
  if (typeof surfaceItem === 'string') {
    const itemId = surfaceItem;
    return {
      title: itemId.replace(/_/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase()),
      itemId,
      distance,
      lines: [
        metadata.isLoose || metadata.isWorldDrop
          ? 'Loose surface pickup · approach to collect'
          : 'Surface deposit · approach with the appropriate tool',
      ],
    };
  }
  if (metadata?.isTerrainChunk || metadata?.volumetricTerrain) {
    const colony = useColonyStore();
    if (colony.data.waterFrameBroken) return null;
    const lens = colony.surveyWater(hit.pickedPoint);
    const signals = production.data.surveyEquipment?.waterSignals;
    // Looking alone must not discover a new lens or reveal unscanned ground.
    const known = signals?.[activeOreFrame() + '/' + lens.key];
    if (!known || known.frame !== activeOreFrame()) return null;
    return {
      title: lens.left > 0 ? 'Subsurface water · buried ice' : 'Depleted buried ice lens',
      itemId: 'water',
      distance,
      lines: [
        `${lens.left.toFixed(1)} / ${lens.capacity} L remaining`,
        `Surveyed cell ${lens.key} · 12 m across`,
        'Place a powered water extractor over this lens.',
      ],
    };
  }
  return null;
}

export function showResourceInspection(hit: PickingInfo | null, scanner: boolean) {
  const next = inspectResource(hit, scanner);
  if (JSON.stringify(next) !== JSON.stringify(resourceInspection.value))
    resourceInspection.value = next;
}

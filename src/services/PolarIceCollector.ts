import type { PickingInfo } from '@babylonjs/core';
import type { ReportResourceChange } from './ActionFeedback';
import type { InteractionHandler } from './CrosshairService';
import WorldManager from '@/models/terrain/WorldManager';
import { polarSurfaceAt } from '@/models/terrain/PolarBiome';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';

/** Harvest the geographic surface layer; G leaves ordinary regolith excavation on F. */
export class PolarIceCollector implements InteractionHandler {
  readonly icon = 'ice';
  public priority = 4;
  private pending = false;
  private surface(hit: PickingInfo | null) {
    if (!hit?.pickedPoint || !hit.pickedMesh) return null;
    const metadata = hit.pickedMesh.metadata;
    if (!metadata?.isTerrainChunk && !metadata?.volumetricTerrain) return null;
    if (metadata.volumetricTerrain) {
      const top = window.terrainManager?.sampleHeightAtEngine(
        hit.pickedPoint.x,
        hit.pickedPoint.z
      )?.y;
      // The shared polar mask belongs to the intact surface, not exposed cave walls.
      if (top === undefined || hit.pickedPoint.y < top - 0.12) return null;
    }
    const point = WorldManager.toGlobal(hit.pickedPoint);
    return { point, ...polarSurfaceAt(point, useInventoryStore().polarSpent) };
  }
  canInteract(hit: PickingInfo | null) {
    return !this.pending && useInventoryStore().polarReady && !!this.surface(hit)?.kind;
  }
  getInteractionText(hit: PickingInfo | null): [string, string] {
    const surface = this.surface(hit);
    if (!surface?.kind) return ['', 'G'];
    const co2 = surface.kind === 'frozen_co2';
    return [
      `Harvest ${co2 ? 'Frozen CO₂' : 'Water Ice'} · ${(co2 ? surface.co2 : surface.water).left} kg`,
      'G',
    ];
  }
  getActions(hit: PickingInfo | null): import('@/stores/playerStore').WorldAction[] {
    const surface = this.surface(hit);
    const co2 = surface?.kind === 'frozen_co2';
    const remaining = surface ? (co2 ? surface.co2 : surface.water).left : 0;
    return [
      {
        text: surface?.kind ? `Harvest ${co2 ? 'Frozen CO₂' : 'Water Ice'} · ${remaining} kg` : '',
        key: 'E',
        alias: 'G',
        icon: this.icon,
        displayText: 'Harvest ' + remaining + ' kg',
        resourceItemId: surface?.kind ?? undefined,
        resourceIntent: 'Harvest',
      },
    ];
  }
  async onInteract(hit: PickingInfo | null, _key?: string, report?: ReportResourceChange) {
    if (!this.canInteract(hit)) return;
    const surface = this.surface(hit)!;
    this.pending = true;
    try {
      const store = useInventoryStore();
      const result = await store.harvestPolar(
        usePlayerStore().selfPlayerId || '',
        surface.point,
        surface.kind!
      );
      store.polarMessage = result.added
        ? `Stored ${result.added} kg ${surface.kind === 'frozen_co2' ? 'frozen CO₂ in an insulated canister' : 'water ice'}.`
        : result.reason === 'full'
          ? 'Inventory full. Deposit unchanged.'
          : result.reason === 'empty'
            ? 'Accessible surface stock exhausted.'
            : 'Harvest was not saved. Check storage and retry.';
      if (result.added && surface.kind) report?.([{ itemId: surface.kind, delta: result.added }]);
    } finally {
      this.pending = false;
    }
  }
}
export const polarIceCollector = new PolarIceCollector();

import { soilAt, splitGround } from '@/models/biology/Biosphere';
import { cutRoots, rootWarning } from '@/models/biology/RootNetwork';
import { excavationRoots } from '../ExcavationRoots';
import WorldManager from '@/models/terrain/WorldManager';
import { PickingInfo } from '@babylonjs/core';
import type { InteractionHandler } from '../CrosshairService';
import { excavationService } from '../ExcavationService';
import { engineToOre } from '@/models/terrain/OreCoordinates';
import { useExcavationToolStore } from '@/stores/excavationToolStore';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore, planInventoryAddition } from '@/stores/inventoryStore';
import { productionItem } from '@/models/machines/Production';
import { useColonyStore } from '@/stores/colonyStore';

export class VolumetricExcavationHandler implements InteractionHandler {
  readonly icon = 'auger';
  priority = 25;
  private pending = false;
  canInteract(hit: PickingInfo | null): boolean {
    const tool = useExcavationToolStore();
    return (
      !this.pending &&
      !!hit?.pickedPoint &&
      !!hit.pickedMesh &&
      tool.enabled &&
      (!!hit.pickedMesh.metadata?.isTerrainChunk || !!hit.pickedMesh.metadata?.volumetricTerrain)
    );
  }
  getInteractionText(hit?: PickingInfo | null): [string, string] {
    const wait = Math.ceil(
      ((useProductionStore().data.excavation?.manualReadyAt ?? 0) - Date.now()) / 1000
    );
    if (wait > 0) return [`Auger cooling · ${wait}s`, 'F'];
    const bio = useProductionStore().data.biology;
    const radius = useExcavationToolStore().radius;
    const quality = hit?.pickedPoint && soilAt(bio, WorldManager.toGlobal(hit.pickedPoint)).quality;
    const warning =
      hit?.pickedPoint &&
      rootWarning(excavationRoots(bio, engineToOre(hit.pickedPoint), radius).length);
    const label = quality ? ' · soil quality ' + Math.round(quality * 100) + '%' : '';
    return [
      `Excavate · ${(radius * 2).toFixed(1)} m diameter` + (warning ? ' · ' + warning : label),
      'F',
    ];
  }
  async onInteract(hit: PickingInfo | null): Promise<void> {
    if (!this.canInteract(hit) || !hit?.pickedPoint) return;
    const tool = useExcavationToolStore(),
      production = useProductionStore();
    const service = excavationService(globalThis.scene);
    if (!service || !production.ready) {
      tool.status = 'Excavation save is still loading.';
      return;
    }
    const ground = WorldManager.toGlobal(hit.pickedPoint);
    const point = engineToOre(hit.pickedPoint);
    // Cut around the actual contact, allowing horizontal tunnels and retained ceilings.
    const center = { x: point.x, y: point.y, z: point.z };
    const inventory = useInventoryStore();
    const stack = inventory.loadout.hand?.stackId;
    const radius = tool.radius;
    if ((production.data.excavation?.manualReadyAt ?? 0) > Date.now()) return;
    this.pending = true;
    let earned = 0;
    try {
      const success = await production.transact((draft) => {
        if ((draft.production.excavation?.manualReadyAt ?? 0) > Date.now())
          throw new Error('The auger is cooling.');
        // A queued save may outlive a hotbar switch or an inventory transfer.
        if (!stack || !tool.enabled || inventory.loadout.hand?.stackId !== stack ||
          !draft.items.some(i => i.stackId === stack && i.id === 'auger' && i.quantity === 1 &&
            i.position.type === 'hotbar' && i.position.index === inventory.activeHotbarSlot))
          throw new Error('Select the Field Auger to excavate.');
        const result = service.cut(draft.production, center, radius, true);
        if (result.removedVolume <= 1e-6)
          throw new Error('No removable rock here. Supports and empty space yield nothing.');
        const grants = {
          ...splitGround(draft.production.biology, ground, result.regolith),
          ...result.oreItems,
        };
        for (const [id, quantity] of Object.entries(grants)) {
          if (!(quantity > 0)) continue;
          const plan = planInventoryAddition(
            draft.items,
            productionItem(id, quantity),
            useInventoryStore().maxInventorySize
          );
          if (plan.added !== quantity)
            throw new Error('Inventory full. Deposit stock before excavating; terrain retained.');
          draft.items = plan.items;
        }
        const work =
          result.regolithVolume / 4 +
          Object.values(result.removedRegions).reduce((sum, n) => sum + n, 0) / 2;
        result.state.manualReadyAt = Date.now() + Math.max(1000, work * 1000);
        draft.production.excavation = result.state;
        draft.production.ore = result.ore;
        const wounded = cutRoots(draft.production.biology, result.rootVolumes);
        earned = Object.values(grants).reduce((sum, n) => sum + n, 0);
        const summary = Object.entries(grants)
          .filter(([, n]) => n > 0)
          .map(([id, n]) => `${n} ${productionItem(id).name}`)
          .join(', ');
        const outcome = wounded
          ? 'Roots damaged. Feed the affected domes to restore them.'
          : 'Discoveries and reserves saved.';
        return `${result.removedVolume.toFixed(1)} m³ removed · ${summary || 'fractional material saved'} · ${outcome}`;
      });
      tool.status = production.message;
      if (success) {
        if (earned > 0) useColonyStore().earn(earned);
      }
    } finally {
      this.pending = false;
    }
  }
}

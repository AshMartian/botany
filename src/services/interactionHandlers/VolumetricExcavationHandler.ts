import { excavationExperience } from '@/models/ExperienceRewards';
import { soilAt, splitGround } from '@/models/biology/Biosphere';
import { cutRoots, rootWarning } from '@/models/biology/RootNetwork';
import { excavationRoots } from '../ExcavationRoots';
import WorldManager from '@/models/terrain/WorldManager';
import { PickingInfo } from '@babylonjs/core';
import type { InteractionHandler } from '../CrosshairService';
import type { ReportResourceChange, ResourceChange } from '../ActionFeedback';
import { excavationService } from '../ExcavationService';
import { activeOreFrame, engineToOre } from '@/models/terrain/OreCoordinates';
import { ORE_VOLUME_PER_UNIT } from '@/models/terrain/UndergroundOre';
import { useExcavationToolStore } from '@/stores/excavationToolStore';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore, planInventoryAddition } from '@/stores/inventoryStore';
import { productionItem } from '@/models/machines/Production';
import { gainExperience } from '@/services/Experience';
import { showAuger } from '../ToolPreview';

export class VolumetricExcavationHandler implements InteractionHandler {
  readonly icon = 'auger' as const;
  priority = 25;
  private pending = false;
  private cooling?: { readyAt: number; durationMs: number };
  canInteract(hit: PickingInfo | null): boolean {
    const tool = useExcavationToolStore();
    return (
      !!hit?.pickedPoint &&
      !!hit.pickedMesh &&
      tool.enabled &&
      (!!hit.pickedMesh.metadata?.isTerrainChunk || !!hit.pickedMesh.metadata?.volumetricTerrain)
    );
  }
  getActions(hit?: PickingInfo | null) {
    const readyAt = useProductionStore().data.excavation?.manualReadyAt ?? 0;
    const remainingMs = Math.max(0, readyAt - Date.now());
    // Older saves retain the authoritative deadline. Latch its remaining span
    // once so a readout refreshed every frame cannot restart the progress fill.
    if (remainingMs > 0 && this.cooling?.readyAt !== readyAt)
      this.cooling = { readyAt, durationMs: remainingMs };
    const pending = this.pending || !useProductionStore().ready;
    if (hit && this.canInteract(hit))
      showAuger(hit, useExcavationToolStore().radius, pending || remainingMs > 0);
    const warning = hit?.pickedPoint
      ? rootWarning(
          excavationRoots(
            useProductionStore().data.biology,
            engineToOre(hit.pickedPoint),
            useExcavationToolStore().radius
          ).length
        )
      : '';
    return [
      {
        text: 'Bore',
        displayText: 'Bore',
        icon: this.icon,
        resourceIntent: 'auger',
        detail: warning || 'Approximate cut envelope',
        disabled: pending || remainingMs > 0,
        cooldown: pending
          ? { readyAt: 0, durationMs: 0, pending: true }
          : remainingMs > 0
            ? this.cooling
            : undefined,
      },
    ];
  }
  getInteractionText(hit?: PickingInfo | null): [string, string] {
    const bio = useProductionStore().data.biology;
    const radius = useExcavationToolStore().radius;
    const quality = hit?.pickedPoint && soilAt(bio, WorldManager.toGlobal(hit.pickedPoint)).quality;
    const warning =
      hit?.pickedPoint &&
      rootWarning(excavationRoots(bio, engineToOre(hit.pickedPoint), radius).length);
    const label = quality ? ' · soil quality ' + Math.round(quality * 100) + '%' : '';
    return ['Bore' + (warning ? ' · ' + warning : label), 'F'];
  }
  async onInteract(
    hit: PickingInfo | null,
    _key?: string,
    report?: ReportResourceChange
  ): Promise<void> {
    if (this.pending || !this.canInteract(hit) || !hit?.pickedPoint) return;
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
    let accepted: ResourceChange[] = [];
    let cooling: { readyAt: number; durationMs: number } | undefined;
    try {
      const cutId = crypto.randomUUID(),
        chart = activeOreFrame(),
        origin = JSON.stringify(WorldManager.getTerrainOrigin());
      await service.prepareCut(production.data, center, radius, cutId);
      const success = await production.transact((draft) => {
        if (
          globalThis.scene?.isDisposed ||
          excavationService(globalThis.scene) !== service ||
          chart !== activeOreFrame() ||
          origin !== JSON.stringify(WorldManager.getTerrainOrigin())
        )
          throw new Error('Terrain view changed · excavation and reserves retained.');
        if ((draft.production.excavation?.manualReadyAt ?? 0) > Date.now())
          throw new Error('The auger is cooling.');
        // A queued save may outlive a hotbar switch or an inventory transfer.
        if (
          !stack ||
          !tool.enabled ||
          inventory.loadout.hand?.stackId !== stack ||
          !draft.items.some(
            (i) =>
              i.stackId === stack &&
              i.id === 'auger' &&
              i.quantity === 1 &&
              i.position.type === 'hotbar' &&
              i.position.index === inventory.activeHotbarSlot
          )
        )
          throw new Error('Select the Field Auger to excavate.');
        const result = service.cut(draft.production, center, radius, true, cutId);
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
        const durationMs = Math.max(1000, work * 1000);
        result.state.manualReadyAt = Date.now() + durationMs;
        cooling = { readyAt: result.state.manualReadyAt, durationMs };
        draft.production.excavation = result.state;
        draft.production.ore = result.ore;
        const wounded = cutRoots(draft.production.biology, result.rootVolumes);
        earned = excavationExperience(grants);
        accepted = Object.entries(grants)
          .filter(([, n]) => n > 0)
          .map(([itemId, delta]) => ({ itemId, delta }));
        const summary = Object.entries(grants)
          .filter(([, n]) => n > 0)
          .map(([id, n]) => `${n} ${productionItem(id).name}`)
          .join(', ');
        const outcome = wounded
          ? 'Roots damaged. Feed the affected domes to restore them.'
          : 'Discoveries and reserves saved.';
        const fractionalOre = Object.entries(result.removedRegions)
          .filter(
            ([id, volume]) =>
              volume > 1e-6 && result.ore.deposits[id]?.spent < result.ore.deposits[id]?.capacity
          )
          .map(([id]) => {
            const deposit = result.ore.deposits[id];
            const credit = result.ore.loose[id] ?? 0;
            return credit > 1e-6
              ? `${credit.toFixed(1)} / ${ORE_VOLUME_PER_UNIT} m³ toward ${productionItem(deposit.itemId).name}`
              : '';
          })
          .filter(Boolean)
          .join(', ');
        return `${result.removedVolume.toFixed(1)} m³ removed · ${summary || 'fractional material saved'}${fractionalOre ? ' · ' + fractionalOre : ''} · ${outcome}`;
      });
      tool.status = production.message;
      if (success) {
        this.cooling = cooling;
        if (accepted.length) report?.(accepted);
        if (earned > 0) await gainExperience({ source: 'terrain.excavation', amount: earned });
      }
    } catch (error) {
      tool.status =
        error instanceof Error
          ? error.message
          : 'Terrain calculation failed · existing terrain retained.';
    } finally {
      this.pending = false;
    }
  }
}

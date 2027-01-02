import type { RecordTerrainChange } from '@/services/GameSaves';
import { soilAt } from '@/models/biology/Biosphere';
import type { ReportResourceChange } from './ActionFeedback';
import { rootWarning } from '@/models/biology/RootNetwork';
import { saveRootStroke, shovelRootVolumes } from './ExcavationRoots';
import WorldManager from '@/models/terrain/WorldManager';
import { useProductionStore } from '@/stores/productionStore';
import {
  strike,
  toolReach,
  collectResource,
  collectionReach,
} from '@/models/common/character/ToolMotion';
import { collectionMotion } from '@/models/common/character/ActionMotion';
import { showBrush, kickSoil } from './ToolPreview';
import { useExcavationToolStore } from '@/stores/excavationToolStore';
import { planResourceConsumption, hasRequiredResources } from '@/models/inventory/ResourceCost';
// src/services/RegolithCollector.ts
import { PickingInfo, Scene, type Observer, type Node } from '@babylonjs/core';
import { InteractionHandler } from '@/services/CrosshairService';
import { useInventoryStore, planInventoryAddition } from '@/stores/inventoryStore';
import { usePlayerStore, type WorldAction } from '@/stores/playerStore';
import { Regolith, Soil } from '@/models/inventory/items';
import TerrainModificationManager from '@/models/terrain/TerrainModificationManager';

/**
 * RegolithCollector - Handles regolith collection from terrain
 * Implements the InteractionHandler interface to integrate with the CrosshairService
 */
class RegolithCollector implements InteractionHandler {
  get icon() {
    return this.mode ? ('terrain' as const) : ('collect' as const);
  }
  private lastCollectionTime = 0;
  private grade?: number;
  private preview?: {
    mesh: PickingInfo['pickedMesh'];
    x: number;
    y: number;
    z: number;
    mode: string;
    revision: number;
    state: unknown;
    at: number;
    plan: ReturnType<TerrainModificationManager['quoteShovel']>;
  };
  private previewObserver?: Observer<Node>;
  public endStroke() {
    this.grade = undefined;
  }
  public get strokeGrade() {
    return this.grade;
  }
  public holdGrade(height: number) {
    this.grade ??= height;
  }
  private plan(hit: PickingInfo, preview = false) {
    const mode = this.mode ?? 'Dig',
      mesh = hit.pickedMesh,
      point = hit.pickedPoint;
    if (!mesh || !point) return;
    const y = mode === 'Flatten' ? (this.grade ?? point.y) : point.y;
    const revision = mesh.metadata?.terrainNormalRevision ?? 0,
      state = useProductionStore().data.excavation;
    const previous = this.preview,
      at = performance.now();
    if (
      preview &&
      previous?.mesh === mesh &&
      previous.mode === mode &&
      previous.revision === revision &&
      previous.state === state &&
      at - previous.at < 100 &&
      Math.hypot(point.x - previous.x, y - previous.y, point.z - previous.z) <= 0.08
    )
      return previous.plan;
    const id = mesh.name.split('_').slice(-2).join('_');
    this.modificationManager.setScene(mesh.getScene());
    const plan = this.modificationManager.quoteShovel(id, { x: point.x, y, z: point.z }, mode);
    if (preview) {
      if (this.preview?.mesh !== mesh) {
        if (this.preview?.mesh && this.previewObserver)
          this.preview.mesh.onDisposeObservable.remove(this.previewObserver);
        this.previewObserver =
          mesh.onDisposeObservable.addOnce(() => {
            this.preview = undefined;
            this.previewObserver = undefined;
          }) ?? undefined;
      }
      this.preview = { mesh, x: point.x, y, z: point.z, mode, revision, state, at, plan };
    }
    return plan;
  }
  private scoop(hit?: PickingInfo | null): {
    item: Regolith | Soil;
    label: string;
    detail?: string;
  } {
    const p = hit?.pickedPoint && WorldManager.toGlobal(hit.pickedPoint);
    const field = useProductionStore().data.biology;
    const sample = p && field && soilAt(field, p);
    if (!p || !sample?.quality) return { item: new Regolith(1), label: 'regolith' };
    // Single-item shovel strokes use a stable grain at the actual hit point.
    // The preview and award agree even if the strike animation spans a tick.
    const hash =
      Math.sin(
        Math.round(p.x * 10) * 12.9898 +
          Math.round(p.z * 10) * 78.233 +
          Math.round(p.y * 10) * 39.45
      ) * 43758.5453;
    const item = hash - Math.floor(hash) < sample.fraction ? new Soil() : new Regolith();
    const detail = 'soil quality ' + Math.round(sample.quality * 100) + '%';
    return { item, label: item.name + ' · ' + detail, detail };
  }
  private get mode() {
    const store = useInventoryStore();
    const tool = store.loadout?.hand?.id;
    return tool === 'shovel'
      ? store.shovelMode
      : tool === 'pickaxe' && !useExcavationToolStore().oreOnly
        ? 'Dig'
        : null;
  }
  private get cooldownTime() {
    return collectionMotion.cadenceMs;
  }
  private scene: Scene | null = null;
  private modificationManager: TerrainModificationManager;
  private pending = false;

  constructor() {
    // Get the scene from the global scope if available
    this.scene = globalThis.scene || null;
    // Get the singleton terrain modification manager
    this.modificationManager = TerrainModificationManager.getInstance();
    if (this.scene) {
      this.modificationManager.setScene(this.scene);
    }
  }

  /**
   * Check if the player can interact with the terrain to collect regolith
   */
  public canInteract(hit: PickingInfo | null): boolean {
    const held = useInventoryStore().loadout?.hand?.id;
    if (
      this.pending ||
      (held !== undefined && held !== 'shovel' && held !== 'pickaxe') ||
      (held === 'pickaxe' && useExcavationToolStore().oreOnly) ||
      hit?.pickedMesh?.metadata?.volumetricTerrain
    )
      return false;
    // Check if the hit is valid
    if (!hit?.pickedPoint || !hit.pickedMesh || hit.pickedMesh.isDisposed()) return false;

    // Native heightfield collection must never award material from decorative
    // ground, hidden cavity tops or an immutable saved volume.
    if (!hit.pickedMesh.metadata?.isTerrainChunk) return false;

    const inventoryStore = useInventoryStore();
    if (!usePlayerStore().currentPlayerId) return false;
    if (this.mode) {
      if (
        inventoryStore.loadout.hand?.id === 'pickaxe' &&
        Date.now() - this.lastCollectionTime < 1000
      )
        return false;
      return !!hit.pickedPoint && !!hit.pickedMesh.metadata?.isTerrainChunk;
    }
    if (Date.now() - this.lastCollectionTime < this.cooldownTime) return false;

    // Keep a valid target visible when capacity blocks the command.
    return true;
  }

  /**
   * Get the interaction text to display
   */
  public getInteractionText(hit?: PickingInfo | null): [string, string?] {
    return [this.describeAction(hit).text, 'F'];
  }

  public getActions(hit: PickingInfo | null) {
    return [
      {
        ...this.describeAction(hit),
        key: 'F',
        icon: this.icon,
        resourceIntent: this.mode ?? 'Collect',
      },
    ];
  }

  private describeAction(hit?: PickingInfo | null): {
    text: string;
    displayText?: string;
    resourceItemId?: string;
    resourceDelta?: number;
    detail?: string;
    disabled?: boolean;
    cooldown?: WorldAction['cooldown'];
  } {
    const mode = this.mode;
    const inv = useInventoryStore();
    const plan = hit && this.plan(hit, true);
    const blocked = (text: string, detail?: string, waiting = false) => {
      if (mode && hit && inv.loadout.hand?.id === 'shovel') showBrush(hit, mode, true);
      return {
        text,
        detail,
        disabled: true,
        ...(waiting ? { cooldown: { readyAt: 0, durationMs: 0, pending: true } } : {}),
      };
    };
    if (!plan || plan === 'loading')
      return blocked('Ground loading', 'Wait for the terrain to load.', true);
    if (plan === 'busy') return blocked('Ground changing', 'Try again in a moment.', true);
    if (plan === 'foundation') return blocked('Foundation nearby', 'Aim away from the structure.');
    // The higher-priority solid provider owns the cave-edge envelope. A lower
    // native refusal must not overwrite that preview while offers are merged.
    if (plan === 'excavation')
      return { text: 'Excavation nearby', detail: 'Aim beyond the dig site.', disabled: true };
    if (!plan.changed) return blocked(mode === 'Flatten' ? 'Already level' : 'Try another spot');
    if (!mode && !inv.hasSpaceForItem(this.scoop(hit).item))
      return blocked('Inventory full', 'Store resources to collect more.');
    if (hit) {
      const reach = mode
        ? toolReach(hit, inv.loadout.hand?.id === 'pickaxe')
        : collectionReach(hit, true);
      if (reach) return blocked(reach);
    }
    if (mode && hit) {
      const cost = plan.cost;
      const scoop = this.scoop(hit);
      const issue =
        cost < 0 && !inv.hasSpaceForItem(scoop.item)
          ? 'Inventory full'
          : cost > 0 && !hasRequiredResources(inv.items, { Regolith: cost })
            ? 'Need ' + cost + ' regolith'
            : '';
      if (inv.loadout.hand?.id === 'shovel') showBrush(hit, mode, !!issue);
      const warning =
        !issue && plan?.lowered?.length
          ? rootWarning(shovelRootVolumes(useProductionStore().data.biology, plan.lowered).size)
          : '';
      return {
        text:
          issue ||
          mode +
            (cost !== 0
              ? ' · ' +
                (cost > 0 ? '−' : '+') +
                Math.abs(cost) +
                ' ' +
                (cost < 0 ? scoop.label : 'regolith')
              : '') +
            (warning ? ' · ' + warning : ''),
        displayText: issue ? (issue === 'Need ' + cost + ' regolith' ? 'Need' : issue) : mode,
        resourceItemId: issue
          ? issue === 'Need ' + cost + ' regolith'
            ? 'regolith'
            : undefined
          : cost
            ? cost > 0
              ? 'regolith'
              : scoop.item.id
            : undefined,
        resourceDelta:
          cost && (!issue || issue === 'Need ' + cost + ' regolith') ? -cost : undefined,
        detail: !issue
          ? [cost < 0 && scoop.detail, warning].filter(Boolean).join(' ') || undefined
          : undefined,
        disabled: !!issue,
      };
    }
    const scoop = this.scoop(hit),
      label = scoop.label;
    if (!inv.hasSpaceForItem(scoop.item))
      return blocked('Inventory full', 'Store resources to collect more.');
    const warning = rootWarning(
      shovelRootVolumes(useProductionStore().data.biology, plan.lowered).size
    );
    return {
      text:
        'Collect ' + (label === 'regolith' ? 'Regolith' : label) + (warning ? ' · ' + warning : ''),
      displayText: 'Collect',
      resourceItemId: scoop.item.id,
      resourceDelta: 1,
      detail: [scoop.detail, warning].filter(Boolean).join(' ') || undefined,
    };
  }

  /**
   * Handle the actual interaction when triggered
   */
  public async onInteract(
    hit: PickingInfo | null,
    key?: string,
    report?: ReportResourceChange
  ): Promise<void> {
    // Handle null hit case
    if (!hit) {
      console.warn('RegolithCollector: onInteract called with null hit.');
      return;
    }
    // Check canInteract using the provided hit
    if (!this.canInteract(hit)) return;

    const inventoryStore = useInventoryStore();
    const playerStore = usePlayerStore();
    const playerId = playerStore.currentPlayerId;

    if (!playerId) return;

    // Get the mesh and hit point
    const mesh = hit.pickedMesh;
    const hitPoint = hit.pickedPoint;

    if (!mesh || !hitPoint) return;

    const startedAt = Date.now();
    this.pending = true;
    try {
      const mode = this.mode;
      const tool = inventoryStore.loadout.hand?.id;
      const outOfReach = () =>
        mode ? toolReach(hit, tool === 'pickaxe') : collectionReach(hit, true);
      const scoop = this.scoop(hit).item;
      // A tool strike must lower real ground before granting its item.
      const plan = this.plan(hit);
      if (!plan || typeof plan === 'string' || !plan.changed || outOfReach()) return;
      const { cost } = plan;
      if (cost > 0 && !hasRequiredResources(inventoryStore.items, { Regolith: cost })) return;
      if (cost < 0 && !inventoryStore.hasSpaceForItem(scoop)) return;
      if (key && mode === 'Flatten') this.grade ??= hitPoint.y;
      const stack = inventoryStore.loadout.hand?.stackId;
      const stillSelected = () =>
        this.mode === mode &&
        inventoryStore.loadout.hand?.id === tool &&
        inventoryStore.loadout.hand?.stackId === stack &&
        !mesh.isDisposed();
      if (
        mode
          ? !(await strike(hit, tool === 'pickaxe' ? 'Pick' : mode))
          : !(await collectResource(hit, true))
      )
        return;
      if (!stillSelected()) return;
      const done = await inventoryStore.withExclusiveAccess(playerId, async (_commit, owned) => {
        if (!stillSelected() || outOfReach()) return false;
        const { apply } = plan;
        if (!cost) return apply(undefined, owned.room);
        const finish = (recordChange: RecordTerrainChange) =>
          stillSelected() && plan.apply(recordChange, owned.room);
        if (
          cost < 0 &&
          plan.lowered?.length &&
          shovelRootVolumes(useProductionStore().data.biology, plan.lowered).size
        )
          return saveRootStroke(owned, playerId, scoop.serialize(), plan.lowered, finish);
        const before = inventoryStore.items;
        const grant =
          cost < 0
            ? planInventoryAddition(before, scoop.serialize(), inventoryStore.maxInventorySize)
            : null;
        const next = grant
          ? grant.added === 1
            ? grant.items
            : null
          : planResourceConsumption(before, { Regolith: cost });
        return (
          !!next &&
          !!(await inventoryStore.commitTerrainChange(
            owned,
            playerId,
            next,
            finish,
            cost < 0 ? { source: 'terrain.regolith', amount: 1 } : undefined
          ))
        );
      });
      if (!done || !stillSelected() || playerId !== playerStore.currentPlayerId) return;
      if (cost)
        report?.([{ itemId: cost < 0 ? scoop.id : 'regolith', delta: cost < 0 ? 1 : -cost }]);
      kickSoil(hit);
      this.lastCollectionTime = mode ? Date.now() : startedAt;
    } catch (error) {
      console.warn('Regolith collection requires save recovery:', error);
    } finally {
      this.pending = false;
    }
  }
}

export default new RegolithCollector();

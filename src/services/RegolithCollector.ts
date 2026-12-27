import { soilAt } from '@/models/biology/Biosphere';
import { rootWarning } from '@/models/biology/RootNetwork';
import { saveRootStroke, shovelRootVolumes } from './ExcavationRoots';
import WorldManager from '@/models/terrain/WorldManager';
import { useProductionStore } from '@/stores/productionStore';
import { strike, toolReach } from '@/models/common/character/ToolMotion';
import { showBrush, kickSoil } from './ToolPreview';
import { useExcavationToolStore } from '@/stores/excavationToolStore';
import { planResourceConsumption, hasRequiredResources } from '@/models/inventory/ResourceCost';
import { useColonyStore } from '@/stores/colonyStore';
// src/services/RegolithCollector.ts
import { PickingInfo, Scene } from '@babylonjs/core';
import { InteractionHandler } from '@/services/CrosshairService';
import { useInventoryStore, planInventoryAddition } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { Regolith, Soil } from '@/models/inventory/items';
import TerrainModificationManager from '@/models/terrain/TerrainModificationManager';

/**
 * RegolithCollector - Handles regolith collection from terrain
 * Implements the InteractionHandler interface to integrate with the CrosshairService
 */
class RegolithCollector implements InteractionHandler {
  get icon() {
    return this.mode ? 'terrain' as const : 'collect' as const;
  }
  private lastCollectionTime = 0;
  private grade?: number;
  public endStroke() {
    this.grade = undefined;
  }
  private plan(hit: PickingInfo) {
    const mode = this.mode,
      mesh = hit.pickedMesh,
      point = hit.pickedPoint;
    if (!mode || !mesh || !point) return;
    const id = mesh.name.split('_').slice(-2).join('_');
    this.modificationManager.setScene(mesh.getScene());
    return this.modificationManager.planShovel(
      id,
      { x: point.x, y: mode === 'Flatten' ? (this.grade ?? point.y) : point.y, z: point.z },
      mode
    );
  }
  private scoop(hit?: PickingInfo | null) {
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
    return { item, label: item.name + ' · soil quality ' + Math.round(sample.quality * 100) + '%' };
  }
  private get mode() {
    const store = useInventoryStore();
    const tool = store.loadout?.hand?.id;
    return tool === 'shovel' ? store.shovelMode : tool === 'pickaxe' ? 'Dig' : null;
  }
  private get cooldownTime() {
    return 1000;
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
    if (
      this.pending ||
      useExcavationToolStore().enabled ||
      hit?.pickedMesh?.metadata?.volumetricTerrain
    )
      return false;
    // Check if the hit is valid
    if (!hit || !hit.pickedMesh) return false;

    // Check if the hit object is a terrain chunk
    const meshName = hit.pickedMesh.name.toLowerCase();
    if (!meshName.includes('terrain') && !meshName.includes('ground')) {
      return false;
    }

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

    // Check if there's space for regolith
    return inventoryStore.hasSpaceForItem(this.scoop(hit).item);
  }

  /**
   * Get the interaction text to display
   */
  public getInteractionText(hit?: PickingInfo | null): [string, string?] {
    const mode = this.mode;
    if (mode && hit) {
      const inv = useInventoryStore();
      const plan = this.plan(hit);
      const cost = plan?.cost ?? 0;
      const scoop = this.scoop(hit);
      const issue = !plan
        ? 'Protected or unloaded'
        : !plan.changed
          ? 'Already level'
          : cost < 0 && !inv.hasSpaceForItem(scoop.item)
            ? 'Inventory full'
            : cost > 0 && !hasRequiredResources(inv.items, { Regolith: cost })
              ? 'Need ' + cost + ' regolith'
              : '';
      if (inv.loadout.hand?.id === 'shovel') showBrush(hit, mode, !!issue);
      const warning =
        !issue && plan?.lowered?.length
          ? rootWarning(shovelRootVolumes(useProductionStore().data.biology, plan.lowered).size)
          : '';
      return [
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
        'F',
      ];
    }
    const label = this.scoop(hit).label;
    return ['Collect ' + (label === 'regolith' ? 'Regolith' : label), 'F'];
  }

  /**
   * Handle the actual interaction when triggered
   */
  public async onInteract(hit: PickingInfo | null, key?: string): Promise<void> {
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

    this.pending = true;
    try {
      const mode = this.mode;
      const scoop = this.scoop(hit).item;
      if (mode) {
        const plan = this.plan(hit);
        if (!plan?.changed || toolReach(hit)) return;
        const { cost } = plan;
        if (cost > 0 && !hasRequiredResources(inventoryStore.items, { Regolith: cost })) return;
        if (cost < 0 && !inventoryStore.hasSpaceForItem(scoop)) return;
        if (key && mode === 'Flatten') this.grade ??= hitPoint.y;
        const tool = inventoryStore.loadout.hand?.id;
        if (
          !(await strike(hit, tool === 'pickaxe' ? 'Pick' : mode)) ||
          this.mode !== mode ||
          inventoryStore.loadout.hand?.id !== tool ||
          mesh.isDisposed()
        )
          return;
        const done = await inventoryStore.withExclusiveAccess(playerId, async (commit) => {
          if (
            this.mode !== mode ||
            inventoryStore.loadout.hand?.id !== tool ||
            mesh.isDisposed() ||
            toolReach(hit)
          )
            return false;
          if (!cost) return plan.apply();
          const finish = () =>
            this.mode === mode &&
            inventoryStore.loadout.hand?.id === tool &&
            !mesh.isDisposed() &&
            plan.apply();
          if (
            cost < 0 &&
            plan.lowered?.length &&
            shovelRootVolumes(useProductionStore().data.biology, plan.lowered).size
          )
            return saveRootStroke(playerId, scoop.serialize(), plan.lowered, finish);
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
          if (!next || !(await commit(next))) return false;
          if (finish()) return true;
          if (!(await commit(before))) throw Error('Could not reverse shovel payment');
          return false;
        });
        if (!done) return;
        if (cost < 0) useColonyStore().earn(1);
        kickSoil(hit);
      } else {
        if ((await inventoryStore.addItem(playerId, scoop)) !== 1) return;
        if (mesh.name.toLowerCase().includes('terrain')) this.modifyTerrainAtPoint(hit, -0.8, 2.5);
        useColonyStore().earn(1);
      }
      this.lastCollectionTime = Date.now();
    } catch (error) {
      console.warn('Regolith collection could not be saved; terrain left unchanged:', error);
    } finally {
      this.pending = false;
    }
  }

  /**
   * Modify the terrain at a specific point - this is the core terrain modification function
   * that gets called when the user interacts with the terrain
   */
  private modifyTerrainAtPoint(hitInfo: PickingInfo, delta: number, brushRadius: number) {
    // If we don't have a hit position, just skip
    if (!hitInfo || !hitInfo.pickedMesh || !hitInfo.pickedPoint) {
      return;
    }

    try {
      // Ensure modificationManager has the active scene (RegolithCollector is instantiated at import time)
      const activeScene = globalThis.scene || this.scene;
      if (activeScene) {
        this.scene = activeScene;
        this.modificationManager.setScene(activeScene);
      }

      const pickedMesh = hitInfo.pickedMesh;

      // Make sure we hit a terrain chunk
      if (!pickedMesh.metadata || !pickedMesh.metadata.isTerrainChunk) {
        return;
      }

      // Get mesh name which contains the chunk coordinates: terrain_chunk_X_Y
      const meshName = pickedMesh.name;

      // Extract chunk coordinates (the last two parts of the mesh name)
      const parts = meshName.split('_');
      const chunkX = parseInt(parts[parts.length - 2], 10);
      const chunkY = parseInt(parts[parts.length - 1], 10);

      // Engine-space coordinates of hit point
      const hitX = hitInfo.pickedPoint.x;
      const hitZ = hitInfo.pickedPoint.z;

      const chunkId = `${chunkX}_${chunkY}`;

      // Deform terrain and paint exposed regolith at the collection point
      return this.modificationManager.modifyTerrainAtPoint(
        chunkId,
        hitX,
        hitZ,
        brushRadius,
        delta,
        'dug'
      );
    } catch (error) {
      console.error('Error modifying terrain:', error);
    }
  }
}

export default new RegolithCollector();

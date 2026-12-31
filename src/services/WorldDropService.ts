import { afterCommit, type RoomOwner } from '@/services/shared/SharedActions';
import { detailSurface } from '@/models/scene/SurfaceMaterials';
import type { ReportResourceChange } from './ActionFeedback';
import {
  Color3,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PickingInfo,
  Ray,
  Scene,
  Vector3,
} from '@babylonjs/core';
import { createOreModel, type OreItemId } from '@/models/inventory/OreModels';
import { Regolith, IronOre, SilicaOre } from '@/models/inventory/items';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore, type WorldAction } from '@/stores/playerStore';
import crosshairService, { InteractionHandler } from '@/services/CrosshairService';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';
import { collectResource, collectionReach } from '@/models/common/character/ToolMotion';

interface GroundDropMetadata {
  isWorldDrop: true;
  itemType: 'regolith' | OreItemId;
  quantity: number;
  dropId: string;
}

export class WorldDropInteractionHandler implements InteractionHandler {
  readonly icon = 'cargo';
  public priority = 6;
  private pending = new WeakSet<GroundDropMetadata>();

  public canInteract(hit: PickingInfo | null): boolean {
    const meta = hit?.pickedMesh?.metadata as GroundDropMetadata | undefined;
    return meta?.isWorldDrop === true;
  }

  public getInteractionText(hit: PickingInfo | null): [string, string?, number?] {
    const meta = hit?.pickedMesh?.metadata as GroundDropMetadata | undefined;
    if (!meta?.isWorldDrop) return ['', 'F', this.priority];
    const name =
      meta.itemType === 'iron_ore'
        ? 'Iron Ore'
        : meta.itemType === 'silica_ore'
          ? 'Silica Ore'
          : 'Regolith';
    return [`Pick up ${name} (x${meta.quantity})`, 'F', this.priority];
  }

  public getActions(hit: PickingInfo | null): WorldAction[] {
    const [text] = this.getInteractionText(hit);
    const meta = hit?.pickedMesh?.metadata as GroundDropMetadata | undefined;
    const reason = !useInventoryStore().loadout.hand && hit ? collectionReach(hit) : '';
    const item = meta && useInventoryStore().createItemFromId(meta.itemType, 1);
    const full = !!item && !useInventoryStore().hasSpaceForItem(item);
    const blocked = full ? 'Inventory full' : reason;
    const pending = !!meta && this.pending.has(meta);
    return [
      {
        text: blocked ? blocked + ' · ' + text : text,
        key: 'F',
        icon: this.icon,
        resourceItemId: meta?.itemType,
        resourceIntent: 'pickup',
        displayText: blocked || (meta?.isWorldDrop ? 'Pick up' : text),
        resourceDelta: meta?.quantity,
        disabled: pending || !!reason || full,
        cooldown: pending ? { readyAt: 0, durationMs: 0, pending: true } : undefined,
      },
    ];
  }

  public async onInteract(
    hit: PickingInfo | null,
    _key?: string,
    report?: ReportResourceChange
  ): Promise<void> {
    const mesh = hit?.pickedMesh;
    const meta = mesh?.metadata as GroundDropMetadata | undefined;
    if (!mesh || !meta?.isWorldDrop || mesh.isDisposed() || this.pending.has(meta)) return;

    const inventoryStore = useInventoryStore();
    const playerStore = usePlayerStore();
    const playerId = playerStore.selfPlayerId || 'local_player';
    const item = inventoryStore.createItemFromId(meta.itemType, 1);
    if (item && !inventoryStore.hasSpaceForItem(item)) return;

    const root = mesh.getScene().getTransformNodeByName(meta.dropId) ?? mesh;
    let gained = 0;
    this.pending.add(meta);
    try {
      const emptyHands = !inventoryStore.loadout.hand;
      if (
        emptyHands &&
        (!hit ||
          !(await collectResource(hit, meta.itemType === 'regolith')) ||
          inventoryStore.loadout.hand)
      )
        return;
      while (meta.quantity > 0 && !root.isDisposed()) {
        if (emptyHands && inventoryStore.loadout.hand) break;
        const accepted = await inventoryStore.addItem(
          playerId,
          meta.itemType === 'iron_ore'
            ? new IronOre(1)
            : meta.itemType === 'silica_ore'
              ? new SilicaOre(1)
              : new Regolith(1)
        );
        if (accepted !== 1) break;
        // Account each durable grant immediately, including before any later failure.
        meta.quantity--;
        gained++;
      }
      if (meta.quantity <= 0) root.dispose();
    } catch (error) {
      console.warn('Resource pickup could not be saved; remaining pile preserved:', error);
    } finally {
      this.pending.delete(meta);
      if (gained) report?.([{ itemId: meta.itemType, delta: gained }]);
    }
  }
}

/**
 * Spawns pickable resource piles on the Mars terrain when excavation/flattening yields
 * more Regolith than fits in the player's inventory.
 */
export default class WorldDropService {
  private static handlerRegistered = false;
  private static sharedRegolithMat: WeakMap<Scene, PBRMaterial> = new WeakMap();

  private static ensureHandlerRegistered(): void {
    if (this.handlerRegistered) return;
    crosshairService.registerInteractionHandler(new WorldDropInteractionHandler());
    this.handlerRegistered = true;
  }

  private static getRegolithMaterial(scene: Scene): PBRMaterial {
    const existing = this.sharedRegolithMat.get(scene);
    if (existing) return existing;

    const mat = new PBRMaterial('world_drop_regolith_mat', scene);
    mat.albedoColor = new Color3(0.55, 0.27, 0.16);
    mat.roughness = 0.94;
    mat.metallic = 0.05;
    detailSurface(mat, 'stone');
    this.sharedRegolithMat.set(scene, mat);
    return mat;
  }

  /**
   * Attempts to add `quantity` Regolith to the player's inventory; any overflow that does
   * not fit is spawned as pickable Regolith mound(s) on the terrain near `aroundPosition`.
   */
  public static async grantOrDropRegolith(
    params: {
      scene: Scene | null;
      playerId: string;
      quantity: number;
      aroundPosition: Vector3;
      footprintRadius?: number;
    },
    room?: RoomOwner
  ): Promise<{ addedToInventory: number; droppedOnGround: number }> {
    const { scene, playerId, quantity, aroundPosition, footprintRadius = 2.5 } = params;
    if (quantity <= 0) {
      return { addedToInventory: 0, droppedOnGround: 0 };
    }

    const inventoryStore = useInventoryStore();
    let added = 0;
    let remaining = quantity;

    while (remaining > 0) {
      try {
        if ((await inventoryStore.addItem(playerId, new Regolith(1), room)) !== 1) break;
      } catch (error) {
        console.warn('Regolith grant could not be saved; preserving overflow:', error);
        break;
      }
      added++;
      remaining--;
    }

    if (remaining > 0 && scene) {
      afterCommit(room, () => {
        if (!scene.isDisposed)
          this.spawnRegolithDrop(scene, aroundPosition, remaining, footprintRadius + 1.2);
      });
    }

    return { addedToInventory: added, droppedOnGround: remaining };
  }

  /** Explicit overflow/drop adapter for raw ore; never used to invent vein stock. */
  public static spawnOreDrop(
    scene: Scene,
    center: Vector3,
    itemType: OreItemId,
    quantity: number,
    offsetRadius = 0
  ) {
    if (!Number.isFinite(quantity) || quantity < 1) return null;
    this.ensureHandlerRegistered();
    const angle = Math.random() * Math.PI * 2,
      x = center.x + Math.cos(angle) * offsetRadius,
      z = center.z + Math.sin(angle) * offsetRadius;
    const hit = scene.pickWithRay(
      new Ray(new Vector3(x, center.y + 2, z), Vector3.Down(), 32),
      (m) =>
        (m.metadata?.isTerrainChunk === true || m.metadata?.volumetricTerrain === true) &&
        m.isEnabled() &&
        m.isVisible
    );
    const dropId = `drop_${itemType}_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    const root = createOreModel(itemType, dropId, scene);
    root.name = dropId;
    root.position.set(x, hit?.pickedPoint?.y ?? center.y, z);
    root.scaling.setAll(0.45);
    const meta: GroundDropMetadata = {
      isWorldDrop: true,
      itemType,
      quantity: Math.floor(quantity),
      dropId,
    };
    root.metadata = meta;
    for (const mesh of root.getChildMeshes()) {
      mesh.metadata = meta;
      mesh.isPickable = true;
      registerObjectShadow(mesh);
    }
    return root;
  }

  public static spawnRegolithDrop(
    scene: Scene,
    center: Vector3,
    quantity: number,
    offsetRadius = 3.0
  ): Mesh | null {
    if (quantity <= 0) return null;
    this.ensureHandlerRegistered();

    const angle = Math.random() * Math.PI * 2;
    const dropX = center.x + Math.cos(angle) * offsetRadius;
    const dropZ = center.z + Math.sin(angle) * offsetRadius;

    // Ground the regolith mound onto the terrain chunk
    let dropY = center.y;
    const ray = new Ray(new Vector3(dropX, center.y + 30, dropZ), Vector3.Down(), 80);
    const hit = scene.pickWithRay(ray, (m) => m.metadata?.isTerrainChunk === true);
    if (hit?.hit && hit.pickedPoint) {
      dropY = hit.pickedPoint.y;
    }

    const dropId = `drop_regolith_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    const scale = Math.min(1.6, 0.45 + quantity * 0.08);
    const mound = MeshBuilder.CreateSphere(
      dropId,
      { diameterX: scale * 1.4, diameterY: scale * 0.65, diameterZ: scale * 1.3, segments: 8 },
      scene
    );
    mound.position = new Vector3(dropX, dropY + scale * 0.2, dropZ);
    mound.material = this.getRegolithMaterial(scene);
    mound.isPickable = true;
    mound.checkCollisions = false;
    mound.receiveShadows = true;
    registerObjectShadow(mound);
    mound.metadata = {
      isWorldDrop: true,
      itemType: 'regolith',
      quantity,
      dropId,
    } as GroundDropMetadata;

    return mound;
  }
}

import {
  Color3,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  Vector3,
  type PickingInfo,
} from '@babylonjs/core';
import { createStarship, type StarshipModel } from '@/models/starship/StarshipModel';
import type { PioneerWreck, PioneerWrecks } from '@/models/starship/WreckInventory';
import {
  createWreckDebris,
  createWreckParticles,
  WRECK_EFFECT_DISTANCE,
} from '@/models/starship/PioneerWreckEffects';
import {
  PIONEER_WRECKS_CHANGED,
  PIONEER_WRECKS_LOADED,
  PIONEER_WRECK_LOAD_ERROR,
} from '@/models/starship/WreckEvents';
import WorldManager from '@/models/terrain/WorldManager';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useNotificationStore } from '@/stores/notificationStore';
import { usePlayerStore, type WorldAction } from '@/stores/playerStore';
import { useStarshipStore } from '@/stores/starshipStore';
import { gameSaves, saveClientGeneration, SAVE_CLIENT_CHANGING } from '@/services/GameSaves';
import crosshair, { type InteractionHandler } from '@/services/CrosshairService';

interface WreckVisual {
  ship?: StarshipModel;
  box?: Mesh;
  debris?: ReturnType<typeof createWreckDebris>;
}
export interface PioneerWreckView {
  current(): boolean;
  /** All saved wrecks, including salvaged hulls outside the render budget.
   * Null means this session has no confirmed index yet. */
  landingAnchors(): PioneerWreck['anchor'][] | null;
  refresh(notify?: boolean): Promise<void>;
  dispose(): void;
}
export const MAX_WRECK_MODELS = 3;
export const MAX_WRECK_CRATES = 8;
const views = new WeakMap<Scene, PioneerWreckView>();

/** Render only the current player's durable wrecks. Collection goes through
 * the inventory transaction; no save writes occur during rendering. */
export function startPioneerWreckView(scene: Scene): PioneerWreckView {
  const previous = views.get(scene);
  if (previous?.current()) return previous;
  previous?.dispose();
  let playerId = usePlayerStore().selfPlayerId;
  let inventory = useInventoryStore(),
    client = gameSaves();
  let generation = saveClientGeneration();
  const material = new PBRMaterial('pioneer-wreck-cargo', scene);
  material.albedoColor = Color3.FromHexString('#b87938');
  material.metallic = 0.5;
  material.roughness = 0.8;
  const visuals = new Map<string, WreckVisual>();
  let particleWreck = '';
  let particles: ReturnType<typeof createWreckParticles> | undefined;
  const clearParticles = () => {
    particles?.dispose();
    particles = undefined;
    particleWreck = '';
  };
  let records: PioneerWrecks = { version: 1, wrecks: [] };
  let pending = '',
    disposed = false,
    nextUpdate = 0,
    refreshVersion = 0,
    confirmedView = false,
    actionVersion = 0,
    rankVersion = 0,
    rankedVersion = -1;
  let originKey = '',
    lastX = Infinity,
    lastZ = Infinity;
  let nearestModels: PioneerWreck[] = [],
    nearestCrates: PioneerWreck[] = [];
  const current = () => {
    try {
      return (
        !disposed &&
        !scene.isDisposed &&
        usePlayerStore().selfPlayerId === playerId &&
        gameSaves() === client &&
        saveClientGeneration() === generation
      );
    } catch {
      return false;
    }
  };
  const get = (hit: PickingInfo | null) => {
    const mesh = hit?.pickedMesh,
      id = mesh?.metadata?.pioneerWreckId;
    if (!mesh || mesh.isDisposed() || !mesh.isEnabled() || typeof id !== 'string') return;
    return records.wrecks.find((wreck) => wreck.id === id);
  };
  const handler: InteractionHandler = {
    priority: 10,
    icon: 'collect',
    canInteract: (hit) => !!get(hit)?.items.length && current(),
    getActions(hit): WorldAction[] {
      const wreck = get(hit);
      if (!wreck?.items.length) return [];
      const busy = pending === wreck.id;
      const count = wreck.items.reduce((sum, item) => sum + item.quantity, 0);
      return [
        {
          key: 'F',
          icon: 'collect',
          repeat: false,
          targetId: 'pioneer-wreck:' + wreck.id,
          text: busy ? 'Recovering belongings…' : 'Recover belongings',
          detail: `${count} items at wreck`,
          disabled: busy,
          cooldown: busy ? { readyAt: 0, durationMs: 0, pending: true } : undefined,
        },
      ];
    },
    async onInteract(hit, key) {
      const wreck = get(hit);
      if (
        !wreck?.items.length ||
        !playerId ||
        !current() ||
        pending ||
        (key && key.toUpperCase() !== 'F')
      )
        return;
      const owner = playerId,
        actionClient = client,
        actionGeneration = generation;
      const action = ++actionVersion;
      pending = wreck.id;
      try {
        const result = await inventory.recoverWreck(owner, wreck.id);
        if (
          !current() ||
          playerId !== owner ||
          client !== actionClient ||
          generation !== actionGeneration
        )
          return;
        if (result.wrecks) {
          refreshVersion++;
          records = result.wrecks;
          confirmedView = true;
          rankVersion++;
          nextUpdate = 0;
          window.dispatchEvent(new Event(PIONEER_WRECKS_CHANGED));
        }
        const remaining = result.wrecks?.wrecks.find((entry) => entry.id === wreck.id)?.items
          .length;
        useNotificationStore().notify(
          'info',
          result.success && result.recovered > 0
            ? remaining === 0
              ? 'Belongings recovered'
              : 'Some belongings recovered'
            : 'Recovery incomplete',
          result.message
        );
      } catch {
        if (
          current() &&
          playerId === owner &&
          client === actionClient &&
          generation === actionGeneration
        )
          useNotificationStore().notify(
            'info',
            'Recovery incomplete',
            'Belongings could not be saved. Try again.'
          );
      } finally {
        if (action === actionVersion) pending = '';
      }
    },
  };
  crosshair.registerInteractionHandler(handler);
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (!current()) rebind();
    if (!current()) {
      clearParticles();
      for (const visual of visuals.values()) {
        visual.ship?.root.setEnabled(false);
        visual.box?.setEnabled(false);
      }
      return;
    }
    const now = performance.now();
    if (now < nextUpdate) return;
    nextUpdate = now + 250;
    const origin = WorldManager.getSpatialOrigin();
    const key = `${origin.chart}:${origin.x}:${origin.z}`;
    const foot = playerId ? scene.getMeshByName('playerFoot_' + playerId) : undefined;
    const x = foot?.position.x ?? 0,
      z = foot?.position.z ?? 0;
    if (
      rankedVersion !== rankVersion ||
      originKey !== key ||
      Math.hypot(x - lastX, z - lastZ) >= 8
    ) {
      type Ranked = { wreck: PioneerWreck; distance: number };
      const models: Ranked[] = [],
        crates: Ranked[] = [];
      const add = (list: Ranked[], entry: Ranked, limit: number) => {
        let i = 0;
        while (
          i < list.length &&
          (list[i].distance < entry.distance ||
            (list[i].distance === entry.distance && list[i].wreck.id < entry.wreck.id))
        )
          i++;
        if (i < limit) list.splice(i, 0, entry);
        if (list.length > limit) list.pop();
      };
      for (const wreck of records.wrecks) {
        const point = WorldManager.toEngine(
          new Vector3(wreck.anchor.x, wreck.anchor.y, wreck.anchor.z)
        );
        const distance = Math.hypot(point.x - x, point.z - z);
        if (distance > 350) continue;
        const entry = { wreck, distance };
        add(models, entry, MAX_WRECK_MODELS);
        if (wreck.items.length) add(crates, entry, MAX_WRECK_CRATES);
      }
      nearestModels = models.map((entry) => entry.wreck);
      nearestCrates = crates.map((entry) => entry.wreck);
      rankedVersion = rankVersion;
      originKey = key;
      lastX = x;
      lastZ = z;
    }
    const modelIds = new Set(nearestModels.map((wreck) => wreck.id));
    const crateIds = new Set(nearestCrates.map((wreck) => wreck.id));
    const wanted = new Map([...nearestModels, ...nearestCrates].map((wreck) => [wreck.id, wreck]));
    const visible = new Set<string>();
    let effectVisible = false;
    for (const wreck of wanted.values()) {
      const p = WorldManager.toEngine(new Vector3(wreck.anchor.x, wreck.anchor.y, wreck.anchor.z));
      const ground = window.terrainManager?.sampleHeightAtEngine(p.x, p.z);
      if (!ground) continue;
      visible.add(wreck.id);
      let visual = visuals.get(wreck.id);
      if (!visual) {
        visual = {};
        visuals.set(wreck.id, visual);
      }
      if (modelIds.has(wreck.id) && !visual.ship) {
        const ship = createStarship(scene);
        ship.root.name = 'pioneer-wreck-' + wreck.id;
        ship.root.rotation.z = -Math.PI / 2;
        // Each Pioneer model owns its finishes. Darken each material once so
        // the wreck reads as a damaged vehicle without changing the live ship.
        const finishes = new Set(ship.root.getChildMeshes().map((mesh) => mesh.material));
        for (const mesh of ship.root.getChildMeshes()) {
          mesh.metadata = {
            ...mesh.metadata,
            personalStarship: false,
            pioneerWreckId: wreck.id,
            // Use the same shoulder-camera occlusion treatment as the live
            // shuttle without adding physical collision or losing targeting.
            pioneerCameraObstacle: !!(mesh.isVisible && mesh.material && mesh.material.alpha >= 1),
          };
        }
        for (const finish of finishes)
          if (finish instanceof PBRMaterial) {
            finish.albedoColor = finish.albedoColor.scale(0.16);
            finish.emissiveColor = Color3.Black();
          }
        ship.setLanding(0);
        ship.setHatch(0);
        ship.setThrust(0);
        visual.debris = createWreckDebris(scene, ship.root);
        visual.ship = ship;
      } else if (!modelIds.has(wreck.id) && visual.ship) {
        visual.debris?.dispose();
        visual.debris = undefined;
        visual.ship.dispose();
        visual.ship = undefined;
      }
      if (crateIds.has(wreck.id) && !visual.box) {
        const box = MeshBuilder.CreateBox(
          'pioneer-wreck-belongings',
          { width: 1.1, height: 0.7, depth: 0.8 },
          scene
        );
        box.material = material;
        box.metadata = { pioneerWreckId: wreck.id };
        visual.box = box;
      } else if (!crateIds.has(wreck.id) && visual.box) {
        visual.box.dispose();
        visual.box = undefined;
      }
      if (visual.ship) {
        visual.ship.root.position.set(p.x - 4, ground.y + 1, p.z);
        visual.ship.root.setEnabled(true);
        if (
          nearestModels[0]?.id === wreck.id &&
          Math.hypot(p.x - x, p.z - z) <= WRECK_EFFECT_DISTANCE
        ) {
          if (particleWreck !== wreck.id) {
            clearParticles();
            particles = createWreckParticles(scene);
            particleWreck = wreck.id;
          }
          particles?.update(new Vector3(p.x + 0.8, ground.y + 1.5, p.z), now);
          effectVisible = true;
        }
      }
      if (visual.box) {
        // Separate overlapping wreck inventories into reachable nearby crates.
        const index = nearestCrates.findIndex((entry) => entry.id === wreck.id);
        const same = nearestCrates
          .slice(0, index)
          .filter(
            (entry) =>
              Math.hypot(entry.anchor.x - wreck.anchor.x, entry.anchor.z - wreck.anchor.z) < 0.2
          ).length;
        const angle = same * 2.399963,
          radius = same ? 1.2 + Math.sqrt(same) : 0;
        const bx = p.x + Math.cos(angle) * radius,
          bz = p.z + 1.5 + Math.sin(angle) * radius;
        const boxGround = window.terrainManager?.sampleHeightAtEngine(bx, bz);
        visual.box.position.set(bx, (boxGround?.y ?? ground.y) + 0.35, bz);
        visual.box.setEnabled(true);
      }
    }
    if (!effectVisible) clearParticles();
    for (const [id, visual] of visuals)
      if (!visible.has(id)) {
        visual.debris?.dispose();
        visual.ship?.dispose();
        visual.box?.dispose();
        visuals.delete(id);
      }
  });
  const view: PioneerWreckView = {
    current,
    landingAnchors() {
      if (!current() || !confirmedView) return null;
      return records.wrecks.map(({ anchor }) => ({ ...anchor }));
    },
    async refresh(notify = true) {
      if (!playerId || !current()) return;
      const version = ++refreshVersion;
      confirmedView = false;
      const loaded = await inventory.loadWrecks(playerId);
      if (current() && version === refreshVersion) {
        records = loaded;
        confirmedView = true;
        clearWreckError();
        rankVersion++;
        nextUpdate = 0;
        if (notify) window.dispatchEvent(new Event(PIONEER_WRECKS_CHANGED));
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      refreshVersion++;
      if (observer) scene.onBeforeRenderObservable.remove(observer);
      crosshair.unregisterInteractionHandler(handler);
      clearParticles();
      for (const visual of visuals.values()) {
        visual.debris?.dispose();
        visual.ship?.dispose();
        visual.box?.dispose();
      }
      visuals.clear();
      material.dispose();
      window.removeEventListener(PIONEER_WRECKS_LOADED, loadedFromAtlas);
      window.removeEventListener(SAVE_CLIENT_CHANGING, invalidate);
      views.delete(scene);
    },
  };
  const loadedFromAtlas = (event: Event) => {
    const detail = (
      event as CustomEvent<{
        owner: string;
        client: typeof client;
        generation: number;
        records: PioneerWrecks;
      }>
    ).detail;
    if (
      !current() ||
      confirmedView ||
      !playerId ||
      !detail ||
      detail.owner !== playerId ||
      detail.client !== client ||
      detail.generation !== generation ||
      !Array.isArray(detail.records?.wrecks) ||
      detail.records.wrecks.some((wreck) => wreck.owner !== playerId)
    )
      return;
    refreshVersion++;
    records = detail.records;
    confirmedView = true;
    clearWreckError();
    rankVersion++;
    nextUpdate = 0;
  };
  const invalidate = () => {
    refreshVersion++;
    actionVersion++;
    pending = '';
    confirmedView = false;
    records = { version: 1, wrecks: [] };
    rankVersion++;
    clearParticles();
    for (const visual of visuals.values()) {
      visual.ship?.root.setEnabled(false);
      visual.box?.setEnabled(false);
    }
    queueMicrotask(rebind);
  };
  function clearWreckError() {
    const ship = useStarshipStore();
    if (ship.error === PIONEER_WRECK_LOAD_ERROR) ship.error = '';
  }
  function rebind() {
    if (disposed || scene.isDisposed) return;
    try {
      const nextPlayer = usePlayerStore().selfPlayerId;
      const nextClient = gameSaves(),
        nextGeneration = saveClientGeneration();
      if (nextPlayer === playerId && nextClient === client && nextGeneration === generation) return;
      refreshVersion++;
      actionVersion++;
      pending = '';
      playerId = nextPlayer;
      client = nextClient;
      generation = nextGeneration;
      inventory = useInventoryStore();
      records = { version: 1, wrecks: [] };
      confirmedView = false;
      rankVersion++;
      nextUpdate = 0;
      if (playerId)
        void view.refresh().catch(() => {
          if (current() && !confirmedView)
            useNotificationStore().notify(
              'info',
              'Wreck locations unavailable',
              'Open the atlas and retry.'
            );
        });
    } catch {
      // The next frame retries when the new save client is available.
    }
  }
  window.addEventListener(PIONEER_WRECKS_LOADED, loadedFromAtlas);
  window.addEventListener(SAVE_CLIENT_CHANGING, invalidate);
  views.set(scene, view);
  scene.onDisposeObservable.addOnce(() => view.dispose());
  return view;
}

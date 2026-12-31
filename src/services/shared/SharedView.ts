import {
  Color3,
  MeshBuilder,
  StandardMaterial,
  TransformNode,
  Vector3,
  type Scene,
} from '@babylonjs/core';
import type { PiniaPluginContext } from 'pinia';
import { bindSharedView, sharedStatus, withSharedMutation, type SharedPatch } from './SharedClient';
import { sharedActive } from './WorldScope';
import { replicaDatabase } from './WorldDatabase';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useTerrainStore, type TerrainChunkData } from '@/stores/terrainStore';
import { usePlayerStore } from '@/stores/playerStore';
import { restoreProduction } from '@/models/machines/Production';
import WorldManager from '@/models/terrain/WorldManager';
import BuildingSpawnService from '@/services/BuildingSpawnService';
import TerrainModificationManager from '@/models/terrain/TerrainModificationManager';

const explicit: Record<string, Set<string>> = {
  inventory: new Set(['equipItem', 'splitStack', 'addSplitStack', 'useItem']),
  building: new Set([
    'confirmPlacement',
    'confirmWorksite',
    'relocate',
    'removeBuilding',
    'craftRecipe',
    'upgradeStructure',
    'setFurniturePricing',
    'refurnish',
    'remodel',
    'applyHistory',
    'completePipeSplice',
    'finishPipeSplice',
    'saveFinishedSite',
    'saveIrrigation',
    'spreadDomes',
  ]),
  terrain: new Set([
    'mineResourceNode',
    'updateResourceNode',
    'ensureAluminium',
    'updateVertexData',
    'pinTerrainBase',
    'updateVerticesBatch',
    'updateSplatBatch',
    'clearChunkData',
  ]),
  colony: new Set(['ventCoolant', 'earn', 'upgrade', 'setRoute', 'deliver', 'unload', 'dig']),
  machine: new Set(['feedMoss', 'toggleMachineEnabled', 'executeAction', 'runMachineAction']),
};
/** Persistent commands are gated; drafts, camera, selection and getters stay synchronous. */
export function sharedActionPlugin({ store }: PiniaPluginContext) {
  if (!sharedActive()) return;
  const allCommands = ['production', 'sitePlan', 'utility', 'recovery', 'material'].includes(
    store.$id
  );
  for (const name of Object.keys(store)) {
    const original = (store as any)[name];
    if (typeof original !== 'function' || name.startsWith('$')) continue;
    const persistent =
      explicit[store.$id]?.has(name) ||
      (allCommands &&
        /^(configure|set|transfer|toggle|commit|cancel|pause|resume|remove|move|buy|sell|claim|pay|stage|dismantle|collect|dispatch|recycle|refill|repair|request|start|stop|load)/.test(
          name
        ));
    if (!persistent) continue;
    (store as any)[name] = (...args: unknown[]) => {
      return withSharedMutation(async () => original.apply(store, args));
    };
  }
}
export function startSharedView(scene: Scene) {
  if (!sharedActive()) return;
  const buildings = useBuildingStore(),
    inventory = useInventoryStore(),
    production = useProductionStore(),
    colony = useColonyStore(),
    terrain = useTerrainStore(),
    players = usePlayerStore();
  const visuals = new Map<string, { root: TransformNode; target: Vector3 }>();
  async function hydrate(patches: SharedPatch[], reset: boolean) {
    const db = await replicaDatabase('game-inventory');
    const items = await db.get('player-inventories', players.selfPlayerId!);
    inventory.setItems(Array.isArray(items) ? items : []);
    if (reset || patches.some((p) => p.store === 'polar-deposits')) {
      const spent: Record<string, number> = {};
      for (const record of await db.getAll('polar-deposits')) spent[record.key] = record.spent;
      inventory.polarSpent = spent;
      inventory.polarReady = true;
      inventory.lastPolarChange = null;
      inventory.polarRevision++;
    }
    production.data = restoreProduction(
      await db.get('player-inventories', 'terraform-production-v1')
    );
    colony.reloadSharedSnapshot();
    const saved = (await (
      await replicaDatabase('game-buildings')
    ).getAll('placed-structures')) as PlacedBuildingData[];
    const old = new Map(buildings.placedBuildings.map((s) => [s.id, s]));
    for (const site of saved) {
      if (site.globalPosition) {
        const p = WorldManager.toEngine(
          new Vector3(site.globalPosition.x, site.globalPosition.y, site.globalPosition.z)
        );
        site.position = { x: p.x, y: p.y, z: p.z };
      }
      const prior = old.get(site.id);
      if (
        prior &&
        (JSON.stringify(prior.floorPlan) !== JSON.stringify(site.floorPlan) ||
          JSON.stringify(prior.foundationFootprint) !== JSON.stringify(site.foundationFootprint))
      )
        BuildingSpawnService.despawnSingleBuilding(scene, site.id);
    }
    buildings.placedBuildings = saved;
    for (const prior of old.values())
      if (!saved.some((s) => s.id === prior.id))
        BuildingSpawnService.despawnSingleBuilding(scene, prior.id);
    await BuildingSpawnService.spawnPlacedBuildings(scene, buildings);
    const keys = new Set(patches.filter((p) => p.db === 'game-terrain').map((p) => String(p.key)));
    const terrainDb = await replicaDatabase('game-terrain');
    if (reset) terrain.chunks = {};
    for (const key of keys) {
      const data = (await terrainDb.get('terrain-chunks', key)) as TerrainChunkData | undefined;
      if (data) terrain.chunks[key] = data;
      else delete terrain.chunks[key];
    }
    for (const chunk of window.terrainManager?.loadedChunks.values() ?? []) {
      const key = chunk.getPersistenceKey();
      if (!reset && !keys.has(key)) continue;
      const data = (await terrainDb.get('terrain-chunks', key)) as TerrainChunkData | undefined;
      if (data) terrain.chunks[key] = data;
      else delete terrain.chunks[key];
      chunk.refreshSharedTerrain(data);
      for (const mesh of scene.meshes) {
        if (mesh.metadata?.chunkId !== key || !mesh.metadata?.nodeId) continue;
        const node = data?.resourceNodes.find((n) => n.nodeId === mesh.metadata.nodeId);
        if (node?.mined) mesh.dispose();
      }
    }
    if (keys.size || reset)
      window.terrainManager?.syncChunkNormals([...window.terrainManager.loadedChunks.values()]);
  }
  bindSharedView({
    hydrate,
    async flush() {
      TerrainModificationManager.getInstance().flush();
      for (const chunk of window.terrainManager?.loadedChunks.values() ?? [])
        (chunk as any).flushPendingSplatOverrides();
      await Promise.resolve();
    },
    pose() {
      const foot = scene.getMeshByName('playerFoot_' + players.selfPlayerId);
      if (!foot) return null;
      const p = WorldManager.toGlobal(foot.position);
      return { x: p.x, y: p.y, z: p.z, yaw: foot.rotation.y };
    },
  });
  let elapsed = 0;
  const observer = scene.onBeforeRenderObservable.add(() => {
    elapsed += Math.min(100, scene.getEngine().getDeltaTime());
    if (elapsed >= 200) {
      elapsed = 0;
      const live = new Set(sharedStatus.peers.map((p) => p.id));
      for (const [id, visual] of visuals)
        if (!live.has(id)) {
          visual.root.dispose();
          visuals.delete(id);
        }
      for (const peer of sharedStatus.peers) {
        if (!peer.pose) continue;
        let visual = visuals.get(peer.id);
        if (!visual) {
          const root = new TransformNode('shared-player-' + peer.id, scene);
          const material = new StandardMaterial('shared-suit-' + peer.id, scene);
          material.diffuseColor = new Color3(0.22, 0.7, 0.78);
          const body = MeshBuilder.CreateCapsule(
            'shared-body-' + peer.id,
            { height: 1.45, radius: 0.28, tessellation: 8 },
            scene
          );
          body.position.y = 0.1;
          body.parent = root;
          body.material = material;
          const head = MeshBuilder.CreateSphere(
            'shared-head-' + peer.id,
            { diameter: 0.48, segments: 8 },
            scene
          );
          head.position.y = 1;
          head.parent = root;
          head.material = material;
          for (const mesh of [body, head]) {
            mesh.isPickable = false;
            mesh.checkCollisions = false;
          }
          root.metadata = { sharedPlayerId: peer.id, name: peer.name };
          root.onDisposeObservable.addOnce(() => material.dispose());
          visual = { root, target: Vector3.Zero() };
          visuals.set(peer.id, visual);
          root.position.copyFrom(
            WorldManager.toEngine(new Vector3(peer.pose.x, peer.pose.y, peer.pose.z))
          );
        }
        visual.target.copyFrom(
          WorldManager.toEngine(new Vector3(peer.pose.x, peer.pose.y - 0.2, peer.pose.z))
        );
        visual.root.rotation.y = peer.pose.yaw;
      }
    }
    const t = Math.min(1, scene.getEngine().getDeltaTime() / 120);
    for (const { root, target } of visuals.values())
      Vector3.LerpToRef(root.position, target, t, root.position);
  });
  scene.onDisposeObservable.addOnce(() => {
    scene.onBeforeRenderObservable.remove(observer);
    for (const { root } of visuals.values()) root.dispose();
  });
}

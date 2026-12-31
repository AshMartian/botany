import {
  Color3,
  MeshBuilder,
  StandardMaterial,
  TransformNode,
  Vector3,
  type Scene,
} from '@babylonjs/core';
import { invalidateRemoteTerrain } from '../RemoteTerrain';
import { bindSharedView, sharedStatus } from './SharedClient';
import { sharedActive } from './WorldScope';
import { gameSaves, inventorySchema, buildingSchema, terrainSchema } from '../GameSaves';
import type { RoomHydrate } from '../saves';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { usePlaytestStore } from '@/stores/playtestStore';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useTerrainStore, type TerrainChunkData } from '@/stores/terrainStore';
import { usePlayerStore } from '@/stores/playerStore';
import { newProduction, type ProductionState } from '@/models/machines/Production';
import WorldManager from '@/models/terrain/WorldManager';
import BuildingSpawnService from '@/services/BuildingSpawnService';

export async function startSharedView(scene: Scene) {
  if (!sharedActive()) return;
  const buildings = useBuildingStore(),
    inventory = useInventoryStore(),
    production = useProductionStore(),
    colony = useColonyStore(),
    terrain = useTerrainStore(),
    players = usePlayerStore();
  const visuals = new Map<string, { root: TransformNode; target: Vector3 }>();
  const client = gameSaves(),
    player = players.selfPlayerId;
  if (!player) throw Error('Missing colony player.');
  const current = () =>
    !scene.isDisposed && client === gameSaves() && player === players.selfPlayerId;
  const hydrate: RoomHydrate = async ({ reset, stores, terrainKeys }, room) => {
    if (!current()) return;
    const changed = (store: string) => reset || stores.includes(store);
    if (changed('player-inventories') || changed('polar-deposits')) {
      await inventory.hydrateShared(
        player,
        room,
        changed('player-inventories'),
        changed('polar-deposits'),
        current
      );
      if (!current()) return;
      if (changed('player-inventories')) {
        const data = await client
          .database(inventorySchema, room)
          .get<ProductionState>('player-inventories', 'terraform-production-v1', 'production');
        if (!current()) return;
        production.data = data ?? newProduction();
      }
    }
    if (changed('game-json')) {
      colony.reloadSharedSnapshot();
      useGuidanceStore().reloadSharedSnapshot();
      usePlaytestStore().reloadSharedSnapshot();
    }
    if (changed('placed-structures')) {
      const saved = await client
        .database(buildingSchema, room)
        .getAll<PlacedBuildingData>('placed-structures', 'buildings');
      if (!current()) return;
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
      await BuildingSpawnService.spawnPlacedBuildings(scene, buildings, true);
    }
    if (!current() || !changed('terrain-chunks')) return;
    const keys = new Set(terrainKeys);
    const db = client.database(terrainSchema, room);
    invalidateRemoteTerrain(reset ? undefined : keys);
    if (reset) terrain.chunks = {};
    else for (const key of keys) delete terrain.chunks[key];
    for (const chunk of window.terrainManager?.loadedChunks.values() ?? []) {
      const key = chunk.getPersistenceKey();
      if (!reset && !keys.has(key)) continue;
      const data = await db.get<TerrainChunkData>('terrain-chunks', key);
      if (!current()) return;
      if (data) terrain.chunks[key] = data;
      chunk.refreshSharedTerrain(data);
      for (const mesh of scene.meshes) {
        if (mesh.metadata?.chunkId !== key || !mesh.metadata?.nodeId) continue;
        const node = data?.resourceNodes.find((n) => n.nodeId === mesh.metadata.nodeId);
        if (node?.mined) mesh.dispose();
      }
    }
    if (keys.size || reset)
      window.terrainManager?.syncChunkNormals([...window.terrainManager.loadedChunks.values()]);
  };
  const unbind = bindSharedView({
    hydrate,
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
    unbind();
    scene.onBeforeRenderObservable.remove(observer);
    for (const { root } of visuals.values()) root.dispose();
  });
  // Changes can arrive while the engine is loading, before a view exists.
  // Rebuild even if the latest network delta was already applied at startup.
  await client.refreshRoom(true);
}

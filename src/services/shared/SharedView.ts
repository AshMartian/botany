import { sharedPlayerPose } from './SharedPlayerPose';
import { useStarshipStore } from '@/stores/starshipStore';
import { frameHeadingDelta } from '@/models/terrain/PlanetTopology';
import { remoteAvatar } from './RemoteAvatar';
import { savePersonalAppearance, socialState } from './SocialClient';
import { fittedFrame } from '@/models/common/character/Workshop';
import { watch } from 'vue';
import {
  Color3,
  MeshBuilder,
  StandardMaterial,
  TransformNode,
  Vector3,
  Vector4,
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
import { usePlayerCameraStore } from '@/stores/playerCameraStore';
import { newProduction, type ProductionState } from '@/models/machines/Production';
import WorldManager from '@/models/terrain/WorldManager';
import BuildingSpawnService, { removedSites } from '@/services/BuildingSpawnService';
import { sharedNameLayout, type ScreenRect } from './SharedNameLayout';

export async function startSharedView(scene: Scene) {
  if (!sharedActive()) return;
  const buildings = useBuildingStore(),
    inventory = useInventoryStore(),
    production = useProductionStore(),
    colony = useColonyStore(),
    terrain = useTerrainStore(),
    players = usePlayerStore(),
    playerCamera = usePlayerCameraStore();
  const visuals = new Map<
    string,
    {
      root: TransformNode;
      target: Vector3;
      label: HTMLElement;
      leader: HTMLElement;
      avatar?: Awaited<ReturnType<typeof remoteAvatar>>;
    }
  >();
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
      const removed = removedSites(buildings.placedBuildings, saved, (site, prior) => {
        if (site.globalPosition) {
          const p = WorldManager.toEngine(
            new Vector3(site.globalPosition.x, site.globalPosition.y, site.globalPosition.z)
          );
          site.position = { x: p.x, y: p.y, z: p.z };
        }
        if (
          prior &&
          (JSON.stringify(prior.floorPlan) !== JSON.stringify(site.floorPlan) ||
            JSON.stringify(prior.foundationFootprint) !== JSON.stringify(site.foundationFootprint))
        )
          BuildingSpawnService.despawnSingleBuilding(scene, site.id);
      });
      buildings.placedBuildings = saved;
      for (const id of removed) BuildingSpawnService.despawnSingleBuilding(scene, id);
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
      return sharedPlayerPose(
        { x: p.x, y: p.y, z: p.z, yaw: foot.rotation.y, chart: WorldManager.terrainChart },
        useStarshipStore()
      );
    },
  });
  // Like FieldSurvey markers, project in CSS pixels after the camera has rendered.
  // Measure only on resize/rename, never force layout in the render loop.
  const canvas = scene.getEngine().getRenderingCanvas();
  const hud = canvas?.parentElement?.querySelector('.game-hud');
  const dimensions = new WeakMap<Element, ResizeObserverSize>();
  const resize =
    canvas && typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver((entries) => {
          for (const entry of entries) dimensions.set(entry.target, entry.borderBoxSize[0]);
        })
      : null;
  if (canvas) resize?.observe(canvas);
  const selfBody = scene.getMeshByName('playerFoot_' + player);
  // Appearance is small room-wide metadata; the rig is shared with the local
  // player, so approaching a distant crew member never starts a model download.
  let appearanceTimer: ReturnType<typeof setTimeout> | undefined;
  const stopAppearance = canvas
    ? watch(
        () => ({
          ready: socialState.profileReady,
          frame: fittedFrame(
            { ...(socialState.appearance ?? colony.data), core: colony.data.core },
            colony.equipment
          ),
        }),
        ({ frame, ready }) => {
          clearTimeout(appearanceTimer);
          // Only bootstrap a missing profile. Confirmed cosmetic edits have
          // one serialized writer in the workshop; a stale whole-frame upload
          // here could overwrite a newer edit during a slow connection.
          if (!ready || socialState.appearance) return;
          appearanceTimer = setTimeout(() => {
            void savePersonalAppearance({}, frame).catch(() => undefined);
          }, 500);
        },
        { immediate: true, deep: true }
      )
    : () => undefined;

  const clip = Vector4.Zero();
  const names = scene.onAfterRenderObservable.add(() => {
    if (!canvas || !resize || !visuals.size) return;
    const size = dimensions.get(canvas);
    const camera = scene.activeCamera;
    if (!size || !camera) return;
    const { inlineSize: width, blockSize: height } = size;
    const view = camera.viewport;
    const matrix = scene.getTransformMatrix();
    function project(p: Vector3, lift: number, inFrame = true) {
      Vector4.TransformCoordinatesFromFloatsToRef(p.x, p.y + lift, p.z, matrix, clip);
      if (
        clip.w <= 0 ||
        (inFrame && Math.abs(clip.x) > clip.w) ||
        (inFrame && Math.abs(clip.y) > clip.w) ||
        clip.z < (scene.getEngine().isNDCHalfZRange ? 0 : -clip.w) ||
        clip.z > clip.w
      )
        return false;
      clip.x = width * (view.x + (view.width * (1 + clip.x / clip.w)) / 2);
      clip.y = height * (view.y + (view.height * (1 - clip.y / clip.w)) / 2);
      return true;
    }
    const obstacles: ScreenRect[] = [
      {
        left: width / 2 - 24,
        right: width / 2 + 24,
        top: height / 2 - 24,
        bottom: height / 2 + 24,
      },
    ];
    // In first person the camera is inside this invisible collision capsule;
    // projecting its bounds would make the whole viewport a label obstacle.
    if (
      selfBody &&
      playerCamera.mode === 'third-person' &&
      ['playerCamera', 'player'].includes(camera.name)
    ) {
      selfBody.computeWorldMatrix();
      const points = selfBody
        .getBoundingInfo()
        .boundingBox.vectorsWorld.flatMap((point) =>
          project(point, 0, false) ? [{ x: clip.x, y: clip.y }] : []
        );
      if (points.length)
        obstacles.push({
          left: Math.max(0, Math.min(...points.map((p) => p.x))),
          right: Math.min(width, Math.max(...points.map((p) => p.x))),
          top: Math.max(0, Math.min(...points.map((p) => p.y))),
          bottom: Math.min(height, Math.max(...points.map((p) => p.y))),
        });
    }
    for (const { root, label, leader } of visuals.values()) {
      const box = dimensions.get(label);
      if (
        !box ||
        Vector3.DistanceSquared(camera.globalPosition, root.position) > 96 ** 2 ||
        !project(root.position, 1.24)
      ) {
        label.style.visibility = 'hidden';
        leader.style.visibility = 'hidden';
        continue;
      }
      const { inlineSize: w, blockSize: h } = box;
      const anchor = { x: clip.x, y: clip.y };
      const layout = sharedNameLayout(
        anchor,
        { width: w, height: h },
        { width, height },
        obstacles
      );
      label.style.visibility = layout ? 'visible' : 'hidden';
      leader.style.visibility = layout?.displaced ? 'visible' : 'hidden';
      if (!layout) continue;
      label.style.transform = `translate3d(${Math.round(layout.left)}px,${Math.round(layout.top)}px,0)`;
      const dx = anchor.x - layout.joinX,
        dy = anchor.y - layout.joinY;
      leader.style.width = `${Math.hypot(dx, dy)}px`;
      leader.style.transform = `translate3d(${layout.joinX}px,${layout.joinY}px,0) rotate(${Math.atan2(dy, dx)}rad)`;
    }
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
          const label = document.createElement('span');
          label.dataset.sharedName = peer.id;
          label.dir = 'auto';
          label.textContent = peer.name;
          label.style.cssText = `
            position:absolute; left:0; top:0; visibility:hidden; pointer-events:none;
            width:max-content; max-width:min(46vw, 240px); box-sizing:border-box;
            overflow-wrap:anywhere; text-align:center; font:600 14px/18px system-ui;
            text-transform:none; letter-spacing:normal;
            padding:3px 7px; border-radius:5px; background:#081928e8; color:#e8faff;
          `;
          const leader = document.createElement('span');
          leader.dataset.sharedLeader = peer.id;
          leader.style.cssText =
            'position:absolute;left:0;top:0;height:1px;background:#a5e6ef;transform-origin:0 50%;pointer-events:none;visibility:hidden;';
          hud?.prepend(leader);
          hud?.prepend(label);
          resize?.observe(label);
          root.onDisposeObservable.addOnce(() => {
            resize?.unobserve(label);
            label.remove();
            leader.remove();
            material.dispose();
          });
          visual = { root, target: Vector3.Zero(), label, leader };
          visuals.set(peer.id, visual);
          if (canvas)
            void remoteAvatar(scene, root, () => {
              const current = sharedStatus.peers.find((p) => p.id === peer.id);
              return current
                ? {
                    ...current,
                    appearance: socialState.players.find((p) => p.id === peer.id)?.appearance,
                  }
                : undefined;
            })
              .then((avatar) => {
                if (!avatar || root.isDisposed()) return;
                const active = visuals.get(peer.id);
                if (active) active.avatar = avatar;
                // The render loop selects a detailed rig or a distant silhouette.
              })
              .catch(() => {
                /* Keep the lightweight proxy if the rig cannot load. */
              });
          root.position.copyFrom(
            WorldManager.toEngine(new Vector3(peer.pose.x, peer.pose.y, peer.pose.z))
          );
        }
        if (visual.root.metadata.name !== peer.name) {
          visual.root.metadata.name = peer.name;
          visual.label.textContent = peer.name;
        }
        visual.target.copyFrom(
          WorldManager.toEngine(new Vector3(peer.pose.x, peer.pose.y, peer.pose.z))
        );
        visual.root.rotation.y =
          peer.pose.yaw +
          frameHeadingDelta(peer.pose.chart ?? 'raster', WorldManager.terrainChart, peer.pose);
        const profile = socialState.players.find((p) => p.id === peer.id)?.appearance;
        const proxy = scene.getMaterialByName('shared-suit-' + peer.id) as StandardMaterial | null;
        if (proxy && typeof profile?.paint === 'string' && /^#[0-9a-f]{6}$/i.test(profile.paint))
          proxy.diffuseColor = Color3.FromHexString(profile.paint);
      }
    }
    const t = Math.min(1, scene.getEngine().getDeltaTime() / 120);
    for (const { root, target, avatar } of visuals.values()) {
      const moving = Vector3.DistanceSquared(root.position, target) > 0.008;
      Vector3.LerpToRef(root.position, target, t, root.position);
      const detailed =
        !!avatar &&
        !!scene.activeCamera &&
        Vector3.DistanceSquared(scene.activeCamera.globalPosition, root.position) <= 64 ** 2;
      avatar?.update(moving, detailed);
      for (const mesh of root.getChildMeshes(true))
        if (mesh.name.startsWith('shared-body-') || mesh.name.startsWith('shared-head-'))
          mesh.isVisible = !detailed;
    }
  });
  scene.onDisposeObservable.addOnce(() => {
    unbind();
    clearTimeout(appearanceTimer);
    stopAppearance();
    scene.onBeforeRenderObservable.remove(observer);
    scene.onAfterRenderObservable.remove(names);
    resize?.disconnect();
    for (const { root } of visuals.values()) root.dispose();
  });
  // Changes can arrive while the engine is loading, before a view exists.
  // Rebuild even if the latest network delta was already applied at startup.
  await client.refreshRoom(true);
}

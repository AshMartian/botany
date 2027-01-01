import { socialSnapshot } from '@/services/shared/SocialClient';
import { savedRecord, updateRecord } from '@/services/GameRecords';
import { seedSites } from '@/services/PreparedSites';
import { gameSaves, checkpointActive, flushSaves } from '@/services/GameSaves';
import { COLONY_KEY } from '@/services/saves/gameKeys';
import { useProductionStore } from '@/stores/productionStore';
import { actionMotionSnapshot } from '@/models/common/character/ToolMotion';
import performanceService from '@/services/PerformanceService';
import { startRoads } from '@/services/RoadWorks';
import { startDistrictTransit } from '@/services/DistrictTransit';
import { startCrew } from '@/services/CrewService';
import { startBorerView } from '@/services/BorerView';
import { startArrivalSequence, stopArrivalSequence } from '@/services/ArrivalSequence';
import { getPersonalStarship, startPersonalStarship } from '@/services/PersonalStarship';
import {
  streamGroundPlayerTerrain,
  playerTerrainCheckpointPosition,
} from '@/services/PlayerTerrainStreaming';
import { startLandings } from '@/services/LandingService';
import {
  Color3,
  Engine,
  Vector3,
  Scene as BabylonScene,
  CannonJSPlugin,
  Quaternion,
  AbstractMesh,
  Mesh,
  AssetContainer,
  Ray,
} from '@babylonjs/core';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useAppStore } from '@/stores/appStore';
import { WindTurbineKit } from '@/models/inventory/items';
import PlayerSpawner from '@/models/playerOnline/PlayerSpawner';
import SharedPlayerState from '@/models/playerOnline/SharedPlayerState';
import WorldManager from '@/models/terrain/WorldManager';
import GameScene from './scene/Scene';
import Audio from '@/models/sounds/Audio';
// import ServerClient from './ServerClient';
import PlayerSelf from '@/models/playerSelf/Player';
// import Player from '@/models/player/Player';
import { v4 as uuidv4 } from 'uuid';
import RegisterTagsExtension from '@/models/scene/TagsExtansion';
import Collisions from '@/models/mehanics/Collisions';
import Canvas from '@/models/scene/Canvas';
import DevMode from '@/models/scene/DevMode';
import BlendModes from '@/models/scene/BlendModes';
import Materials from '@/models/scene/Materials';
import OutLiner from '@/models/scene/OutLiner';
import Doors from '@/models/mehanics/Doors';
import Prefabs from '@/models/scene/Prefabs';
import TerrainManager from '@/models/terrain/TerrainManager';
import TerrainModificationManager from '@/models/terrain/TerrainModificationManager';
import MiniMap from '@/models/terrain/MiniMap';
import GlobalMap from '@/models/terrain/GlobalMap';
import BuildingPlacementService from '@/services/BuildingPlacementService';
import { PlacedBuildingData } from '@/stores/buildingStore';
import crosshairService from '@/services/CrosshairService';
import regolithCollector from '@/services/RegolithCollector';
import * as CANNON from 'cannon';

import { startIrrigation } from '@/services/IrrigationService';
import BuildingSpawnService, { removedSites } from '@/services/BuildingSpawnService';
import PlayerInitService from '@/services/PlayerInitService';
import { startSharedView } from '@/services/shared/SharedView';
import { sharedStatus } from '@/services/shared/SharedClient';
import CrosshairInitService from '@/services/CrosshairInitService';
import TerrainInitService from '@/services/TerrainInitService';

window.CANNON = CANNON;

import { watch, WatchStopHandle } from 'vue';

export const PLAYER_ID_STORAGE_KEY = 'terraform_together_player_id';

let currentGameInstance: Game | null = null;

export default class Game {
  private scene: BabylonScene | undefined;
  private engine: Engine | undefined;
  private positionSaveInterval?: number;
  private playerSpawner!: PlayerSpawner;
  private debugMode = false;
  private debugVerboseLogging = false;
  private lastEngineDistanceCheckTime = 0;
  private buildingPlacementService: BuildingPlacementService | null = null;
  private buildingWatcher: WatchStopHandle | null = null;
  private debugKeyListener: ((e: KeyboardEvent) => void) | null = null;

  private disposed = false;
  async init() {
    currentGameInstance?.cleanup();
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    currentGameInstance = this;
    const appStore = useAppStore();
    appStore.setPlayerSpawned(false);
    appStore.setWorldLoading(true, '');

    const store = usePlayerStore();

    const playerId = await this.getPlayerId();
    if (this.disposed) return;
    const skinColor = Color3.Random();
    store.setPlayerId(playerId);
    store.addPlayer(playerId, skinColor);

    const inventoryStore = useInventoryStore();
    await inventoryStore.initializeInventory(playerId);
    if (this.disposed) return;

    const buildingStore = useBuildingStore();
    await buildingStore.initializeBuildingStore();
    if (this.disposed) return;
    if (!(await useProductionStore().load(buildingStore.placedBuildings.slice())))
      throw Error('Production unavailable.');
    await flushSaves();
    if (this.disposed) return;
    appStore.setWorldLoading(true, 'Initializing scene');

    globalThis.assetContainers = [];
    const canvas = Canvas.setCanvas();
    const engine = new Engine(canvas, true, {
      preserveDrawingBuffer: false,
      stencil: true,
    });
    this.engine = engine;
    const sceneModel = new GameScene(engine);
    this.scene = sceneModel.babylonScene;

    if (!this.scene.getPhysicsEngine()) {
      console.log('Initializing physics engine in Game.ts');
      this.scene.enablePhysics(new Vector3(0, -9.81, 0), new CannonJSPlugin());
    }

    this.playerSpawner = new PlayerSpawner(this.scene, this.debugMode);

    this.setupDebugKeys();

    window.game = {
      teleportToVirtualPosition: (position: Vector3, current = () => true) =>
        this.playerSpawner.teleportToVirtualPosition(
          position,
          () => !this.disposed && currentGameInstance === this && current()
        ),
      cleanup: () => this.cleanup(),
      savePosition: () => this.saveForUpdate(),
    };

    await sceneModel.load(async () => {
      if (this.disposed) return;
      const playerState = SharedPlayerState.getInstance();
      playerState.setScene(this.scene!);
      new Audio();
      sceneModel.setEnvironment();

      const savedPosition = this.playerSpawner.getSavedPosition();
      // A new landing starts within the survey district, clear of the raster
      // edges. Preserve both saved locations and the legacy unsaved home of
      // players whose local colony predates position persistence.
      const legacyHome = savedRecord(COLONY_KEY);
      const spawnPosition =
        savedPosition || (legacyHome ? new Vector3(30, 0, 30) : new Vector3(3744, 0, 3744));

      await this.initializeGameComponents(spawnPosition, async () => {
        const buildingStore = useBuildingStore();
        if (this.disposed) return;
        await BuildingSpawnService.spawnPlacedBuildings(this.scene!, buildingStore);
        if (this.disposed) return;
        await startSharedView(this.scene!);
        if (this.disposed) return;
        startIrrigation(this.scene!);
        startLandings(this.scene!);
        startDistrictTransit(globalThis.scene);
        startRoads(globalThis.scene);
        startCrew(globalThis.scene);
        startBorerView(globalThis.scene);
      });

      if (this.disposed) return;
      const personalShip = startPersonalStarship(this.scene!);
      await personalShip.ready;
      if (this.disposed || !personalShip.current()) return;
      // Publish readiness in the same Vue update that hides the HUD for a fresh arrival.
      appStore.setPlayerSpawned(true);
      appStore.setWorldLoading(false);
      await startArrivalSequence(this.scene!, personalShip, !savedPosition && !legacyHome);
      if (this.disposed || this.scene?.isDisposed) return;
      this.startPositionPersistence();

      this.scene!.registerBeforeRender(() => streamGroundPlayerTerrain(this.scene!));
    });
  }

  async initializeGameComponents(spawnPosition: Vector3, callback: any) {
    if (!window.scene) {
      console.error('Scene not initialized');
      return;
    }

    RegisterTagsExtension();
    Prefabs.initialize(window.scene);
    new DevMode();
    globalThis.collisions = new Collisions();

    const appStore = useAppStore();
    appStore.setWorldLoading(true, 'Loading Mars terrain');
    const current = () => !this.disposed && currentGameInstance === this;
    await TerrainInitService.init(spawnPosition, current);
    if (this.disposed) return;

    appStore.setWorldLoading(true, 'Spawning player');
    await new Promise<void>((resolve) => PlayerSelf.init(resolve, current));
    if (this.disposed) return;
    await PlayerInitService.spawnPlayerAndSetupShadows(this.playerSpawner, spawnPosition, current);
    if (!current()) return;
    await flushSaves();
    if (this.disposed) return;
    await new Promise<void>((resolve) => this.scene?.executeWhenReady(resolve));
    if (this.disposed) return;
    try {
      await CrosshairInitService.init();
    } catch (error) {
      console.error('Failed to initialize crosshair service:', error);
    }

    if (this.disposed) return;
    this.buildingPlacementService = new BuildingPlacementService(this.scene!);

    await callback();
    if (this.disposed) return;

    Materials.addCustomMaterial();
    BlendModes.init();
    OutLiner.init();

    const buildingStore = useBuildingStore();
    this.buildingWatcher = watch(
      () => [...buildingStore.placedBuildings],
      (newBuildings, oldBuildings) => {
        if (!oldBuildings) return;

        // Room hydration owns read-only spawning. Local undo and dismantle can
        // remove an ID before hydration sees it, so still clean up removals.
        const scene = this.scene;
        if (!scene || scene.isDisposed) return;
        const removed = removedSites(
          oldBuildings,
          newBuildings,
          gameSaves().roomRevision === undefined
            ? (site, prior) => {
                if (!prior)
                  void BuildingSpawnService.spawnSingleBuilding(scene, buildingStore, site);
              }
            : undefined
        );
        for (const id of removed) BuildingSpawnService.despawnSingleBuilding(scene, id);
      }
    );
    new Doors();
    const prepared = new Set<string>();
    (window as any).__GAME_DEBUG__ = {
      getPerformanceSnapshot: () => performanceService.snapshot(),
      getActionMotion: () => (this.scene ? actionMotionSnapshot(this.scene) : null),
      getInputState: () => {
        const move = usePlayerStore().selfPlayer?.move;
        return move ? { ...move.forward, jump: move.jump, rotate: { ...move.rotate } } : null;
      },
      getState: () => {
        const playerStore = usePlayerStore();
        const appStore = useAppStore();
        const inventoryStore = useInventoryStore();
        const playerId = playerStore.selfPlayerId;
        const footMesh = playerId ? this.scene?.getMeshByName('playerFoot_' + playerId) : null;
        const player = playerId ? playerStore.getPlayer(playerId) : null;
        const charRoots =
          this.scene?.meshes.filter((m) => m.name.startsWith('characterRoot_')) ?? [];
        const activeCharRoot = playerId
          ? this.scene?.getMeshById('characterRoot_' + playerId)
          : null;
        const ikState = activeCharRoot?.metadata?.ikController?.getDebugState?.() ?? null;
        const buildingStore = useBuildingStore();
        const machineStore = useMachineStore();
        return {
          multiplayer: {
            social: socialSnapshot(),
            code: sharedStatus.code,
            name: sharedStatus.name,
            connection: sharedStatus.connection,
            peers: sharedStatus.peers.map((p) => ({
              id: p.id,
              name: p.name,
              pose: { ...p.pose },
              emote: p.emote ? { ...p.emote } : null,
            })),
          },
          terrainChart: WorldManager.terrainChart,
          terrainOrigin: WorldManager.getTerrainOrigin(),
          geographicOrigin: WorldManager.getSpatialOrigin(),
          isWorldLoading: appStore.isWorldLoading,
          isPlayerSpawned: appStore.isPlayerSpawned,
          loadingStatus: appStore.loadingStatus,
          loadedChunkCount: window.terrainManager?.loadedChunks.size ?? 0,
          playerPosition: footMesh
            ? { x: footMesh.position.x, y: footMesh.position.y, z: footMesh.position.z }
            : null,
          isFlying: player?.move.isFlying ?? null,
          inventoryItemCount: inventoryStore.items.length,
          isPlacing: buildingStore.isPlacing,
          placedBuildingCount: buildingStore.placedBuildings.length,
          isMachineMenuOpen: machineStore.isOpen,
          characterRootCount: charRoots.length,
          ikState,
        };
      },
      getSceneDiagnostics: () => {
        if (!this.scene) return null;
        return {
          meshes: this.scene.meshes
            .filter((m) => !m.name.startsWith('terrain_chunk_'))
            .map((m) => ({
              name: m.name,
              id: m.id,
              parent: m.parent?.name ?? null,
              isVisible: m.isVisible,
              isEnabled: m.isEnabled(),
              pos: {
                x: +m.position.x.toFixed(2),
                y: +m.position.y.toFixed(2),
                z: +m.position.z.toFixed(2),
              },
            })),
          skeletons: this.scene.skeletons.map((s) => ({
            name: s.name,
            boneCount: s.bones.length,
            bones: s.bones.map((b) => b.name),
          })),
        };
      },
      collectRegolithAt: async (offsetX = 0, offsetZ = 4) => {
        const playerStore = usePlayerStore();
        const playerId = playerStore.selfPlayerId;
        const footMesh = playerId ? this.scene?.getMeshByName('playerFoot_' + playerId) : null;
        if (!this.scene || !footMesh) return null;

        const targetX = footMesh.position.x + offsetX;
        const targetZ = footMesh.position.z + offsetZ;
        const ray = new Ray(
          new Vector3(targetX, footMesh.position.y + 50, targetZ),
          Vector3.Down(),
          200
        );
        const beforeHit = this.scene.pickWithRay(ray, (m) => m.metadata?.isTerrainChunk === true);
        if (!beforeHit?.hit || !beforeHit.pickedPoint || !beforeHit.pickedMesh) return null;

        const beforeY = beforeHit.pickedPoint.y;
        await regolithCollector.onInteract(beforeHit);
        TerrainModificationManager.getInstance().flush();

        const afterHit = this.scene.pickWithRay(ray, (m) => m.metadata?.isTerrainChunk === true);
        const afterY = afterHit?.pickedPoint?.y ?? beforeY;
        return {
          beforeY,
          afterY,
          deltaY: afterY - beforeY,
          chunkName: beforeHit.pickedMesh.name,
        };
      },
      paintMossAt: (offsetX = 3, offsetZ = 4, radius = 6) => {
        const playerStore = usePlayerStore();
        const playerId = playerStore.selfPlayerId;
        const footMesh = playerId ? this.scene?.getMeshByName('playerFoot_' + playerId) : null;
        if (!this.scene || !footMesh) return false;

        const targetX = footMesh.position.x + offsetX;
        const targetZ = footMesh.position.z + offsetZ;
        const ray = new Ray(
          new Vector3(targetX, footMesh.position.y + 50, targetZ),
          Vector3.Down(),
          200
        );
        const hit = this.scene.pickWithRay(ray, (m) => m.metadata?.isTerrainChunk === true);
        if (!hit?.hit || !hit.pickedPoint || !hit.pickedMesh) return false;

        const parts = hit.pickedMesh.name.split('_');
        const chunkId = `${parts[parts.length - 2]}_${parts[parts.length - 1]}`;
        TerrainModificationManager.getInstance().paintTerrainAtPoint(
          chunkId,
          hit.pickedPoint.x,
          hit.pickedPoint.z,
          radius,
          'moss',
          1.0
        );
        return true;
      },
      grantWindTurbineKit: async () => {
        const playerId = usePlayerStore().selfPlayerId;
        if (!playerId) return false;
        const inventoryStore = useInventoryStore();
        await inventoryStore.addItem(playerId, new WindTurbineKit(1));
        return true;
      },
      cancelPlacement: () => {
        useBuildingStore().cancelPlacement();
      },
      placeBuildingNearPlayer: (blueprintId: string, offsetX = 0, offsetZ = 6) => {
        const playerId = usePlayerStore().selfPlayerId;
        const footMesh = playerId ? this.scene?.getMeshByName('playerFoot_' + playerId) : null;
        if (!footMesh) return null;
        const targetX = footMesh.position.x + offsetX;
        const targetZ = footMesh.position.z + offsetZ;
        const sampled = window.terrainManager?.sampleHeightAtEngine(targetX, targetZ);
        const targetY = sampled ? sampled.y : footMesh.position.y;
        const id = `e2e_${blueprintId}_${uuidv4()}`;
        const buildingStore = useBuildingStore();
        buildingStore.placedBuildings.push({
          id,
          blueprintId,
          ...(blueprintId === 'industrial_factory_01' ? { factoryLayout: 1 as const } : {}),
          position: { x: targetX, y: targetY, z: targetZ },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          placedByPlayerId: playerId || 'local_player',
        });
        prepared.add(id);
        return id;
      },
      // Static release fixtures cannot import Vite source modules. Only
      // append debug sites from this scene, never replace a player's save.
      savePreparedBuildings: async (ids: string[]) => {
        if (
          this.disposed ||
          gameSaves().roomRevision !== undefined ||
          !ids.every((id) => prepared.has(id))
        )
          throw Error('Expected newly prepared solo sites.');
        await seedSites(useBuildingStore(), ids);
        for (const id of ids) prepared.delete(id);
      },
      openMachineMenu: (buildingId: string, blueprintId: string) => {
        useMachineStore().openMachine(buildingId, blueprintId);
      },
      setIKDebug: (enabled: boolean) => {
        const playerId = usePlayerStore().selfPlayerId;
        const activeCharRoot = playerId
          ? this.scene?.getMeshById('characterRoot_' + playerId)
          : null;
        activeCharRoot?.metadata?.ikController?.setDebugVisuals?.(enabled);
      },
      getIKAnatomyAudit: () => {
        const playerId = usePlayerStore().selfPlayerId;
        const activeCharRoot = playerId
          ? this.scene?.getMeshById('characterRoot_' + playerId)
          : null;
        return activeCharRoot?.metadata?.ikController?.getAnatomyAudit?.() ?? null;
      },
      sculptSlopeAtPlayer: (offsetX = 2.5, offsetZ = 0, radius = 6, heightDelta = 3.5) => {
        const playerId = usePlayerStore().selfPlayerId;
        const footMesh = playerId ? this.scene?.getMeshByName('playerFoot_' + playerId) : null;
        if (!this.scene || !footMesh) return false;
        const targetX = footMesh.position.x + offsetX;
        const targetZ = footMesh.position.z + offsetZ;
        const ray = new Ray(
          new Vector3(targetX, footMesh.position.y + 50, targetZ),
          Vector3.Down(),
          200
        );
        const hit = this.scene.pickWithRay(ray, (m) => m.metadata?.isTerrainChunk === true);
        if (!hit?.hit || !hit.pickedPoint || !hit.pickedMesh) return false;
        const parts = hit.pickedMesh.name.split('_');
        const chunkId = `${parts[parts.length - 2]}_${parts[parts.length - 1]}`;
        const modManager = TerrainModificationManager.getInstance();
        modManager.setScene(this.scene);
        modManager.modifyTerrainAtPoint(
          chunkId,
          hit.pickedPoint.x,
          hit.pickedPoint.z,
          radius,
          heightDelta
        );
        modManager.flush();
        return true;
      },
      setAuditCameraSideView: (sideDist = 2.6, heightOffset = 0.2) => {
        const playerId = usePlayerStore().selfPlayerId;
        const footMesh = playerId ? this.scene?.getMeshByName('playerFoot_' + playerId) : null;
        const cam = this.scene?.activeCamera as any;
        if (!footMesh || !cam) return false;
        if (typeof cam.setPosition === 'function' && typeof cam.setTarget === 'function') {
          cam.setTarget(
            new Vector3(footMesh.position.x, footMesh.position.y - 0.1, footMesh.position.z)
          );
          cam.setPosition(
            new Vector3(
              footMesh.position.x + sideDist,
              footMesh.position.y + heightOffset,
              footMesh.position.z + 1.2
            )
          );
          return true;
        }
        return false;
      },
    };

    if (window.scene) {
      window.miniMap = new MiniMap(window.scene);
      window.globalMap = new GlobalMap(window.scene);
    }
  }

  async getPlayerId(): Promise<string> {
    if (gameSaves().roomRevision !== undefined) {
      const player = savedRecord<string>(PLAYER_ID_STORAGE_KEY);
      if (!player) throw Error('Missing colony identity.');
      return player;
    }
    const requested = new URLSearchParams(window.location.search).get('playerId')?.trim();
    const player = await updateRecord<string>(
      PLAYER_ID_STORAGE_KEY,
      (previous) => requested || previous?.trim() || 'guest_' + uuidv4()
    );
    if (!player) throw Error('Missing player identity.');
    return player;
  }

  private startPositionPersistence(): void {
    if (this.positionSaveInterval) {
      clearInterval(this.positionSaveInterval);
    }

    const client = gameSaves(),
      store = usePlayerStore(),
      id = store.selfPlayerId,
      app = useAppStore();
    const current = () => !this.disposed && client === gameSaves() && id === store.selfPlayerId;
    let pending = false;
    const persist = () => {
      if (checkpointActive() || pending || !current() || app.cinematicActive || app.isWorldLoading)
        return;
      if (!id) return;
      const playerMesh = this.scene?.getMeshByName('playerFoot_' + id);

      if (playerMesh) {
        const virtualPos = WorldManager.toGlobal(playerMesh.position);
        pending = true;
        void this.playerSpawner
          .savePlayerPosition(virtualPos, false, current)
          .catch((error) => console.warn('Position save failed', error))
          .finally(() => {
            pending = false;
          });
      }
    };
    persist();
    this.positionSaveInterval = window.setInterval(persist, 5000);
  }

  async saveForUpdate(): Promise<void> {
    const client = gameSaves();
    const store = usePlayerStore(),
      id = store.selfPlayerId;
    const current = () => !this.disposed && client === gameSaves() && id === store.selfPlayerId;
    // Include brush/splat work that has not reached its debounce timer yet.
    if (!current()) throw Error('Game ended.');
    TerrainModificationManager.getInstance().flush();
    for (const chunk of window.terrainManager?.loadedChunks.values() ?? [])
      chunk.flushPendingSplatOverrides();
    if (this.scene) await getPersonalStarship(this.scene)?.checkpoint();
    if (!current()) throw Error('Game ended.');
    const avatar = this.scene?.getMeshByName('playerFoot_' + id);
    if (!avatar) throw new Error('Player is not ready');
    await this.playerSpawner.savePlayerPosition(
      playerTerrainCheckpointPosition(avatar.position),
      true,
      current
    );
    if (!current()) throw Error('Game ended.');
  }

  public cleanup(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (currentGameInstance !== this) return;
    console.log('🧹 Cleaning up game instance for HMR...');
    stopArrivalSequence();

    if (this.positionSaveInterval) {
      clearInterval(this.positionSaveInterval);
      this.positionSaveInterval = undefined;
      console.log('   - Cleared position save interval');
    }

    if (this.debugKeyListener) {
      window.removeEventListener('keydown', this.debugKeyListener);
      this.debugKeyListener = null;
      console.log('   - Removed debug key listener');
    }

    if (this.buildingWatcher) {
      this.buildingWatcher();
      this.buildingWatcher = null;
      console.log('   - Stopped building watcher');
    }

    if (this.scene) {
      try {
        this.engine?.stopRenderLoop();
        this.scene.dispose();
        crosshairService.dispose();
        console.log('   - Disposed Babylon Scene');
      } catch (error) {
        console.error('   - Error disposing scene:', error);
      }
      this.scene = undefined;
    }

    if (this.engine) {
      try {
        this.engine.dispose();
        console.log('   - Disposed Babylon Engine');
      } catch (error) {
        console.error('   - Error disposing engine:', error);
      }
      this.engine = undefined;
    }

    window.terrainManager?.clearAllChunks();

    this.buildingPlacementService?.dispose();
    this.buildingPlacementService = null;
    console.log('   - Disposed Building Placement Service');

    window.terrainManager = undefined;
    window.miniMap = undefined;
    window.globalMap?.dispose();
    window.globalMap = undefined;
    globalThis.environment = undefined;
    globalThis.assetContainers = [];
    window.game = undefined;

    currentGameInstance = null;
    console.log('🧹 Game cleanup complete.');
  }

  private setupDebugKeys(): void {
    this.debugKeyListener = (e: KeyboardEvent) => {
      if (import.meta.env.NODE_ENV !== 'production') {
        if (e.key === 'r' && e.altKey) {
          console.warn('🚨 EMERGENCY TERRAIN RESET 🚨');
          if (window.terrainManager) {
            window.terrainManager.clearAllChunks();

            const store = usePlayerStore();

            const playerMesh = this.scene?.getMeshByName('playerFoot_' + store.selfPlayerId);

            if (playerMesh) {
              const globalPos = WorldManager.toVirtual(playerMesh.position);
              setTimeout(() => {
                window.terrainManager?.initialize(globalPos);
              }, 500);
            }
          }
        }

        if (e.key === 'd' && e.altKey) {
          if (window.terrainManager) {
            const status = window.terrainManager.debugStatus();
            console.log('🔍 TERRAIN DEBUG:', status);
          }
        }

        if (e.key === 'l' && e.altKey) {
          if (window.terrainManager) {
            this.debugVerboseLogging = !this.debugVerboseLogging;
            window.terrainManager.setDebugVerbose(this.debugVerboseLogging);
          }
        }

        if (e.key === 'b' && e.altKey) {
          console.log('Showing world boundaries');
          if (window.terrainManager) {
            if (typeof window.terrainManager.createWorldBoundaries === 'function') {
              window.terrainManager.createWorldBoundaries();
            }
            if (typeof window.terrainManager.showWorldBoundaries === 'function') {
              window.terrainManager.showWorldBoundaries();
            }
          }
        }
      }
    };

    if (this.debugKeyListener) {
      window.addEventListener('keydown', this.debugKeyListener);
    }
  }
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    console.log('[HMR] Dispose triggered for Game.ts');
    if (currentGameInstance) {
      currentGameInstance.cleanup();
    } else {
      console.warn('[HMR] No current game instance found to clean up.');
    }
  });
}

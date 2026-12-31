import { actionMotionSnapshot } from '@/models/common/character/ToolMotion';
import performanceService from '@/services/PerformanceService';
import { startRoads } from '@/services/RoadWorks';
import { startDistrictTransit } from '@/services/DistrictTransit';
import { startCrew } from '@/services/CrewService';
import { startBorerView } from '@/services/BorerView';
import { startArrivalSequence, stopArrivalSequence } from '@/services/ArrivalSequence';
import { startPersonalStarship } from '@/services/PersonalStarship';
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
import BuildingSpawnService from '@/services/BuildingSpawnService';
import PlayerInitService from '@/services/PlayerInitService';
import { startSharedView } from '@/services/shared/SharedView';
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

  init() {
    const appStore = useAppStore();
    appStore.setPlayerSpawned(false);
    appStore.setWorldLoading(true, 'Initializing scene');

    const store = usePlayerStore();

    const playerId = this.getPlayerId();
    const skinColor = Color3.Random();
    store.setPlayerId(playerId);
    store.addPlayer(playerId, skinColor);

    const inventoryStore = useInventoryStore();
    inventoryStore.initializeInventory(playerId);

    const buildingStore = useBuildingStore();
    const buildingsReady = buildingStore.initializeBuildingStore();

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
      teleportToVirtualPosition: (position: Vector3) =>
        this.playerSpawner.teleportToVirtualPosition(position),
      cleanup: () => this.cleanup(),
      savePosition: () => this.saveForUpdate(),
    };

    sceneModel.load(async () => {
      const playerState = SharedPlayerState.getInstance();
      playerState.setScene(this.scene!);
      new Audio();
      sceneModel.setEnvironment();

      const savedPosition = this.playerSpawner.getSavedPosition();
      // A new landing starts within the survey district, clear of the raster
      // edges. Preserve both saved locations and the legacy unsaved home of
      // players whose local colony predates position persistence.
      const legacyHome = localStorage.getItem('terraform-colony-v1');
      const spawnPosition =
        savedPosition || (legacyHome ? new Vector3(30, 0, 30) : new Vector3(3744, 0, 3744));

      await this.initializeGameComponents(spawnPosition, async () => {
        const buildingStore = useBuildingStore();
        await buildingsReady;
        await BuildingSpawnService.spawnPlacedBuildings(this.scene!, buildingStore);
        startIrrigation(this.scene!);
        startLandings(this.scene!);
        startDistrictTransit(globalThis.scene);
        startRoads(globalThis.scene);
        startCrew(globalThis.scene);
        startBorerView(globalThis.scene);
      });

      const personalShip = startPersonalStarship(this.scene!);
      await startArrivalSequence(this.scene!, personalShip, !savedPosition && !legacyHome);
      if (this.scene?.isDisposed) return;
      this.startPositionPersistence();
      startSharedView(this.scene!);

      this.scene!.registerBeforeRender(() => {
        const store = usePlayerStore();
        if (!store.selfPlayerId) return;

        const playerMesh = this.scene!.getMeshByName('playerFoot_' + store.selfPlayerId);
        if (playerMesh && window.terrainManager) {
          window.terrainManager.updateChunks(playerMesh.position);
        }
      });
    });

    // One module-owned instance allows replacement and cleanup during HMR.
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    currentGameInstance = this;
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

    try {
      const appStore = useAppStore();
      appStore.setWorldLoading(true, 'Loading Mars terrain');
      await TerrainInitService.init(spawnPosition);

      appStore.setWorldLoading(true, 'Spawning player');
      await new Promise<void>((resolve) => {
        PlayerSelf.init(async () => {
          await PlayerInitService.spawnPlayerAndSetupShadows(this.playerSpawner, spawnPosition);

          this.scene?.executeWhenReady(async () => {
            try {
              await CrosshairInitService.init();
            } catch (error) {
              console.error('Failed to initialize crosshair service:', error);
            }

            this.buildingPlacementService = new BuildingPlacementService(this.scene!);

            await callback();

            Materials.addCustomMaterial();
            BlendModes.init();
            OutLiner.init();

            const buildingStore = useBuildingStore();
            this.buildingWatcher = watch(
              () => [...buildingStore.placedBuildings],
              (newBuildings, oldBuildings) => {
                if (!oldBuildings) return;

                const newlyAdded = newBuildings.filter(
                  (newB) => !oldBuildings.some((oldB) => oldB.id === newB.id)
                );

                if (newlyAdded.length > 0) {
                  console.log(`[Watcher] Detected ${newlyAdded.length} new buildings to spawn.`);
                  newlyAdded.forEach((buildingData) => {
                    BuildingSpawnService.spawnSingleBuilding(
                      this.scene!,
                      buildingStore,
                      buildingData
                    );
                  });
                }

                const removed = oldBuildings.filter(
                  (oldB) => !newBuildings.some((newB) => newB.id === oldB.id)
                );

                if (removed.length > 0) {
                  console.log(`[Watcher] Detected ${removed.length} removed buildings to despawn.`);
                  removed.forEach((buildingData) => {
                    BuildingSpawnService.despawnSingleBuilding(this.scene!, buildingData.id);
                  });
                }
              }
            );
            new Doors();
            appStore.setPlayerSpawned(true);
            appStore.setWorldLoading(false);
            resolve();
          });
        });
      });
    } catch (error) {
      console.error('Failed to load initial terrain:', error);
      const appStore = useAppStore();
      await new Promise<void>((resolve) => {
        PlayerSelf.init(async () => {
          await callback();
          Materials.addCustomMaterial();
          BlendModes.init();
          OutLiner.init();
          new Doors();
          appStore.setPlayerSpawned(true);
          appStore.setWorldLoading(false);
          resolve();
        });
      });
    }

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
        const id = `e2e_${blueprintId}_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
        const buildingStore = useBuildingStore();
        buildingStore.placedBuildings.push({
          id,
          blueprintId,
          ...(blueprintId === 'industrial_factory_01' ? { factoryLayout: 1 as const } : {}),
          position: { x: targetX, y: targetY, z: targetZ },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          placedByPlayerId: playerId || 'local_player',
        });
        return id;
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

  getPlayerId(): string {
    const queryString = window.location.search;
    const urlParams = new URLSearchParams(queryString);
    const urlPlayerId = urlParams.get('playerId')?.trim();

    if (urlPlayerId) {
      try {
        window.localStorage?.setItem(PLAYER_ID_STORAGE_KEY, urlPlayerId);
      } catch (error) {
        console.warn('Failed to persist playerId to localStorage:', error);
      }
      return urlPlayerId;
    }

    try {
      const storedPlayerId = window.localStorage?.getItem(PLAYER_ID_STORAGE_KEY)?.trim();
      if (storedPlayerId) {
        return storedPlayerId;
      }
    } catch (error) {
      console.warn('Failed to read playerId from localStorage:', error);
    }

    const generatedPlayerId = 'guest_' + uuidv4();
    try {
      window.localStorage?.setItem(PLAYER_ID_STORAGE_KEY, generatedPlayerId);
    } catch (error) {
      console.warn('Failed to persist generated playerId to localStorage:', error);
    }

    return generatedPlayerId;
  }

  private startPositionPersistence(): void {
    if (this.positionSaveInterval) {
      clearInterval(this.positionSaveInterval);
    }

    const persist = () => {
      if (useAppStore().cinematicActive || useAppStore().isWorldLoading) return;
      const store = usePlayerStore();
      if (!store.selfPlayerId) return;
      const playerMesh = globalThis.scene?.getMeshByName('playerFoot_' + store.selfPlayerId);

      if (playerMesh) {
        const virtualPos = WorldManager.toGlobal(playerMesh.position);
        this.playerSpawner.updateGlobalMapPosition(virtualPos);
        this.playerSpawner.savePlayerPosition(virtualPos);
      }
    };
    persist();
    this.positionSaveInterval = window.setInterval(persist, 5000);
  }

  saveForUpdate(): void {
    const id = usePlayerStore().selfPlayerId;
    const avatar = this.scene?.getMeshByName('playerFoot_' + id);
    if (!avatar) throw new Error('Player is not ready');
    this.playerSpawner.savePlayerPosition(WorldManager.toGlobal(avatar.position));
  }

  public cleanup(): void {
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

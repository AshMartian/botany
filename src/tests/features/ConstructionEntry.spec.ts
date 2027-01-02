import TerrainModificationManager from '@/models/terrain/TerrainModificationManager';
import { freshStorage } from '@/tests/persistence/gameStorage';
import '@/stores/terrainStore';
import { Color3, FreeCamera, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { beforeEach, expect, it, vi } from 'vitest';
import { useBuildHeightStore } from '@/stores/buildHeightStore';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { ReplicatorKit, WindTurbineKit } from '@/models/inventory/items';
import BuildingPlacementService from '@/services/BuildingPlacementService';
import { useAppStore } from '@/stores/appStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { usePlayerStore } from '@/stores/playerStore';

freshStorage();
const user = 'drone-pilot';
beforeEach(() => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(user);
});

it('separates Build, Manage and the optional catalog, clearing held movement before launch', () => {
  const b = useBuildingStore(),
    player = usePlayerStore();
  player.addPlayer(user, Color3.White());
  player.setForward(user, {
    front: true,
    back: false,
    left: true,
    right: false,
    sprint: true,
    isMoving: true,
  });
  player.setJump(user, true);
  useMachineStore().openMachine('terr_a', 'terr_a');
  b.openConstruction();
  expect(b.worldBuild?.marketplace).toBe(true);
  expect(useMachineStore().isOpen).toBe(false);
  expect(Object.values(player.selfPlayer?.move.forward ?? {}).every((value) => !value)).toBe(true);
  expect(player.selfPlayer?.move.jump).toBe(false);
  b.enterBuildMode();
  expect(b.isBuildModeActive).toBe(false);
  expect(b.placeOnFoot('replicator_01')).toBe(false);
  expect(b.worldBuild?.marketplace).toBe(true);
  b.exitWorldBuild();
  b.enterBuildMode();
  expect(b.isBuildModeActive).toBe(true);
  b.enterWorldBuild('bench');
  expect(b.worldBuild?.focusId).toBe('bench');
  expect(b.worldBuild?.blueprintId).toBeUndefined();
  expect(b.isBuildModeActive).toBe(false);
});

it('starts large kits in the drone, and keeps the whole stack on cancel', async () => {
  const b = useBuildingStore(),
    pack = useInventoryStore();
  await pack.addItem(user, new WindTurbineKit(2));
  pack.isInventoryOpen = true;
  const kit = pack.items[0].stackId;
  expect(b.startPlacementFromInventory(kit, 'wind_turbine_01')).toBe(true);
  expect(pack.isOpen).toBe(false);
  expect(b.worldBuild?.blueprintId).toBe('wind_turbine_01');
  expect(b.placingFromInventoryStackId).toBe(kit);
  expect(b.placeOnFoot('replicator_01')).toBe(false);
  b.exitWorldBuild();
  expect(b.placingFromInventoryStackId).toBeNull();
  expect(pack.items[0]).toMatchObject({ stackId: kit, quantity: 2 });
});

it('keeps a kit and rotated ghost through both camera changes and pays only at the new aim', async () => {
  const b = useBuildingStore(),
    pack = useInventoryStore(),
    engine = new NullEngine(),
    scene = new Scene(engine),
    shoulder = new FreeCamera('player', new Vector3(0, 2, 0), scene),
    drone = new FreeCamera('construction-view', new Vector3(0, 15, 0), scene),
    service = new BuildingPlacementService(scene);
  const terrain = window.terrainManager;
  const frame = () => scene.onBeforeRenderObservable.notifyObservers(scene);
  let footX = 4;
  try {
    useAppStore().isMobile = true;
    window.terrainManager = {
      raycastTerrainFast: () => ({ point: new Vector3(footX, 0, 3), chunkId: '' }),
      sampleHeightAtEngine: () => ({ y: 0, chunkId: '' }),
    } as unknown as typeof terrain;
    await pack.addItem(user, new ReplicatorKit(2));
    const kit = pack.items[0].stackId;
    expect(b.startPlacementFromInventory(kit, 'replicator_01')).toBe(true);
    expect(b.worldBuild).toBeNull();
    await vi.waitFor(() => expect(service.getGhostMesh()).not.toBeNull());
    frame();
    service.rotateGhost();
    expect(b.canPlace).toBe(true);
    const model = service.getGhostMesh();
    b.openConstruction();
    scene.activeCamera = drone;
    await nextTick();
    expect(b.worldAim).toEqual({ x: 4, z: 3 });
    b.worldAim = { x: 8, z: 1 };
    frame();
    expect(model?.position.x).toBe(8);
    expect(b.canPlace).toBe(true);
    expect(b.placeOnFoot('replicator_01')).toBe(true);
    await nextTick();
    frame();
    service.confirmPlacementAttempt();
    expect(b.canPlace).toBe(false);
    expect(b.isPlacementPending).toBe(false);
    expect(pack.items[0]).toMatchObject({ stackId: kit, quantity: 2 });
    footX = 6;
    scene.activeCamera = shoulder;
    frame();
    expect(service.getGhostMesh()).toBe(model);
    expect(model?.position.x).toBe(6);
    expect(service.placementYaw).toBeCloseTo(Math.PI / 4);
    expect(b.placingFromInventoryStackId).toBe(kit);
    service.confirmPlacementAttempt();
    await vi.waitFor(() => expect(b.placedBuildings).toHaveLength(1));
    expect(b.placedBuildings[0].position).toEqual({ x: 6, y: 0, z: 3 });
    expect(pack.items[0]).toMatchObject({ stackId: kit, quantity: 1 });
  } finally {
    window.terrainManager = terrain;
    service.dispose();
    scene.dispose();
    engine.dispose();
  }
});

it('recovers the same drone aim after streaming and requotes a five-centimetre move', async () => {
  const b = useBuildingStore();
  const engine = new NullEngine();
  const scene = new Scene(engine);
  new FreeCamera('construction-view', new Vector3(0, 15, 0), scene);
  const service = new BuildingPlacementService(scene);
  const terrain = window.terrainManager;
  const frame = () => scene.onBeforeRenderObservable.notifyObservers(scene);
  let loaded = false;
  try {
    window.terrainManager = {
      sampleHeightAtEngine: () => (loaded ? { y: 0, chunkId: '0_0' } : null),
    } as unknown as typeof terrain;
    const manager = TerrainModificationManager.getInstance();
    vi.spyOn(manager, 'setScene').mockReturnValue(undefined);
    vi.spyOn(manager, 'previewFlattenAtPoint').mockImplementation((_, x) => ({
      targetHeight: 0,
      fillVolume: 0,
      cutVolume: 0,
      netVolume: 0,
      regolithNeeded: x > 6 ? 3 : 0,
      regolithYield: 0,
      vertexDeltas: [],
    }));
    b.openConstruction('water_tank_01');
    b.selectBlueprintToBuild('water_tank_01');
    b.worldAim = { x: 6, z: 1 };
    await vi.waitFor(() => expect(service.getGhostMesh()).not.toBeNull());
    frame();
    expect(b.canPlan).toBe(false);
    expect(b.placementBlock).toMatch(/Ground loading/);
    loaded = true;
    await vi.waitFor(() => {
      frame();
      expect(b.canPlan).toBe(true);
    });
    expect(b.placementBlock).toBe('');
    expect(b.earthworksPreview.regolithNeeded).toBe(0);
    b.worldAim = { x: 6.05, z: 1 };
    frame();
    expect(b.canPlan).toBe(false);
    await vi.waitFor(() => expect(b.canPlan).toBe(true));
    expect(b.earthworksPreview.regolithNeeded).toBe(3);
    expect(b.canPlace).toBe(false);
    const height = useBuildHeightStore();
    height.setBase(0.3, false);
    loaded = false;
    frame();
    expect(height.enabled).toBe(false);
    expect(height.quoting).toBe(false);
    expect(service.heightControl()).toBeUndefined();
    loaded = true;
    await vi.waitFor(() => {
      frame();
      expect(b.canPlan).toBe(true);
    });
    expect(height.enabled).toBe(true);
    expect(height.quoting).toBe(false);
    expect(service.heightControl()?.position.y).toBeCloseTo(0.3);
  } finally {
    vi.restoreAllMocks();
    window.terrainManager = terrain;
    service.dispose();
    scene.dispose();
    engine.dispose();
  }
});

it('accepts a vertical-only Move and millimetre-rounded height limits on fractional terrain', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    service = new BuildingPlacementService(scene);
  const terrain = window.terrainManager,
    buildings = useBuildingStore();
  let ground = 10.0007;
  try {
    window.terrainManager = {
      sampleHeightAtEngine: () => ({ y: ground, chunkId: '' }),
    } as unknown as typeof terrain;
    buildings.placedBuildings.push({
      id: 'tank',
      blueprintId: 'water_tank_01',
      position: { x: 8, y: 10.0007, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: user,
    });
    buildings.worldBuild = {
      moving: { id: 'tank', planned: false },
      blueprintId: 'water_tank_01',
    } as typeof buildings.worldBuild;
    const validate = (p: Vector3) =>
      (
        service as unknown as {
          validatePosition: (bp: unknown, p: Vector3, yaw: number) => boolean;
        }
      ).validatePosition(BuildRegistry.getById('water_tank_01'), p, 0);
    expect(validate(new Vector3(8, 10.0007, 0))).toBe(false);
    expect(validate(new Vector3(8, 14.001, 0))).toBe(true);
    ground = 10.0003;
    expect(validate(new Vector3(8, 6, 0))).toBe(true);
    expect(validate(new Vector3(8, 5.99, 0))).toBe(false);
    expect(validate(new Vector3(8, 14.01, 0))).toBe(false);
  } finally {
    service.dispose();
    window.terrainManager = terrain;
    engine.dispose();
  }
});

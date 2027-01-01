import '@/stores/terrainStore';
import { models as livingDomes, type LivingModel } from '@/models/biology/FungalGeometry';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  FreeCamera,
  MeshBuilder,
  NullEngine,
  Ray,
  Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { MachineInteractionHandler } from '@/services/interactionHandlers/MachineInteractionHandler';
import { interiorTarget } from '@/services/InteriorTarget';
import { Tool } from '@/models/inventory/Tool';
import { buildMyceliumDome } from '@/models/building/MyceliumDome';
import { presetPlan } from '@/models/building/FloorPlan';
import { TapNavigation } from '@/services/TapNavigation';
import crosshair from '@/services/CrosshairService';

let scene: Scene, camera: FreeCamera, root: TransformNode, foot: TransformNode;
beforeEach(async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  scene = new Scene(new NullEngine());
  globalThis.scene = scene;
  camera = new FreeCamera('view', new Vector3(0, 1.4, 0), scene);
  scene.activeCamera = camera;
  globalThis.camera = { babylonCamera: camera, zoomFactor: 1 } as typeof globalThis.camera;
  useAppStore().isWorldLoading = false;
  useAppStore().menuOpen = false;
  usePlayerStore().setPlayerId('resident');
  foot = MeshBuilder.CreateBox('playerFoot_resident', {}, scene);
  foot.setEnabled(false);
  root = new TransformNode('room', scene);
  room('industrial_factory_01');
  await crosshair.init();
  crosshair.registerInteractionHandler(new MachineInteractionHandler());
});
afterEach(() => {
  crosshair.dispose();
  scene.dispose();
  scene.getEngine().dispose();
  vi.restoreAllMocks();
});
function room(blueprintId: string) {
  root.metadata = { type: 'placedBuilding', buildingId: 'room', blueprintId };
  useBuildingStore().placedBuildings = [
    {
      id: 'room',
      blueprintId,
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'resident',
    },
  ];
  useProductionStore().ready = true;
}
function part(x: number, y: number, z: number, extra = {}) {
  const mesh = MeshBuilder.CreateBox('part', { size: 0.2 }, scene);
  mesh.parent = root;
  mesh.position.set(x, y, z);
  mesh.metadata = { ...root.metadata, ...extra };
  mesh.computeWorldMatrix(true);
  return mesh;
}
function aim(x: number, y: number, z: number) {
  camera.setTarget(new Vector3(x, y, z));
  camera.getViewMatrix(true);
  (crosshair as unknown as { performCrosshairRaycast(): void }).performCrosshairRaycast();
  return useMachineGlanceStore().target;
}

it('requires nearby deliberate wall aim, clears both card and action and keeps exterior access', () => {
  part(0, 1.4, 5.3);
  part(0, 0, 0.04);
  part(0, 5.8, 0.04);
  expect(aim(0, 1.4, 5)).toBe('');
  foot.position.z = 4;
  expect(aim(0, 1.4, 5)).toBe('room');
  expect(usePlayerStore().interactions[0].key).toBe('F');
  foot.position.z = 3.55;
  expect(aim(0, 1.4, 5)).toBe('room');
  foot.position.z = 3;
  expect(aim(0, 1.4, 5)).toBe('');
  expect(usePlayerStore().interactions).toEqual([]);
  expect(aim(0, 0, 0.04)).toBe('');
  expect(aim(0, 5.8, 0.04)).toBe('');
  foot.position.z = 11;
  camera.position.z = 11;
  expect(aim(0, 1.4, 5)).toBe('room');
});

it('keeps the console and workcells actionable and never reaches through the opposite wall', () => {
  const consoleMesh = part(0, 1.4, 2, { controlConsole: true });
  expect(aim(0, 1.4, 2)).toBe('room');
  consoleMesh.metadata = { ...root.metadata, factoryBay: 0 };
  expect(aim(0, 1.4, 2)).toBe('room');
  consoleMesh.position.z = 6;
  consoleMesh.computeWorldMatrix(true);
  part(0, 1.4, 5.3);
  expect(aim(0, 1.4, 6)).toBe('');
  expect(crosshair.interact('F')).toBe(false);
});

it('recovers a pickup when the camera clips behind the player through the near wall', () => {
  part(0, 1.4, -5.3);
  const pickup = part(0, 1.4, -2);
  pickup.metadata = { isResource: true, resourceType: 'iron', isLoose: true };
  const collect = vi.fn();
  crosshair.registerInteractionHandler({
    canInteract: (h) => h?.pickedMesh === pickup,
    getInteractionText: () => ['Collect Iron', 'F'],
    onInteract: collect,
  });
  camera.position.z = -7;
  foot.position.z = -4;
  expect(aim(0, 1.4, -2)).toBe('');
  expect(usePlayerStore().interactions[0].text).toBe('Collect Iron');
  expect(crosshair.interact('F')).toBe(true);
  expect(collect).toHaveBeenCalledTimes(1);
});

it('keeps the real scanner verb and clears a competing remote console', () => {
  useInventoryStore().items.push({
    ...new Tool('scanner').serialize(),
    stackId: 'scanner',
    position: { type: 'hotbar', index: 0 },
  });
  useInventoryStore().activeHotbarSlot = 0;
  foot.position.z = -30;
  camera.position.z = -30;
  part(0, 1.4, -5.3);
  expect(aim(0, 1.4, 0)).toBe('');
  expect(useMachineGlanceStore().card).toBeUndefined();
  expect(usePlayerStore().interactions[0].text).toContain('scan');
});

it('uses real glasshouse geometry for the wall, floor and canopy', () => {
  room('mycelium_dome_01');
  buildMyceliumDome(root, 'forest');
  for (const m of root.getChildMeshes()) {
    Object.assign((m.metadata ??= {}), root.metadata);
    m.isPickable = !m.metadata.decorative;
    m.computeWorldMatrix(true);
  }
  const cast = (direction: Vector3) => {
    const ray = new Ray(new Vector3(9, 1.4, 0), direction, 25);
    const hit = scene.pickWithRay(ray, (m) => m.isPickable && m.isEnabled());
    expect(hit?.hit).toBe(true);
    return interiorTarget(hit, () => null);
  };
  foot.position.x = 9;
  expect(cast(Vector3.Right())).toBeTruthy();
  expect(cast(Vector3.Down())).toBeNull();
  expect(cast(Vector3.Up())).toBeNull();
  foot.position.x = 0;
  expect(cast(Vector3.Right())).toBeNull();
});

it('distinguishes a modular tower outer edge from an adjoining bay at the upper storey', () => {
  room('residential_tower_01');
  useBuildingStore().placedBuildings[0].floorPlan = presetPlan();
  foot.position.set(0, 5.5, 1);
  camera.position.y = 6.8;
  const panel = part(0, 6.8, 2);
  expect(aim(0, 6.8, 2)).toBe('');
  foot.position.z = 5;
  panel.position.z = 6;
  panel.computeWorldMatrix(true);
  expect(aim(0, 6.8, 6)).toBe('room');
});

it('does not replace touch pickups with enclosing bounds or target a floor as a building', () => {
  const nav = new TapNavigation(scene);
  const go = vi.spyOn(nav, 'go').mockReturnValue(true);
  vi.spyOn(scene.getEngine(), 'getRenderingCanvasClientRect').mockReturnValue(
    new DOMRect(0, 0, 800, 600)
  );
  const floor = part(0, 0, 0);
  const bounds = vi.spyOn(scene, 'pickWithBoundingInfo');
  const ray = new Ray(new Vector3(0, 2, 0), Vector3.Down());
  const hit = scene.pickWithRay(ray, (m) => m === floor);
  if (!hit?.hit) throw Error('Expected to hit the floor');
  vi.spyOn(scene, 'pick').mockReturnValue(hit);
  nav.tap(400, 300);
  expect(go.mock.calls[0][0].buildingId).toBeUndefined();
  floor.metadata = { isWorldDrop: true };
  nav.tap(400, 300);
  expect(go.mock.calls[1][0].mesh).toBe(floor);
  expect(go.mock.calls[1][0].buildingId).toBeUndefined();
  expect(bounds).not.toHaveBeenCalled();
  nav.dispose();
});

it('keeps exterior access while a living dome is small and follows its expanding mantle', () => {
  room('living_dome_01');
  const bell = new TransformNode('growing mantle', scene);
  bell.parent = root;
  bell.scaling.setAll(0.25);
  bell.position.x = 1;
  const veins = { growth: 0.25 };
  livingDomes.set(root, { bell, veins } as LivingModel);
  const surface = part(0, 1.4, 8);
  surface.parent = bell;
  surface.computeWorldMatrix(true);
  foot.position.set(1, 0, 5);
  camera.position.set(1, 0.35, 5);
  expect(aim(1, 0.35, 0)).toBe('room');
  veins.growth = 1;
  bell.scaling.setAll(1);
  surface.computeWorldMatrix(true);
  camera.position.y = 1.4;
  expect(aim(1, 1.4, 9)).toBe('');
  foot.position.z = 7;
  expect(aim(1, 1.4, 9)).toBe('room');
});

it('uses expanded factory dimensions after rotation and a world rebase', () => {
  root.metadata.expanded = true;
  root.rotation.y = Math.PI / 2;
  root.position.set(40, 2, 50);
  part(7.4, 1.4, 0);
  camera.position.set(40, 3.4, 46);
  foot.position.set(40, 2, 45);
  expect(aim(40, 3.4, 40)).toBe('');
  foot.position.z = 43.8;
  expect(aim(40, 3.4, 40)).toBe('room');
});

it('does not expose the tower console on a basement floor or ceiling', () => {
  room('residential_tower_01');
  useBuildingStore().placedBuildings[0].floorPlan = presetPlan();
  foot.position.y = -6;
  camera.position.y = -4.6;
  part(0, -6, 0.04);
  part(0, -2.6, 0.04);
  expect(aim(0, -6, 0.04)).toBe('');
  expect(aim(0, -2.6, 0.04)).toBe('');
  expect(usePlayerStore().interactions).toEqual([]);
});

import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { FreeCamera, MeshBuilder, NullEngine, PickingInfo, Scene, Vector3 } from '@babylonjs/core';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { useColonyStore } from '@/stores/colonyStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
import { Tool } from '@/models/inventory/Tool';
import { newOreState } from '@/models/terrain/UndergroundOre';
import { newSurveyEquipment } from '@/models/terrain/SurveyEquipment';
import { inspectResource, resourceInspection } from '@/services/ResourceInspection';
import crosshair from '@/services/CrosshairService';

let scene: Scene, camera: FreeCamera;
beforeEach(async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  scene = new Scene(new NullEngine());
  globalThis.scene = scene;
  camera = new FreeCamera('inspection-camera', Vector3.Zero(), scene);
  camera.setTarget(new Vector3(0, 0, 40));
  scene.activeCamera = camera;
  globalThis.camera = { babylonCamera: camera, zoomFactor: 1 } as typeof globalThis.camera;
  useAppStore().isWorldLoading = false;
  useAppStore().menuOpen = false;
  await crosshair.init();
});
afterEach(() => {
  crosshair.dispose();
  scene.dispose();
  scene.getEngine().dispose();
  vi.restoreAllMocks();
});
function pick(metadata: object, distance = 30) {
  const mesh = MeshBuilder.CreateBox('sample', {}, scene);
  mesh.metadata = metadata;
  const hit = new PickingInfo();
  Object.assign(hit, { hit: true, pickedMesh: mesh, pickedPoint: Vector3.Zero(), distance });
  return hit;
}
function scanner() {
  useInventoryStore().items.push({
    ...new Tool('scanner').serialize(),
    stackId: 'scanner',
    position: { type: 'hotbar', index: 0 },
  });
  useInventoryStore().activeHotbarSlot = 0;
}
it('inspects a distant surface resource with a scanner without offering remote collection, and respects a nearer wall', () => {
  scanner();
  const resource = MeshBuilder.CreateBox('distant-resource', { size: 2 }, scene);
  resource.position.z = 35;
  resource.metadata = { isResource: true, resourceType: 'iron', isLoose: true };
  resource.computeWorldMatrix(true);
  const collect = vi.fn();
  crosshair.registerInteractionHandler({
    canInteract: (hit) => !!hit?.pickedMesh?.metadata?.isResource,
    getInteractionText: () => ['Collect Iron', 'F'],
    onInteract: collect,
  });
  const raycast = () =>
    (crosshair as unknown as { performCrosshairRaycast(): void }).performCrosshairRaycast();
  raycast();
  expect(resourceInspection.value).toMatchObject({ title: 'Iron', distance: 34 });
  expect(usePlayerStore().interactions.some((a) => a.text === 'Collect Iron')).toBe(false);
  // F still offers the local scanner sweep, never a remote pickup.
  expect(crosshair.interact('F')).toBe(true);
  expect(collect).not.toHaveBeenCalled();
  const wall = MeshBuilder.CreateBox('occluding-wall', { size: 4 }, scene);
  wall.position.z = 15;
  wall.computeWorldMatrix(true);
  raycast();
  expect(resourceInspection.value).toBeNull();
  wall.dispose();
  useInventoryStore().activeHotbarSlot = -1;
  raycast();
  expect(resourceInspection.value).toBeNull();
  scanner();
  resource.position.z = 51;
  resource.computeWorldMatrix(true);
  raycast();
  expect(resourceInspection.value).toBeNull();
});
it('lets the auger work through a survey flag without extending reach or bypassing walls', () => {
  useInventoryStore().items.push({
    ...new Tool('auger').serialize(),
    stackId: 'auger',
    position: { type: 'hotbar', index: 0 },
  });
  useInventoryStore().activeHotbarSlot = 0;
  const marker = MeshBuilder.CreateBox('flag', { size: 0.5 }, scene);
  marker.position.z = 5;
  marker.metadata = { oreBeacon: 'known' };
  marker.computeWorldMatrix(true);
  const terrain = MeshBuilder.CreateBox('pit-floor', { size: 1 }, scene);
  terrain.position.z = 7;
  terrain.metadata = { volumetricTerrain: true };
  terrain.computeWorldMatrix(true);
  const bore = vi.fn();
  crosshair.registerInteractionHandler({
    canInteract: (hit) => hit?.pickedMesh === terrain,
    getActions: () => [{ key: 'F', text: 'Bore', icon: 'auger' }],
    onInteract: bore,
  });
  const aim = () =>
    (crosshair as unknown as { performCrosshairRaycast(): void }).performCrosshairRaycast();
  aim();
  expect(usePlayerStore().interactions.some((a) => a.text === 'Bore')).toBe(true);
  expect(crosshair.interact('F')).toBe(true);
  expect(bore.mock.calls[0][0].pickedMesh).toBe(terrain);
  terrain.position.z = 14;
  terrain.computeWorldMatrix(true);
  aim();
  expect(usePlayerStore().interactions.some((a) => a.text === 'Bore')).toBe(false);
  terrain.position.z = 7;
  terrain.computeWorldMatrix(true);
  const wall = MeshBuilder.CreateBox('blocking-wall', { size: 1 }, scene);
  wall.position.z = 3;
  wall.computeWorldMatrix(true);
  aim();
  expect(usePlayerStore().interactions.some((a) => a.text === 'Bore')).toBe(false);
});
it('gives nearby flags live stock and surveyed depth without requiring a scanner', () => {
  const production = useProductionStore();
  production.data.ore = newOreState();
  production.data.ore.deposits.known = {
    id: 'known',
    itemId: 'iron_ore',
    center: { x: 0, y: -8, z: 0 },
    surfaceY: 0,
    radius: 3.5,
    capacity: 48,
    spent: 4,
    frame: 'raster',
  };
  const hit = pick({ oreBeacon: 'known' }, 12);
  expect(inspectResource(hit, false)).toMatchObject({
    title: 'Iron Ore survey flag',
    lines: ['44 / 48 units remaining', 'Vein 4.5–11.5 m below survey surface', expect.any(String)],
  });
  if (!hit.pickedMesh) throw Error('Expected marker');
  hit.pickedMesh.metadata.surveyFloorOffset = 6;
  expect(inspectResource(hit, false)?.lines[1]).toBe(
    'At vein level · extends 5.5 m below this floor'
  );
  hit.pickedMesh.metadata.surveyFloorOffset = 12;
  expect(inspectResource(hit, false)?.lines[1]).toBe('Vein 0.5–7.5 m above this floor');
  hit.pickedMesh.metadata.surveyFloorOffset = -1;
  expect(inspectResource(hit, false)?.lines[1]).toBe('Vein 5.5–12.5 m below this floor');
  production.data.ore.deposits.known.spent = 48;
  expect(inspectResource(hit, false)?.lines[0]).toBe('0 / 48 units remaining');
  hit.distance = 30;
  expect(inspectResource(hit, false)).toBeNull();
  expect(inspectResource(hit, true)).not.toBeNull();
  production.data.ore.deposits.known.frame = 'south';
  expect(inspectResource(hit, true)).toBeNull();
});
it('shows actual remaining subsurface water only after a paid survey record and updates as extractors consume it', () => {
  const hit = pick({ isTerrainChunk: true });
  const colony = useColonyStore(),
    production = useProductionStore();
  expect(inspectResource(hit, true)).toBeNull();
  if (!hit.pickedPoint) throw Error('Expected terrain point');
  const lens = colony.surveyWater(hit.pickedPoint);
  production.data.surveyEquipment = newSurveyEquipment();
  production.data.surveyEquipment.waterSignals['raster/' + lens.key] = {
    key: lens.key,
    frame: 'raster',
    x: 0,
    z: 0,
    left: lens.left,
  };
  expect(inspectResource(hit, false)).toBeNull();
  expect(inspectResource(hit, true)?.lines[0]).toBe(
    `${lens.left.toFixed(1)} / ${lens.capacity} L remaining`
  );
  colony.data.spent[lens.key] = lens.capacity;
  expect(inspectResource(hit, true)).toMatchObject({
    title: 'Depleted buried ice lens',
    lines: [`0.0 / ${lens.capacity} L remaining`, expect.any(String), expect.any(String)],
  });
  colony.data.waterFrameBroken = true;
  expect(inspectResource(hit, true)).toBeNull();
});

import '@/stores/terrainStore';
import { nextTick } from 'vue';
import { Tool } from '@/models/inventory/Tool';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import {
  FreeCamera,
  Mesh,
  MeshBuilder,
  Ray,
  NullEngine,
  Scene,
  StandardMaterial,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import { IronOre, SilicaOre } from '@/models/inventory/items';
import { createOreModel } from '@/models/inventory/OreModels';
import { createCraftedItem, CraftingRegistry } from '@/models/building/CraftingRecipe';
import { getItemIconById, getItemIconByName } from '@/models/inventory/ItemIconRegistry';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { useDroneLayersStore } from '@/stores/droneLayersStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { oreWeightsAtPoint } from '@/models/terrain/OrePresentation';
import { newOreState, type OreDeposit } from '@/models/terrain/UndergroundOre';
import { engineToOre } from '@/models/terrain/OreCoordinates';
import WorldManager from '@/models/terrain/WorldManager';
import {
  buildVolumePatch,
  previewVolumeCut,
  initVolumeKernel,
  clearVolumeKernelCache,
} from '@/models/terrain/VolumeKernel';
import type { VolumePatch } from '@/models/terrain/VolumeTypes';
import { buildTerrainMeshBuffers } from '@/models/terrain/HeightmapParser';
import { OrePresentationService } from '@/services/OrePresentationService';
import {
  createOreStorageContents,
  createOreRoverContents,
} from '@/services/OreContentsPresentation';
let engine: NullEngine, scene: Scene, origin: Vector3;
beforeAll(async () => {
  await initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')));
});
beforeEach(() => {
  setActivePinia(createPinia());
  origin = WorldManager.getGlobalPlayerPosition();
  engine = new NullEngine();
  scene = new Scene(engine);
  globalThis.scene = scene;
});
afterEach(() => {
  clearVolumeKernelCache();
  WorldManager.setGlobalPlayerPosition(origin);
  scene.dispose();
  engine.dispose();
});
function deposit(itemId: 'iron_ore' | 'silica_ore' = 'iron_ore', x = 0): OreDeposit {
  return {
    id: 'known-' + itemId,
    itemId,
    center: { x: engineToOre({ x, y: 2, z: 0 }).x, y: 2, z: engineToOre({ x, y: 2, z: 0 }).z },
    surfaceY: 10,
    radius: 3.5,
    capacity: 48,
    spent: 0,
    frame: 'raster',
  };
}
it('serializes distinct raw resources and restores them through the existing inventory class factory', () => {
  for (const resource of [new IronOre(7), new SilicaOre(9)]) {
    const serialized = resource.serialize(),
      restored = useInventoryStore().createItemClassFromId(resource.id, resource.quantity)!;
    expect(restored.serialize()).toEqual(serialized);
    expect(resource.maxStackSize).toBe(30);
    expect(serialized.iconPath).toBe(getItemIconById(resource.id));
    expect(resource.getCategory()).toBe('Raw Ores');
    expect(createCraftedItem(resource.id as 'iron_ore' | 'silica_ore', resource.quantity)).toEqual(
      serialized
    );
  }
  expect(getItemIconByName('Iron Ore')).not.toBe(getItemIconById('iron'));
  expect(getItemIconByName('Silica Ore')).not.toBe(getItemIconById('silicon'));
});
it('refines two raw ore units into one construction material while retaining costly wet-regolith fallback recipes', () => {
  expect(CraftingRegistry.getById('refine_iron_ore')).toMatchObject({
    inputs: { 'Iron Ore': 2 },
    outputItemId: 'iron',
    outputQuantity: 1,
  });
  expect(CraftingRegistry.getById('refine_silica_ore')).toMatchObject({
    inputs: { 'Silica Ore': 2 },
    outputItemId: 'silicon',
    outputQuantity: 1,
  });
  expect(CraftingRegistry.getById('refine_iron')?.inputs).toEqual({ Regolith: 15, Water: 1 });
  expect(CraftingRegistry.getById('refine_silicon')?.inputs).toEqual({ Regolith: 15, Water: 1 });
});
it('uses bounded grounded rock and quartz geometry rather than refined ingots', () => {
  const totals = [];
  for (const id of ['iron_ore', 'silica_ore'] as const) {
    const root = createOreModel(id, 'bounds-' + id, scene),
      meshes = root.getChildMeshes();
    expect(meshes.length).toBeLessThanOrEqual(3);
    let bottom = Infinity,
      top = -Infinity,
      width = 0;
    for (const mesh of meshes) {
      mesh.computeWorldMatrix(true);
      const b = mesh.getBoundingInfo().boundingBox;
      bottom = Math.min(bottom, b.minimumWorld.y);
      top = Math.max(top, b.maximumWorld.y);
      width = Math.max(width, Math.abs(b.minimumWorld.x), Math.abs(b.maximumWorld.x));
      expect(mesh.isPickable).toBe(false);
    }
    expect(bottom).toBeCloseTo(0, 6);
    expect(top).toBeGreaterThan(0.6);
    expect(top).toBeLessThan(1.6);
    expect(width).toBeLessThan(0.9);
    totals.push(
      JSON.stringify(meshes.flatMap((m) => Array.from(m.getVerticesData('position') ?? [])))
    );
  }
  expect(totals[0]).not.toEqual(totals[1]);
});
it('confines smooth exposed-face weights to finite unspent deposit bounds', () => {
  const d = deposit();
  expect(oreWeightsAtPoint([d], d.center)).toEqual([1, 0]);
  expect(oreWeightsAtPoint([d], { ...d.center, x: d.center.x + d.radius })).toEqual([0, 0]);
  const edge = oreWeightsAtPoint([d], { ...d.center, x: d.center.x + d.radius - 0.2 })[0];
  expect(edge).toBeGreaterThan(0);
  expect(edge).toBeLessThan(1);
  expect(oreWeightsAtPoint([{ ...d, spent: 48 }], d.center)).toEqual([0, 0]);
});
it('removes pickable flags as soon as the scanner and drone are both inactive', async () => {
  const { service, d, production } = floorSurvey();
  const ground = MeshBuilder.CreateGround('native', { width: 100, height: 100 }, scene);
  ground.position.y = 10;
  ground.metadata = { isTerrainChunk: true };
  ground.computeWorldMatrix(true);
  const stake = () => scene.getTransformNodeByName('ore-survey:' + d.id);
  service.refresh();
  expect(stake()).not.toBeNull();
  const inventory = useInventoryStore();
  inventory.items.push({
    ...new Tool('scanner').serialize(),
    stackId: 'scanner',
    position: { type: 'hotbar', index: 0 },
  });
  inventory.activeHotbarSlot = 0;
  const layers = useDroneLayersStore();
  layers.deposits = false;
  await nextTick();
  expect(stake()).toBeNull();
  expect(scene.meshes.some((m) => m.metadata?.oreBeacon)).toBe(false);
  layers.deposits = true;
  await nextTick();
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(stake()).not.toBeNull();
  inventory.activeHotbarSlot = -1;
  useBuildingStore().worldBuild = null;
  await nextTick();
  expect(stake()).toBeNull();
  expect(scene.meshes.some((m) => m.metadata?.oreBeacon)).toBe(false);
  inventory.activeHotbarSlot = 0;
  await nextTick();
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(stake()).not.toBeNull();
  inventory.activeHotbarSlot = 1;
  await nextTick();
  expect(stake()).toBeNull();
  service.refresh();
  expect(stake()).toBeNull();
  expect(production.data.ore?.deposits[d.id].spent).toBe(0);
  service.dispose();
});

it('tints actual CSG faces, grounds only known survey stakes, and preserves authority across rebase and depletion', () => {
  useBuildingStore().worldBuild = { focusId: '' };
  const production = useProductionStore();
  production.ready = true;
  production.data.ore = newOreState();
  const d = deposit();
  production.data.ore.deposits[d.id] = d;
  const inactive = { ...deposit('silica_ore'), id: 'inactive-chart', frame: 'south' as const };
  production.data.ore.deposits[inactive.id] = inactive;
  const ground = MeshBuilder.CreateGround('native', { width: 100, height: 100 }, scene);
  ground.position.y = 10;
  ground.metadata = { isTerrainChunk: true };
  ground.computeWorldMatrix(true);
  const wall = MeshBuilder.CreateGround('cut-wall', { width: 2, height: 2 }, scene);
  wall.position.y = 2;
  wall.metadata = { volumetricTerrain: true };
  const service = new OrePresentationService(scene),
    before = JSON.stringify(production.data);
  service.refresh();
  expect(wall.getVerticesData('tbOreWeights')?.some((n) => n > 0)).toBe(true);
  expect(ground.getVerticesData('tbOreWeights')).toBeNull();
  const stake = scene.getTransformNodeByName('ore-survey:' + d.id)!;
  expect(stake.position.y).toBeCloseTo(10);
  expect(stake.getChildMeshes().every((m) => m.isPickable && m.metadata?.oreBeacon === d.id)).toBe(
    true
  );
  expect(scene.getTransformNodeByName('ore-survey:inactive-chart')).toBeNull();
  WorldManager.setGlobalPlayerPosition(origin.add(new Vector3(16, 0, 0)));
  ground.position.x = -16;
  ground.computeWorldMatrix(true);
  wall.position.x = -16;
  service.refresh();
  expect(scene.getTransformNodeByName('ore-survey:' + d.id)?.position.x).toBeCloseTo(-16);
  expect(wall.getVerticesData('tbOreWeights')?.some((n) => n > 0)).toBe(true);
  expect(JSON.stringify(production.data)).toBe(before);
  ground.setEnabled(false);
  service.refresh();
  expect(scene.getTransformNodeByName('ore-survey:' + d.id)?.position.y).toBeCloseTo(2);
  wall.setEnabled(false);
  service.refresh();
  expect(scene.getTransformNodeByName('ore-survey:' + d.id)).toBeNull();
  ground.setEnabled(true);
  service.refresh();
  const ore = production.data.ore;
  if (!ore) throw Error('Survey authority disappeared');
  ore.deposits[d.id].spent = 48;
  service.refresh();
  expect(scene.getTransformNodeByName('ore-survey:' + d.id)).toBeNull();
  expect(wall.getVerticesData('tbOreWeights')?.every((n) => n === 0)).toBe(true);
  service.dispose();
});
it('shows exact storage counts in attached windows and one model per real rover cargo unit', () => {
  const parent = new TransformNode('posed-storage', scene);
  parent.position.set(12, 5, 13);
  parent.rotation.y = 0.7;
  parent.computeWorldMatrix(true);
  const storage = createOreStorageContents(parent, { iron_ore: 25, silica_ore: 3 });
  expect(storage.metadata.quantities).toEqual({ iron_ore: 25, silica_ore: 3 });
  const inspection = scene.getTransformNodeByName(
    'posed-storage_ore_contents_iron_ore_inspection'
  )!;
  inspection.computeWorldMatrix(true);
  const expected = Vector3.TransformCoordinates(
    new Vector3(-0.85, 0, 1.08),
    parent.getWorldMatrix()
  );
  expect(Vector3.Distance(inspection.getAbsolutePosition(), expected)).toBeLessThan(0.0001);
  expect(
    storage
      .getChildMeshes()
      .filter((m) => m.metadata?.oreCount)
      .map((m) => m.metadata.oreCount)
      .sort((a, b) => a - b)
  ).toEqual([3, 25]);
  const cargo = createOreRoverContents(parent, 'silica_ore', 3)!;
  expect(cargo.getChildren().filter((n) => n.metadata?.oreItemId === 'silica_ore')).toHaveLength(3);
  expect(cargo.metadata.quantity).toBe(3);
  expect(createOreRoverContents(parent, 'iron', 3)).toBeUndefined();
});
it('removes content displays after stock empties or a building streams out', () => {
  const production = useProductionStore(),
    buildings = useBuildingStore();
  production.ready = true;
  buildings.placedBuildings = [
    {
      id: 'ore-storage',
      blueprintId: 'storage_depot_01',
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'ore-test',
    },
  ];
  production.data.units['ore-storage'] = {
    stock: { iron_ore: 2 },
    batches: 0,
    progress: 0,
    condition: 100,
  };
  new TransformNode('placed_ore-storage_root', scene);
  const service = new OrePresentationService(scene);
  service.refresh();
  expect(scene.getTransformNodeByName('placed_ore-storage_root_ore_contents')).not.toBeNull();
  production.data.units['ore-storage'].stock = {};
  service.refresh();
  expect(scene.getTransformNodeByName('placed_ore-storage_root_ore_contents')).toBeNull();
  production.data.units['ore-storage'].stock = { silica_ore: 4 };
  service.refresh();
  buildings.placedBuildings = [];
  service.refresh();
  expect(scene.getTransformNodeByName('placed_ore-storage_root_ore_contents')).toBeNull();
  service.dispose();
});

it('renders raw ore drops and serializes pickup across all rock submeshes without substituting refined stock', async () => {
  const { default: WorldDropService } = await import('@/services/WorldDropService');
  const { default: crosshair } = await import('@/services/CrosshairService');
  const root = WorldDropService.spawnOreDrop(scene, Vector3.Zero(), 'silica_ore', 2)!;
  const meshes = root.getChildMeshes();
  expect(meshes.length).toBeGreaterThan(1);
  expect(meshes.every((m) => m.metadata === meshes[0].metadata)).toBe(true);
  const first = {
      pickedMesh: meshes[0],
      pickedPoint: meshes[0].getAbsolutePosition().clone(),
    } as any,
    second = { pickedMesh: meshes[1], pickedPoint: meshes[1].getAbsolutePosition().clone() } as any;
  const handler = (crosshair as any).interactionHandlers.find((h: any) => h.canInteract(first));
  expect(handler.getInteractionText(first)[0]).toBe('Pick up Silica Ore (x2)');
  const credits: string[] = [];
  const report = vi.fn();
  const grant = vi
    .spyOn(useInventoryStore(), 'addItem')
    .mockImplementation(async (_player, item) => {
      await Promise.resolve();
      credits.push(item.id);
      return 1;
    });
  try {
    await Promise.all([
      handler.onInteract(first, 'F', report),
      handler.onInteract(second, 'F', report),
    ]);
    expect(credits).toEqual(['silica_ore', 'silica_ore']);
    expect(report).toHaveBeenCalledExactlyOnceWith([{ itemId: 'silica_ore', delta: 2 }]);
    expect(root.isDisposed()).toBe(true);
  } finally {
    grant.mockRestore();
  }
});

it('reports only the accepted part of a loose ore pickup, preserving the unaccepted remainder', async () => {
  const { default: WorldDropService } = await import('@/services/WorldDropService');
  const { default: crosshair } = await import('@/services/CrosshairService');
  const root = WorldDropService.spawnOreDrop(scene, Vector3.Zero(), 'iron_ore', 5);
  if (!root) throw Error('Expected a loose ore fixture');
  const mesh = root.getChildMeshes()[0],
    hit = { pickedMesh: mesh, pickedPoint: mesh.getAbsolutePosition().clone() } as any;
  const handler = (crosshair as any).interactionHandlers.find((h: any) => h.canInteract(hit));
  const report = vi.fn();
  const grant = vi
    .spyOn(useInventoryStore(), 'addItem')
    .mockResolvedValueOnce(1)
    .mockResolvedValueOnce(1)
    .mockResolvedValue(0);
  try {
    await handler.onInteract(hit, 'F', report);
    expect(report).toHaveBeenCalledExactlyOnceWith([{ itemId: 'iron_ore', delta: 2 }]);
    expect(mesh.metadata.quantity).toBe(3);
    expect(root.isDisposed()).toBe(false);
  } finally {
    grant.mockRestore();
  }
});

it('follows Terr-A100m from a fixed origin, culls origin displays, and survives walking and rebase without changing authority', () => {
  useBuildingStore().worldBuild = { focusId: '' };
  const production = useProductionStore(),
    buildings = useBuildingStore();
  production.ready = true;
  usePlayerStore().setPlayerId('range-observer');
  const foot = MeshBuilder.CreateBox('playerFoot_range-observer', { size: 0.2 }, scene);
  foot.position.set(100, 10, 0);
  const ground = MeshBuilder.CreateGround('range-native', { width: 300, height: 100 }, scene);
  ground.position.y = 10;
  ground.metadata = { isTerrainChunk: true };
  ground.computeWorldMatrix(true);
  const near = { ...deposit('iron_ore', 100), id: 'near-vein' },
    far = { ...deposit('silica_ore', 0), id: 'origin-vein' };
  production.data.ore = newOreState();
  production.data.ore.deposits[near.id] = near;
  production.data.ore.deposits[far.id] = far;
  const makeStorage = (id: string, x: number) => {
    buildings.placedBuildings.push({
      id,
      blueprintId: 'storage_depot_01',
      position: { x, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'range-observer',
    });
    production.data.units[id] = { stock: { iron_ore: 2 }, batches: 0, progress: 0, condition: 100 };
    const root = new TransformNode(`placed_${id}_root`, scene);
    root.position.x = x;
    return root;
  };
  const nearStore = makeStorage('near-store', 100),
    originStore = makeStorage('origin-store', 0),
    before = JSON.stringify(production.data),
    service = new OrePresentationService(scene);
  service.refresh();
  expect(scene.getTransformNodeByName('placed_near-store_root_ore_contents')).not.toBeNull();
  expect(scene.getTransformNodeByName('placed_origin-store_root_ore_contents')).toBeNull();
  expect(scene.getTransformNodeByName('ore-survey:near-vein')).not.toBeNull();
  expect(scene.getTransformNodeByName('ore-survey:origin-vein')).toBeNull();
  expect(WorldManager.getGlobalPlayerPosition().asArray()).toEqual(origin.asArray());
  foot.position.x = 0;
  service.refresh();
  expect(scene.getTransformNodeByName('placed_origin-store_root_ore_contents')).not.toBeNull();
  expect(scene.getTransformNodeByName('placed_near-store_root_ore_contents')).toBeNull();
  expect(scene.getTransformNodeByName('ore-survey:origin-vein')).not.toBeNull();
  expect(scene.getTransformNodeByName('ore-survey:near-vein')).toBeNull();
  WorldManager.setGlobalPlayerPosition(origin.add(new Vector3(16, 0, 0)));
  foot.position.x = -16;
  originStore.position.x = -16;
  nearStore.position.x = 84;
  ground.position.x = -16;
  ground.computeWorldMatrix(true);
  service.refresh();
  expect(scene.getTransformNodeByName('placed_origin-store_root_ore_contents')).not.toBeNull();
  expect(scene.getTransformNodeByName('ore-survey:origin-vein')?.position.x).toBeCloseTo(-16);
  foot.position.x = 84;
  service.refresh();
  expect(scene.getTransformNodeByName('placed_near-store_root_ore_contents')).not.toBeNull();
  expect(scene.getTransformNodeByName('ore-survey:near-vein')?.position.x).toBeCloseTo(84);
  expect(JSON.stringify(production.data)).toBe(before);
  service.dispose();
});
it('uses the actual camera when Terr-A is absent and the origin only for camera-free fixtures', () => {
  useBuildingStore().worldBuild = { focusId: '' };
  const production = useProductionStore(),
    buildings = useBuildingStore();
  production.ready = true;
  buildings.placedBuildings = [
    {
      id: 'camera-store',
      blueprintId: 'storage_depot_01',
      position: { x: 100, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'camera-fixture',
    },
  ];
  production.data.units['camera-store'] = {
    stock: { silica_ore: 2 },
    batches: 0,
    progress: 0,
    condition: 100,
  };
  const root = new TransformNode('placed_camera-store_root', scene);
  root.position.x = 100;
  const camera = new FreeCamera('ore-observer-camera', new Vector3(100, 10, 0), scene);
  scene.activeCamera = camera;
  const service = new OrePresentationService(scene);
  service.refresh();
  expect(scene.getTransformNodeByName('placed_camera-store_root_ore_contents')).not.toBeNull();
  scene.activeCamera = null;
  service.refresh();
  expect(scene.getTransformNodeByName('placed_camera-store_root_ore_contents')).toBeNull();
  service.dispose();
});

function floorSurvey() {
  useBuildingStore().worldBuild = { focusId: '' };
  WorldManager.setGlobalPlayerPosition(new Vector3(0, 0, 4608));
  const production = useProductionStore();
  production.ready = true;
  production.data.ore = newOreState();
  const d = { ...deposit('iron_ore', 4), center: { x: 4, y: 2, z: 4612 } };
  production.data.ore.deposits[d.id] = d;
  return { production, d, service: new OrePresentationService(scene) };
}
function terrainVolume(patch: VolumePatch) {
  const geometry = buildVolumePatch(patch);
  const data = new VertexData();
  data.positions = geometry.positions;
  data.indices = geometry.indices;
  const normals: number[] = [];
  VertexData.ComputeNormals(geometry.positions, geometry.indices, normals);
  data.normals = normals;
  const mesh = new Mesh('real-survey-CSG-floor', scene);
  data.applyToMesh(mesh);
  mesh.position.set(patch.origin.x, patch.origin.y, patch.origin.z);
  mesh.metadata = { volumetricTerrain: true };
  mesh.computeWorldMatrix(true);
  return mesh;
}
it('keeps a surveyed flag on the real CSG pit floor as the surface is augered down, including origin rebases', () => {
  const { production, d, service } = floorSurvey();
  let patch: VolumePatch = {
    key: 'survey-pit',
    origin: { x: 0, y: -22, z: 0 },
    width: 8,
    depth: 8,
    nx: 9,
    nz: 9,
    heights: Array(81).fill(10),
    cuts: [],
  };
  let ground = terrainVolume(patch);
  const before = JSON.stringify(production.data);
  service.refresh();
  const stake = scene.getTransformNodeByName('ore-survey:' + d.id);
  if (!stake) throw Error('Missing original survey flag');
  expect(stake.position.y).toBeCloseTo(10);
  for (const [ordinal, y] of [9, 7].entries()) {
    patch = previewVolumeCut(patch, {
      id: 'auger-' + ordinal,
      center: { x: 4, y, z: 4 },
      radius: 2,
    }).updatedPatch;
    ground.dispose();
    ground = terrainVolume(patch);
    service.refresh();
    expect(scene.getTransformNodeByName('ore-survey:' + d.id)).toBe(stake);
    expect(stake.position.y).toBeCloseTo(y - 2);
    expect(stake.metadata.surveyFloorOffset).toBeCloseTo(10 - (y - 2));
    expect(
      stake
        .getChildMeshes()
        .every(
          (mesh) =>
            mesh.isPickable && Math.abs(mesh.metadata.surveyFloorOffset - (10 - (y - 2))) < 1e-4
        )
    ).toBe(true);
    stake.computeWorldMatrix(true);
    for (const mesh of stake.getChildMeshes()) mesh.computeWorldMatrix(true);
    const hit = scene.pickWithRay(
      new Ray(new Vector3(4.1, y - 1.24, 1), Vector3.Forward(), 6),
      (mesh) => !!mesh.metadata?.oreBeacon
    );
    expect(hit?.pickedMesh?.metadata.oreBeacon).toBe(d.id);
  }
  WorldManager.setGlobalPlayerPosition(new Vector3(16, 0, 4608));
  ground.position.x -= 16;
  ground.computeWorldMatrix(true);
  service.refresh();
  expect(stake.position.x).toBeCloseTo(-12);
  expect(stake.position.y).toBeCloseTo(5);
  expect(JSON.stringify(production.data)).toBe(before);
  const ore = production.data.ore;
  if (!ore) throw Error('Survey authority disappeared');
  ore.deposits[d.id].spent = 48;
  service.refresh();
  expect(scene.getTransformNodeByName('ore-survey:' + d.id)).toBeNull();
  service.dispose();
});
it('keeps the marker above an intact closed CSG cavity instead of dropping it through the roof', () => {
  const { d, service } = floorSurvey();
  const patch: VolumePatch = {
    key: 'closed-cavity',
    origin: { x: 0, y: -22, z: 0 },
    width: 8,
    depth: 8,
    nx: 9,
    nz: 9,
    heights: Array(81).fill(10),
    cuts: [],
  };
  terrainVolume(
    previewVolumeCut(patch, { id: 'enclosed', center: { x: 4, y: 6, z: 4 }, radius: 2 })
      .updatedPatch
  );
  service.refresh();
  const stake = scene.getTransformNodeByName('ore-survey:' + d.id);
  expect(stake?.position.y).toBeCloseTo(10);
  expect(stake?.metadata.surveyFloorOffset).toBeCloseTo(0);
  service.dispose();
});
it('rejects ceilings and unloaded/hidden floors, then restores the flag when upward-facing ground returns', () => {
  const { d, service } = floorSurvey();
  const ceiling = MeshBuilder.CreateGround('cavity-underside', { width: 8, height: 8 }, scene);
  ceiling.position.set(4, 7, 4);
  ceiling.rotation.x = Math.PI;
  ceiling.metadata = { volumetricTerrain: true };
  ceiling.computeWorldMatrix(true);
  const floor = MeshBuilder.CreateGround('visible-pit-floor', { width: 8, height: 8 }, scene);
  floor.position.set(4, 4, 4);
  floor.metadata = { volumetricTerrain: true };
  floor.computeWorldMatrix(true);
  service.refresh();
  expect(scene.getTransformNodeByName('ore-survey:' + d.id)).toBeNull();
  ceiling.setEnabled(false);
  service.refresh();
  expect(scene.getTransformNodeByName('ore-survey:' + d.id)?.position.y).toBeCloseTo(4);
  floor.isVisible = false;
  service.refresh();
  expect(scene.getTransformNodeByName('ore-survey:' + d.id)).toBeNull();
  floor.isVisible = true;
  floor.visibility = 0;
  service.refresh();
  expect(scene.getTransformNodeByName('ore-survey:' + d.id)).toBeNull();
  floor.visibility = 1;
  floor.rotation.z = 0.4;
  floor.computeWorldMatrix(true);
  service.refresh();
  expect(scene.getTransformNodeByName('ore-survey:' + d.id)?.position.y).toBeCloseTo(4);
  service.dispose();
});

it('follows the pit floor through a masked native top instead of the saved uncut surface', () => {
  const { d, service } = floorSurvey();
  const buffers = buildTerrainMeshBuffers({
    heightmapData: new Float32Array(9),
    chunkX: 0,
    chunkY: 0,
    chunkSize: 8,
    resolution: 3,
    heightScale: 1,
  });
  for (let i = 0; i < buffers.positions.length; i += 3)
    buffers.positions[i + 1] = i < 27 ? 10 : -22;
  const original = Array.from(buffers.indices);
  const topLength = 24;
  const data = new VertexData();
  data.positions = buffers.positions;
  data.indices = original.slice(topLength);
  const normals: number[] = [];
  VertexData.ComputeNormals(data.positions, data.indices, normals);
  data.normals = normals;
  const native = new Mesh('masked-native-grid', scene);
  data.applyToMesh(native);
  native.material = new StandardMaterial('masked-native-material', scene);
  const faceMap = new Int32Array(original.length / 3).fill(-1);
  for (let face = topLength / 3; face < faceMap.length; face++)
    faceMap[face] = face - topLength / 3;
  native.metadata = {
    isTerrainChunk: true,
    volumeSourceIndices: original,
    volumeFaceMap: faceMap,
    terrainChunk: { getResolution: () => 3, getMutablePositions: () => buffers.positions },
  };
  native.computeWorldMatrix(true);
  const patch: VolumePatch = {
    key: 'pit-below-native-mask',
    origin: { x: 0, y: -22, z: 0 },
    width: 8,
    depth: 8,
    nx: 9,
    nz: 9,
    heights: Array(81).fill(10),
    cuts: [],
  };
  terrainVolume(
    previewVolumeCut(patch, { id: 'open', center: { x: 4, y: 9, z: 4 }, radius: 2 }).updatedPatch
  );
  service.refresh();
  expect(scene.getTransformNodeByName('ore-survey:' + d.id)?.position.y).toBeCloseTo(7);
  expect(
    scene.getTransformNodeByName('ore-survey:' + d.id)?.metadata.surveyFloorOffset
  ).toBeCloseTo(3);
  service.dispose();
});

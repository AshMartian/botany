import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  FreeCamera,
  MeshBuilder,
  NullEngine,
  Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { IronOre, SilicaOre } from '@/models/inventory/items';
import { createOreModel } from '@/models/inventory/OreModels';
import { createCraftedItem, CraftingRegistry } from '@/models/building/CraftingRecipe';
import { getItemIconById, getItemIconByName } from '@/models/inventory/ItemIconRegistry';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { oreWeightsAtPoint } from '@/models/terrain/OrePresentation';
import { newOreState, type OreDeposit } from '@/models/terrain/UndergroundOre';
import { engineToOre } from '@/models/terrain/OreCoordinates';
import WorldManager from '@/models/terrain/WorldManager';
import { OrePresentationService } from '@/services/OrePresentationService';
import {
  createOreStorageContents,
  createOreRoverContents,
} from '@/services/OreContentsPresentation';
let engine: NullEngine, scene: Scene, origin: Vector3;
beforeEach(() => {
  setActivePinia(createPinia());
  origin = WorldManager.getGlobalPlayerPosition();
  engine = new NullEngine();
  scene = new Scene(engine);
  globalThis.scene = scene;
});
afterEach(() => {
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
it('tints actual CSG faces, grounds only known survey stakes, and preserves authority across rebase and depletion', () => {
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
  expect(stake.getChildMeshes().every((m) => m.isPickable && m.metadata?.oreBeacon === d.id)).toBe(true);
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
  expect(scene.getTransformNodeByName('ore-survey:' + d.id)).toBeNull();
  ground.setEnabled(true);
  service.refresh();
  production.data.ore.deposits[d.id].spent = 48;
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
  const first = { pickedMesh: meshes[0] } as any,
    second = { pickedMesh: meshes[1] } as any;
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
    hit = { pickedMesh: mesh } as any;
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

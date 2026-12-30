import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  AssetContainer,
  MeshBuilder,
  NullEngine,
  Quaternion,
  Scene,
  StandardMaterial,
  Vector3,
} from '@babylonjs/core';
import { DOME } from '@/models/biology/Biosphere';
import { mushroomForm } from '@/models/biology/DomeProfile';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import Prefabs from '@/models/scene/Prefabs';
import BuildingSpawnService from '@/services/BuildingSpawnService';

let scene: Scene;
let engine: NullEngine;
beforeEach(() => {
  setActivePinia(createPinia());
  engine = new NullEngine();
  scene = new Scene(engine);
  globalThis.scene = scene;
});
afterEach(() => {
  vi.restoreAllMocks();
  scene.dispose();
  engine.dispose();
});
function site(blueprintId: string, id = blueprintId): PlacedBuildingData {
  return {
    id,
    blueprintId,
    position: { x: 5, y: 40, z: 7 },
    rotation: Quaternion.FromEulerAngles(0, 0.7, 0),
    placedByPlayerId: 'model-test',
    anchorVersion: 2,
  } as PlacedBuildingData;
}
function bottom(id: string) {
  const meshes = scene.meshes.filter(
    (m) => m.metadata?.buildingId === id && m.getTotalVertices() > 0
  );
  expect(meshes.length).toBeGreaterThan(0);
  return Math.min(
    ...meshes.map((m) => {
      m.computeWorldMatrix(true);
      return m.getBoundingInfo().boundingBox.minimumWorld.y;
    })
  );
}
it('grounds every procedural structure at its saved support surface, including rotated structures', async () => {
  vi.spyOn(Prefabs, 'loadAssetContainer').mockResolvedValue(null);
  const store = useBuildingStore();
  for (const bp of BuildRegistry.getAllBlueprints()) {
    const data = site(bp.id);
    await BuildingSpawnService.spawnSingleBuilding(scene, store, data);
    // Only the initial fruiting body sits partly underground. The roots and
    // the level building anchor stay on the same surface as every other site.
    if (bp.id === DOME) {
      const fan = scene.meshes.find(
        (m) => m.metadata?.buildingId === data.id && m.name.endsWith('_fan_tissue')
      );
      expect(fan?.computeWorldMatrix(true).getTranslation().y).toBeCloseTo(40, 4);
      expect(fan?.getBoundingInfo().boundingBox.minimumWorld.y).toBeCloseTo(40, 4);
      expect(bottom(data.id)).toBeCloseTo(40 - mushroomForm(0).depth, 4);
    } else expect(bottom(data.id), bp.id).toBeCloseTo(40, 4);
  }
});
it('grounds all prefab roots and keeps the cached materials intact after dismantling', async () => {
  const container = new AssetContainer(scene);
  const material = new StandardMaterial('cached', scene);
  let sourceDisposed = false;
  material.onDisposeObservable.add(() => {
    sourceDisposed = true;
  });
  for (const x of [-1, 1]) {
    const mesh = MeshBuilder.CreateBox(`source-${x}`, { size: 2 }, scene);
    mesh.position.set(x, -0.5, 0);
    mesh.material = material;
    container.meshes.push(mesh);
    container.rootNodes.push(mesh);
  }
  container.materials.push(material);
  container.removeAllFromScene();
  vi.spyOn(Prefabs, 'loadAssetContainer').mockResolvedValue(container);
  const store = useBuildingStore();
  await BuildingSpawnService.spawnSingleBuilding(scene, store, site('replicator_01', 'first'));
  expect(bottom('first')).toBeCloseTo(40, 4);
  expect(
    scene.meshes.filter((m) => m.metadata?.buildingId === 'first' && m.getTotalVertices() > 0)
  ).toHaveLength(2);
  BuildingSpawnService.despawnSingleBuilding(scene, 'first');
  expect(sourceDisposed).toBe(false);
  await BuildingSpawnService.spawnSingleBuilding(scene, store, site('replicator_01', 'second'));
  expect(bottom('second')).toBeCloseTo(40, 4);
});
it('does not leave a model behind if its building is dismantled during loading', async () => {
  let complete!: (value: AssetContainer | null) => void;
  vi.spyOn(Prefabs, 'loadAssetContainer').mockReturnValue(
    new Promise((resolve) => {
      complete = resolve;
    })
  );
  const store = useBuildingStore(),
    data = site('replicator_01', 'cancelled');
  store.placedBuildings.push(data);
  const pending = BuildingSpawnService.spawnSingleBuilding(scene, store, data);
  BuildingSpawnService.despawnSingleBuilding(scene, data.id);
  store.placedBuildings = [];
  complete(null);
  await pending;
  expect(scene.meshes.some((m) => m.metadata?.buildingId === data.id)).toBe(false);
});

it('loads the real Replicator geometry for the first preview, placement and save restoration', async () => {
  const { readFileSync } = await import('node:fs');
  const { LoadAssetContainerAsync } = await import('@babylonjs/core');
  await import('@babylonjs/loaders/glTF');
  const { default: BuildingPlacementService } = await import('@/services/BuildingPlacementService');
  const { useInventoryStore } = await import('@/stores/inventoryStore');
  const { Regolith } = await import('@/models/inventory/items');
  const { nextTick } = await import('vue');
  const bytes = new Uint8Array(
    readFileSync('public/resources/graphics/prefabs/building/replicator.glb')
  );
  const container = await LoadAssetContainerAsync(bytes, scene, {
    pluginExtension: '.glb',
    pluginOptions: { gltf: { skipMaterials: true } },
  });
  vi.spyOn(Prefabs, 'loadAssetContainer').mockResolvedValue(container);
  const build = useBuildingStore();
  useInventoryStore().setItems([
    {
      ...new Regolith(3).serialize(),
      stackId: 'model-feedstock',
      position: { type: 'inventory', index: 0 },
    },
  ]);
  const service = new BuildingPlacementService(scene);
  try {
    build.selectBlueprintToBuild('replicator_01');
    await nextTick();
    await vi.waitFor(() => expect(service.getGhostMesh()).not.toBeNull());
    const ghost = service.getGhostMesh()!;
    expect(ghost.metadata.modelSource).toBe('prefab');
    const vertices = ghost.getChildMeshes().reduce((n, mesh) => n + mesh.getTotalVertices(), 0);
    expect(vertices).toBeGreaterThan(1000);
    build.cancelPlacement();
    await nextTick();
    const data = site('replicator_01', 'real-glb');
    build.placedBuildings.push(data);
    await BuildingSpawnService.spawnSingleBuilding(scene, build, data);
    expect(bottom(data.id)).toBeCloseTo(40, 4);
    expect(
      scene.meshes
        .filter((m) => m.metadata?.buildingId === data.id)
        .reduce((n, m) => n + m.getTotalVertices(), 0)
    ).toBe(vertices);
    BuildingSpawnService.despawnSingleBuilding(scene, data.id);
    await BuildingSpawnService.spawnPlacedBuildings(scene, build);
    expect(bottom(data.id)).toBeCloseTo(40, 4);
  } finally {
    service.dispose();
  }
});
it('repairs legacy pivot saves when their supporting terrain streams in, without moving modern anchors', async () => {
  vi.spyOn(Prefabs, 'loadAssetContainer').mockResolvedValue(null);
  const store = useBuildingStore(),
    old = site('replicator_01', 'legacy'),
    modern = site('water_tank_01', 'modern');
  delete old.anchorVersion;
  old.position.y = 40.7;
  store.placedBuildings.push(old, modern);
  vi.spyOn(store, 'saveIrrigation').mockResolvedValue(undefined);
  await BuildingSpawnService.spawnPlacedBuildings(scene, store);
  const previousTerrain = window.terrainManager;
  window.terrainManager = { sampleHeightAtEngine: () => ({ y: 35, chunkId: '0_0' }) } as any;
  try {
    BuildingSpawnService.reconcileLegacyAnchors();
    expect(bottom('legacy')).toBeCloseTo(35, 4);
    expect(bottom('modern')).toBeCloseTo(40, 4);
    expect(store.placedBuildings[0].anchorVersion).toBe(2);
  } finally {
    window.terrainManager = previousTerrain;
  }
});
it('repairs a legacy foundation and its module together even when saves list the module first', async () => {
  vi.spyOn(Prefabs, 'loadAssetContainer').mockResolvedValue(null);
  const store = useBuildingStore(),
    module = site('replicator_01', 'module'),
    pad = site('terrain_pad_01', 'pad');
  delete module.anchorVersion;
  delete pad.anchorVersion;
  module.foundationId = pad.id;
  store.placedBuildings.push(module, pad);
  vi.spyOn(store, 'saveIrrigation').mockResolvedValue(undefined);
  await BuildingSpawnService.spawnPlacedBuildings(scene, store);
  const previousTerrain = window.terrainManager;
  window.terrainManager = { sampleHeightAtEngine: () => ({ y: 35, chunkId: '0_0' }) } as any;
  try {
    BuildingSpawnService.reconcileLegacyAnchors();
    expect(bottom('pad')).toBeCloseTo(35, 4);
    expect(bottom('module')).toBeCloseTo(35.32, 4);
  } finally {
    window.terrainManager = previousTerrain;
  }
});
it('quotes enough foundation area for every ground-contact vertex in the procedural catalog', async () => {
  const { createBuildingModel } = await import('@/models/building/BuildingModel');
  vi.spyOn(Prefabs, 'loadAssetContainer').mockResolvedValue(null);
  for (const blueprint of BuildRegistry.getAllBlueprints()) {
    const root = await createBuildingModel(blueprint, 'support-footprint', scene);
    let contactRadius = 0;
    for (const mesh of root.getChildMeshes()) {
      const positions = mesh.getVerticesData('position') || [];
      const matrix = mesh.computeWorldMatrix(true);
      for (let i = 0; i < positions.length; i += 3) {
        const vertex = Vector3.TransformCoordinates(Vector3.FromArray(positions, i), matrix);
        if (vertex.y < 0.1) contactRadius = Math.max(contactRadius, Math.hypot(vertex.x, vertex.z));
      }
    }
    expect(contactRadius, blueprint.id).toBeLessThanOrEqual(
      (blueprint.footprintRadius ?? 2) + 0.01
    );
    root.dispose(false, false);
  }
});
it('rejects adjacent placement whose leveling area would overlap protected support vertices', async () => {
  const { default: BuildingPlacementService } = await import('@/services/BuildingPlacementService');
  const store = useBuildingStore();
  const existing = site('water_tank_01', 'support-tank');
  existing.position = { x: 0, y: 0, z: 0 };
  store.placedBuildings.push(existing);
  const service = new BuildingPlacementService(scene);
  try {
    const placement = service as any;
    placement.currentBlueprint = BuildRegistry.getById('water_tank_01');
    placement.targetGhostPosition = new Vector3(3.5, 0, 0);
    expect(placement.validatePosition()).toBe(false);
    placement.targetGhostPosition.x = 4.1;
    expect(placement.validatePosition()).toBe(true);
  } finally {
    service.dispose();
  }
});

it('previews an upgraded packed tank at its paid size and rejects insufficient clearance', async () => {
  const { default: BuildingPlacementService } = await import('@/services/BuildingPlacementService');
  const { useProductionStore } = await import('@/stores/productionStore');
  const { useInventoryStore } = await import('@/stores/inventoryStore');
  const { createBuildingModel } = await import('@/models/building/BuildingModel');
  const store = useBuildingStore();
  const tank = BuildRegistry.getById('water_tank_01')!;
  const existing = site('water_tank_01', 'neighbour');
  existing.position = { x: 0, y: 0, z: 0 };
  store.placedBuildings.push(existing);
  const key = 'building:original';
  useProductionStore().data.recovery = {
    [key]: { id: key, buildingId: 'original', blueprintId: tank.id, phase: 'claimed',
      position: { x: 0, y: 0, z: 0 }, stock: {},
      kit: { upgradeLevel: 2, paidMaterials: { Iron: 24, Silicon: 9 } } },
  };
  useInventoryStore().items.push({ id: 'packed:' + key, stackId: 'packed-tank',
    name: 'Packed tank', iconPath: '', quantity: 1, stackable: false, maxStackSize: 1,
    placeableBlueprintId: tank.id, position: { x: 0, y: 0 } } as any);
  store.placingFromInventoryStackId = 'packed-tank';
  const upgraded = store.configuredBlueprint(tank);
  expect(upgraded.footprintRadius).toBeCloseTo(tank.footprintRadius! * 1.2);
  const preview = await createBuildingModel(upgraded, 'ghost_tank_test', scene);
  expect(preview.scaling.asArray()).toEqual([1.2, 1.7, 1.2]);
  const service = new BuildingPlacementService(scene);
  try {
    const placement = service as any;
    placement.targetGhostPosition = new Vector3(4.1, 0, 0);
    expect(placement.validatePosition(tank)).toBe(true);
    expect(placement.validatePosition(upgraded)).toBe(false);
  } finally {
    service.dispose();
    preview.dispose(false, false);
  }
});

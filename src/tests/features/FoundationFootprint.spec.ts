import {
  outlineIssue,
  outlinePlan,
  padTriangles,
  signedArea,
  touchesOutline,
} from '@/models/building/PadPolygon';
import 'fake-indexeddb/auto';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { NullEngine, Quaternion, Scene, Vector3 } from '@babylonjs/core';
import {
  foundationArea,
  foundationFootings,
  foundationCost,
  foundationContains,
  foundationDistance,
  foundationRadius,
  foundationSnap,
  footprintPolygon,
  footprintsOverlap,
} from '@/models/building/FoundationFootprint';
import { planConstruction } from '@/models/machines/Progression';
import { computeFlattenPlan } from '@/models/terrain/TerrainEarthworks';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { createCraftedItem } from '@/models/building';
import { createBuildingModel } from '@/models/building/BuildingModel';
import BuildingSpawnService from '@/services/BuildingSpawnService';
const rectangle = { shape: 'rectangle' as const, width: 12, depth: 6 };
beforeEach(() => setActivePinia(createPinia()));
it('preserves legacy footprint and costs, charges area for independent dimensions', () => {
  expect(foundationArea()).toBeCloseTo(Math.PI * 4.5 ** 2);
  expect(foundationCost({ Concrete: 4, Iron: 1 })).toEqual({ Concrete: 4, Iron: 1 });
  expect(
    foundationCost({ Concrete: 4, Iron: 1 }, { shape: 'round', width: 18, depth: 18 })
  ).toEqual({ Concrete: 16, Iron: 4 });
  expect(foundationCost({ Concrete: 4, Iron: 1 }, rectangle)).toEqual({ Concrete: 5, Iron: 2 });
  expect(foundationRadius(rectangle)).toBeCloseTo(Math.hypot(6, 3));
  expect(foundationFootings()).toHaveLength(8);
  expect(foundationFootings(rectangle, Math.PI / 2)).toHaveLength(4);
  for (const p of foundationFootings(rectangle, Math.PI / 2))
    expect(foundationContains(rectangle, p.x, p.z, Math.PI / 2)).toBe(true);
});
it('rotates containment, collision and circular module supports together', () => {
  expect(foundationContains(rectangle, 5, 0)).toBe(true);
  expect(foundationContains(rectangle, 5, 0, Math.PI / 2)).toBe(false);
  expect(foundationContains(rectangle, 0, 5, Math.PI / 2)).toBe(true);
  const snap = foundationSnap(rectangle, 0, 5, Math.PI / 2, 2)!;
  expect(snap.z).toBeCloseTo(3.25);
  expect(foundationDistance(rectangle, snap.x, snap.z, Math.PI / 2)).toBeLessThanOrEqual(-2.75);
  expect(foundationSnap(rectangle, 0, 0, 0, 3)).toBeUndefined();
  const a = footprintPolygon(rectangle, 0, 0),
    b = footprintPolygon(rectangle, 0, 8);
  expect(footprintsOverlap(a, b)).toBe(false);
  expect(footprintsOverlap(footprintPolygon(rectangle, 0, 0, Math.PI / 2), b)).toBe(true);
});
it('gives long oval pads metre-wide blends rather than an enlarged circular earthwork', () => {
  const oval = { shape: 'round' as const, width: 18, depth: 4 };
  expect(foundationDistance(oval, 10, 0)).toBeCloseTo(1);
  expect(foundationDistance(oval, 0, 3)).toBeCloseTo(1);
  expect(foundationSnap(oval, 0, 0, 0, 1.5)).toBeUndefined();
});
it('quotes and applies the same rotated footprint without flattening rectangular corners outside its skirt', () => {
  const resolution = 41,
    positions = Array.from({ length: resolution * resolution * 3 }, (_, i) =>
      i % 3 === 1 ? 10 : 0
    );
  const args = {
    positions,
    resolution,
    chunkSize: 40,
    centerLocalX: 20,
    centerLocalZ: 20,
    targetHeight: 12,
    innerRadius: foundationRadius(rectangle),
    blendRadius: foundationRadius(rectangle) + 2.5,
    footprint: { footprint: rectangle, yaw: Math.PI / 2 },
  };
  const plan = computeFlattenPlan(args);
  expect(plan.vertexDeltas.find((v) => v.x === 20 && v.z === 25)?.delta).toBe(2);
  expect(plan.vertexDeltas.find((v) => v.x === 26 && v.z === 20)).toBeUndefined();
  expect(plan.regolithNeeded).toBeGreaterThan(0);
  const changed = [...positions];
  for (const v of plan.vertexDeltas) changed[v.vertexIndex * 3 + 1] += v.delta;
  expect(computeFlattenPlan({ ...args, positions: changed }).fillVolume).toBeLessThan(
    plan.fillVolume
  );
});
it('durably pays sized costs, preserves configuration through reload and uses matching preview/restored geometry', async () => {
  const player = 'foundation-durable';
  usePlayerStore().setPlayerId(player);
  const inv = useInventoryStore();
  await inv.addItem(player, createCraftedItem('regolith', 20));
  await inv.addItem(player, createCraftedItem('iron', 8));
  const store = useBuildingStore();
  store.configureFoundation(rectangle);
  const source = store.availableBlueprints.find((b) => b.id === 'terrain_pad_01')!;
  expect(source.resourceCost).toEqual({ Concrete: 4, Iron: 1 });
  store.selectBlueprintToBuild(source.id);
  expect(store.isPlacing).toBe(false);
  await inv.addItem(player, createCraftedItem('water', 2));
  expect((await store.craftRecipe('mix_concrete', 2)).success).toBe(true);
  expect(store.getResourceCount('Concrete')).toBe(8);
  store.selectBlueprintToBuild(source.id);
  store.setPlacementStatus(true);
  store.configureFoundation({ shape: 'round', width: 18, depth: 18 }); // locked during payment/preview
  expect(
    await store.confirmPlacement(new Vector3(12, 35, 22), Quaternion.FromEulerAngles(0, 0.7, 0))
  ).toBe(true);
  const placed = store.placedBuildings[0];
  expect(placed.paidMaterials).toEqual({ Concrete: 5, Iron: 2 });
  expect(placed.foundationFootprint).toEqual(rectangle);
  expect(store.getResourceCount('Regolith')).toBe(14);
  expect(store.getResourceCount('Concrete')).toBe(3);
  expect(store.getResourceCount('Iron')).toBe(6);
  await store.initializeBuildingStore();
  const restored = store.placedBuildings.find((s) => s.id === placed.id)!;
  expect(restored.foundationFootprint).toEqual(rectangle);
  expect(restored.paidMaterials).toEqual(placed.paidMaterials);
  const engine = new NullEngine(),
    scene = new Scene(engine);
  globalThis.scene = scene;
  try {
    const preview = await createBuildingModel(
      { ...source, foundationFootprint: rectangle },
      'sized-preview',
      scene
    );
    const mesh = preview.getChildMeshes().find((m) => m.name.endsWith('_deck'))!;
    mesh.computeWorldMatrix(true);
    const bounds = mesh.getBoundingInfo().boundingBox.extendSizeWorld;
    expect(bounds.x).toBeCloseTo(6);
    expect(bounds.y).toBeCloseTo(0.16);
    expect(bounds.z).toBeCloseTo(3);
    const vertices = preview.getChildMeshes().reduce((n, m) => n + m.getTotalVertices(), 0);
    preview.dispose();
    await BuildingSpawnService.spawnSingleBuilding(scene, store, restored);
    const meshes = scene.meshes.filter((m) => m.metadata?.buildingId === placed.id);
    expect(meshes.reduce((n, m) => n + m.getTotalVertices(), 0)).toBe(vertices);
    expect(
      Math.min(
        ...meshes.map((m) => {
          m.computeWorldMatrix(true);
          return m.getBoundingInfo().boundingBox.minimumWorld.y;
        })
      )
    ).toBeCloseTo(35);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it('keeps placement collision and deck snapping aligned with a saved rectangular pad', async () => {
  const { default: BuildingPlacementService, snapFoundation } = await import(
    '@/services/BuildingPlacementService'
  );
  const pad = {
    id: 'rectangle-pad',
    blueprintId: 'terrain_pad_01',
    position: { x: 0, y: 10, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'test',
    foundationFootprint: rectangle,
  };
  const snapped = snapFoundation(
    [pad],
    { id: 'water_tank_01', footprintRadius: 1.5 },
    new Vector3(5, 10, 2)
  )!;
  expect(snapped.point.y).toBeCloseTo(10.32);
  expect(foundationDistance(rectangle, snapped.point.x, snapped.point.z)).toBeLessThanOrEqual(
    -2.25
  );
  expect(
    snapFoundation([pad], { id: 'habitat_dome_01', footprintRadius: 3.5 }, new Vector3(0, 10, 0))
  ).toBeUndefined();
  const engine = new NullEngine(),
    scene = new Scene(engine);
  globalThis.scene = scene;
  const store = useBuildingStore();
  store.placedBuildings = [pad];
  const service = new BuildingPlacementService(scene);
  try {
    const state = service as any;
    state.currentBlueprint = store.availableBlueprints.find((b) => b.id === 'water_tank_01');
    state.targetGhostPosition = new Vector3(0, 10, 6);
    expect(state.validatePosition()).toBe(true);
    state.targetGhostPosition.set(6, 10, 0);
    expect(state.validatePosition()).toBe(false);
  } finally {
    service.dispose();
    scene.dispose();
    engine.dispose();
  }
});

it('blocks earthworks over saved sectors with intact pad footings and permits modules on an existing deck', async () => {
  const { default: BuildingPlacementService } = await import('@/services/BuildingPlacementService');
  const { useProductionStore } = await import('@/stores/productionStore');
  const { newExcavation } = await import('@/models/terrain/ExcavationState');
  const { default: WorldManager } = await import('@/models/terrain/WorldManager');
  const engine = new NullEngine(),
    scene = new Scene(engine);
  globalThis.scene = scene;
  const store = useBuildingStore(),
    production = useProductionStore();
  const service = new BuildingPlacementService(scene);
  try {
    const state = service as any;
    state.currentBlueprint = {
      ...store.availableBlueprints.find((b) => b.id === 'terrain_pad_01'),
      foundationFootprint: rectangle,
      footprintRadius: foundationRadius(rectangle),
    };
    state.targetGhostPosition = new Vector3(20, 10, 20);
    const global = WorldManager.toGlobal(state.targetGhostPosition);
    const excavation = newExcavation();
    excavation.patches['fixture'] = {
      origin: { x: global.x - 0.5, y: -30, z: global.z - 0.5 },
      width: 1,
      depth: 1,
      cuts: [
        {
          id: 'under-support',
          center: { x: global.x, y: global.y - 15, z: global.z },
          radius: 1,
        },
      ],
    } as any;
    production.data.excavation = excavation;
    const { intersectsExcavationSupport } = await import('@/models/terrain/ExcavationSupport');
    expect(
      intersectsExcavationSupport(
        excavation,
        foundationFootings(rectangle).map((p) => ({
          x: global.x + p.x,
          z: global.z + p.z,
          radius: 0.55,
          top: global.y,
          bottom: global.y - 40,
        }))
      )
    ).toBe(false);
    expect(state.validatePosition()).toBe(false);
    expect(store.placementError).toContain('Move the preview away from the dig site');
    state.targetGhostPosition.set(70, 10, 70);
    expect(state.validatePosition()).toBe(true);
    expect(store.placementError).toBeNull();
    store.placedBuildings = [
      {
        id: 'existing-pad',
        blueprintId: 'terrain_pad_01',
        position: { x: 20, y: 10, z: 20 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        placedByPlayerId: 'fixture',
        foundationFootprint: rectangle,
      },
    ];
    state.currentBlueprint = store.availableBlueprints.find((b) => b.id === 'water_tank_01');
    state.targetGhostPosition.set(20, 10.32, 20);
    state.foundationId = 'existing-pad';
    expect(state.validatePosition()).toBe(true);
  } finally {
    service.dispose();
    scene.dispose();
    engine.dispose();
  }
});

const elbow = [
  { x: 0, z: 0 },
  { x: 12, z: 0 },
  { x: 12, z: 4 },
  { x: 4, z: 4 },
  { x: 4, z: 12 },
  { x: 0, z: 12 },
];
it('prices and triangulates only the drawn slab in either winding, including at large world offsets', () => {
  for (const ring of [elbow, elbow.slice().reverse()]) {
    const { center, shape } = outlinePlan(ring.map((p) => ({ x: p.x + 25472, z: p.z - 51019 })));
    expect(center).toEqual({ x: 25478, z: -51013 });
    expect(foundationArea(shape)).toBe(80);
    expect(foundationCost({ Concrete: 4, Iron: 1 }, shape)).toEqual({ Concrete: 5, Iron: 2 });
    const faces = padTriangles(shape.points);
    expect(faces).toHaveLength(4);
    expect(faces.reduce((n, face) => n + signedArea(face.map((i) => shape.points[i])), 0)).toBe(80);
    expect(foundationContains(shape, 2, 2)).toBe(false);
    expect(foundationContains(shape, 2, -4)).toBe(true);
    expect(foundationContains(shape, -4, -2, Math.PI / 2)).toBe(true);
    expect(foundationSnap(shape, -4, 3, 0, 1)).toEqual({ x: -4, z: 3 });
    expect(foundationSnap(shape, -3, 3, 0, 1)).toBeUndefined();
    const supports = foundationFootings(shape, 0.7);
    expect(supports).toHaveLength(6);
    for (const p of supports) expect(foundationDistance(shape, p.x, p.z, 0.7)).toBeLessThan(0);
  }
});
it('keeps the notch clear for buildings, utilities and untouched terrain', () => {
  const { shape } = outlinePlan(elbow),
    polygon = footprintPolygon(shape, 0, 0);
  const module = footprintPolygon({ shape: 'round', width: 2, depth: 2 }, 2, 2);
  expect(touchesOutline(polygon, module, 1)).toBe(false);
  expect(
    touchesOutline(
      polygon,
      [
        { x: 0, z: 1 },
        { x: 10, z: 1 },
      ],
      0.45,
      false
    )
  ).toBe(false);
  expect(
    touchesOutline(
      polygon,
      [
        { x: -10, z: 1 },
        { x: 10, z: 1 },
      ],
      0.45,
      false
    )
  ).toBe(true);
  const r = foundationRadius(shape);
  const plan = computeFlattenPlan({
    positions: Array(41 * 41 * 3).fill(10),
    resolution: 41,
    chunkSize: 40,
    centerLocalX: 20,
    centerLocalZ: 20,
    targetHeight: 12,
    innerRadius: r,
    blendRadius: r + 2.5,
    footprint: { footprint: shape, yaw: 0 },
  });
  expect(plan.vertexDeltas.find((p) => p.x === 23 && p.z === 23)).toBeUndefined();
  expect(plan.vertexDeltas.find((p) => p.x === 16 && p.z === 23)?.delta).toBe(2);
});
it('rejects crossings, duplicate corners, undersized and overlong sketches without silently resizing them', () => {
  expect(outlineIssue([elbow[0], elbow[2], elbow[1], elbow[5]])).toMatch(/cross/);
  expect(outlineIssue([...elbow, elbow[0]])).toBeTruthy();
  expect(outlineIssue(elbow.map((p) => ({ x: p.x * 0.2, z: p.z * 0.2 })))).toMatch(/4 m/);
  expect(outlineIssue(elbow.map((p) => ({ x: p.x * 2, z: p.z })))).toMatch(/18/);
  expect(outlineIssue([...elbow, ...elbow, ...elbow])).toMatch(/16/);
  expect(
    foundationCost({ Concrete: 4, Iron: 1 }, { shape: 'rectangle', width: 8, depth: 8 }).Concrete
  ).toBe(4);
});

it('guides a first concrete pour via real ice and ore, retaining stocked rebar inputs', () => {
  const plan = planConstruction('terrain_pad_01', {});
  expect(plan.gather).toEqual({ Regolith: 3, 'Water Ice': 1, 'Iron Ore': 2 });
  expect(plan.steps.map((s) => s.recipeId)).toEqual([
    'melt_water_ice',
    'mix_concrete',
    'refine_iron_ore',
  ]);
  const stocked = planConstruction('terrain_pad_01', { Concrete: 4 }, { 'Iron Ore': 2 });
  expect(stocked.collect).toEqual({ 'Iron Ore': 2 });
  expect(stocked.gather).toEqual({});
  expect(stocked.steps).toEqual([{ recipeId: 'refine_iron_ore', batches: 1 }]);
});


it('uses the full dimensions of expanded structural footprints without applying the foundation editor cap', () => {
  const shape = { shape: 'rectangle' as const, width: 50.8, depth: 14.6 };
  expect(foundationRadius(shape)).toBeCloseTo(Math.hypot(25.4, 7.3));
  expect(foundationContains(shape, 24, 6)).toBe(true);
  expect(foundationContains(shape, 6, 24, Math.PI / 2)).toBe(true);
  expect(foundationDistance(shape, 26.4, 0)).toBeCloseTo(1);
});

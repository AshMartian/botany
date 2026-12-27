import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { NullEngine, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import { updateCargo } from '@/models/building/RoverCargo';
import WorldManager from '@/models/terrain/WorldManager';
import BuildingSpawnService from '@/services/BuildingSpawnService';
import { startRovers } from '@/services/RoverService';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { advanceGroundMotion, headingDelta } from '@/models/machines/HaulJob';
let engine: NullEngine, scene: Scene;
function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('Required rover fixture node/state is missing');
  return value;
}
beforeEach(() => {
  setActivePinia(createPinia());
  engine = new NullEngine();
  scene = new Scene(engine);
  globalThis.scene = scene;
  WorldManager.setGlobalPlayerPosition(new Vector3(1000, 0, 2000));
  vi.spyOn(engine, 'getDeltaTime').mockReturnValue(16);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
  vi.restoreAllMocks();
});
it('seats every load inside the bed using one batch and releases replaced cargo', () => {
  const root = new TransformNode('bed', scene);
  let display: ReturnType<typeof updateCargo>;
  for (const itemId of ['regolith', 'wire', 'iron']) {
    let previousHeight = 0;
    for (let quantity = 1; quantity <= 4; quantity++) {
      const cargo = { itemId, quantity, remaining: 0 };
      const before = display;
      const mesh = required(updateCargo(root, 'carrier', before, cargo));
      if (before) expect(before.isDisposed()).toBe(true);
      display = mesh;
      mesh.computeWorldMatrix(true);
      const { minimumWorld: low, maximumWorld: high } = mesh.getBoundingInfo().boundingBox;
      expect(low.y).toBeCloseTo(0.875);
      expect(Math.max(Math.abs(low.x), high.x)).toBeLessThan(0.758);
      expect(low.z).toBeGreaterThan(-0.639);
      expect(high.z).toBeLessThan(1.235);
      if (itemId === 'regolith') expect(high.y).toBeGreaterThan(previousHeight);
      previousHeight = high.y;
      expect(mesh.metadata.quantity).toBe(quantity);
      expect(mesh.subMeshes).toHaveLength(1);
      expect(mesh.getTotalIndices() / 3).toBeLessThan(8000);
      expect(mesh.isPickable).toBe(false);
      expect(root.getChildMeshes()).toHaveLength(1);
      expect(scene.materials.filter((m) => m.name === 'cargo_carrier')).toHaveLength(1);
      expect(updateCargo(root, 'carrier', display, cargo)).toBe(mesh);
      updateCargo(root, 'carrier', display, undefined);
      expect(mesh.isEnabled()).toBe(false);
      updateCargo(root, 'carrier', display, cargo);
      expect(mesh.isEnabled()).toBe(true);
      updateCargo(root, 'carrier', display, { ...cargo, itemId: 'iron_ore' });
      expect(mesh.isEnabled()).toBe(false);
    }
  }
  root.dispose();
  expect(scene.materials.some((m) => m.name === 'cargo_carrier')).toBe(false);
});
it('renders committed vehicle motion and restores the same world location after origin changes', async () => {
  const buildings = useBuildingStore(),
    production = useProductionStore();
  buildings.placedBuildings.push({
    id: 'truck',
    blueprintId: 'hauler_01',
    anchorVersion: 2,
    position: { x: 0, y: 0, z: 0 },
    globalPosition: { x: 1000, y: 0, z: 2000 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'rover',
  });
  await BuildingSpawnService.spawnPlacedBuildings(scene, buildings);
  production.data.units.truck = {
    stock: {},
    progress: 0,
    batches: 0,
    motion: {
      version: 1,
      position: { x: 1012, y: 0, z: 2000 },
      heading: 0,
      odometer: 12,
      path: [],
      waypoint: 0,
      phase: 'loading',
      dockSeconds: 1,
    },
  };
  startRovers(scene, () => ({
    engineOrigin: WorldManager.getGlobalPlayerPosition(),
    ground: { sample: () => 0, obstacles: [] },
  }));
  scene.onBeforeRenderObservable.notifyObservers(scene);
  const root = required(scene.getTransformNodeByName('placed_truck_root'));
  expect(root.position.x).toBeCloseTo(12);
  expect(root.position.y).toBeCloseTo(0);
  required(production.data.units.truck.motion).position.x = 1014;
  required(production.data.units.truck.motion).odometer = 14;
  for (let i = 0; i < 90; i++) scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(root.position.x).toBeCloseTo(14, 2);
  WorldManager.setGlobalPlayerPosition(new Vector3(2000, 0, 3000));
  BuildingSpawnService.rebaseBuildings(new Vector3(1000, 0, 2000));
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(root.position.x).toBeCloseTo(-986, 2);
  expect(root.position.z).toBeCloseTo(-1000);
  const wheels = root.getChildMeshes().filter((m) => m.metadata?.roverWheel);
  expect(wheels.length).toBe(6);
  const bodyRight = Vector3.TransformNormal(Vector3.Right(), root.getWorldMatrix()).normalize();
  for (const wheel of wheels) {
    wheel.computeWorldMatrix(true);
    const axle = Vector3.TransformNormal(Vector3.Up(), wheel.getWorldMatrix()).normalize();
    expect(Math.abs(Vector3.Dot(axle, bodyRight))).toBeCloseTo(1);
  }
});

it('keeps visible wheel travel synchronized with frame-by-frame body travel', async () => {
  const buildings = useBuildingStore(),
    production = useProductionStore();
  buildings.placedBuildings.push({
    id: 'sync-truck',
    blueprintId: 'hauler_01',
    anchorVersion: 2,
    position: { x: 0, y: 0, z: 0 },
    globalPosition: { x: 1000, y: 0, z: 2000 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'rover',
  });
  await BuildingSpawnService.spawnPlacedBuildings(scene, buildings);
  production.data.units['sync-truck'] = {
    stock: {},
    batches: 0,
    progress: 0,
    motion: {
      version: 1,
      position: { x: 1000, y: 0, z: 2000 },
      heading: -Math.PI / 2,
      odometer: 0,
      path: [],
      waypoint: 0,
      phase: 'to-source',
      dockSeconds: 0,
    },
  };
  startRovers(scene, () => ({
    engineOrigin: WorldManager.getGlobalPlayerPosition(),
    ground: { sample: () => 0, obstacles: [] },
  }));
  scene.onBeforeRenderObservable.notifyObservers(scene);
  const root = required(scene.getTransformNodeByName('placed_sync-truck_root')),
    wheel = required(root.getChildMeshes().find((m) => m.metadata?.roverWheel));
  const x = root.position.x,
    angle = wheel.rotation.x;
  required(production.data.units['sync-truck'].motion).position.x += 2;
  required(production.data.units['sync-truck'].motion).odometer += 2;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  const travel = root.position.x - x,
    wheelTravel = Math.abs(wheel.rotation.x - angle) * 0.325;
  expect(Math.abs(travel - wheelTravel)).toBeLessThanOrEqual(0.01);
  expect(travel / 0.016).toBeCloseTo(2, 8);
  expect(root.metadata.renderedOdometer).toBeCloseTo(0.032, 8);
  const allWheels = root.getChildMeshes().filter((m) => m.metadata?.roverWheel);
  expect(allWheels).toHaveLength(6);
  for (const w of allWheels)
    expect(-w.rotation.x * 0.325 - Math.sign(w.position.x) * (-Math.PI / 2) * 0.95).toBeCloseTo(
      0.032,
      8
    );
  expect(root.metadata.renderResyncCount).toBe(0);
  expect(wheel.metadata.roverWheelRadius).toBe(0.325);
  // A full driving second must stay smooth, then stop both wheels and body.
  for (let i = 0; i < 62; i++) scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(root.position.x).toBeCloseTo(2, 8);
  expect(root.metadata.renderedOdometer).toBeCloseTo(2, 8);
  const stoppedAngle = wheel.rotation.x;
  for (let i = 0; i < 10; i++) scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(wheel.rotation.x).toBe(stoppedAngle);
  expect(root.metadata.renderedSpeedMps).toBe(0);
});

it('renders an authoritative stationary pivot with opposite wheel arcs and no cargo mutation', async () => {
  const buildings = useBuildingStore(),
    production = useProductionStore();
  buildings.placedBuildings.push({
    id: 'pivot',
    blueprintId: 'hauler_01',
    anchorVersion: 2,
    position: { x: 0, y: 0, z: 0 },
    globalPosition: { x: 1000, y: 0, z: 2000 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'rover',
  });
  await BuildingSpawnService.spawnPlacedBuildings(scene, buildings);
  production.data.units.pivot = {
    stock: {},
    progress: 0,
    batches: 0,
    cargo: { itemId: 'iron_ore', quantity: 4, remaining: 0 },
    motion: {
      version: 1,
      position: { x: 1000, y: 0, z: 2000 },
      heading: 0,
      odometer: 0,
      path: [{ x: 1000, y: 0, z: 2015 }],
      waypoint: 0,
      phase: 'to-destination',
      dockSeconds: 2,
    },
  };
  const ground = { sample: () => 0, obstacles: [] };
  startRovers(scene, () => ({ engineOrigin: WorldManager.getGlobalPlayerPosition(), ground }));
  vi.mocked(engine.getDeltaTime).mockReturnValue(1000 / 60);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  const root = required(scene.getTransformNodeByName('placed_pivot_root'));
  const wheels = root.getChildMeshes().filter((w) => w.metadata?.roverWheel);
  const angles = wheels.map((w) => w.rotation.x);
  const motion = required(production.data.units.pivot.motion);
  advanceGroundMotion(motion, 1, ground);
  let heading = 0;
  for (let i = 0; i < 60; i++) {
    const priorHeading = heading,
      priorAngles = wheels.map((w) => w.rotation.x);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    heading = root.metadata.renderedHeading;
    const yaw = headingDelta(priorHeading, heading);
    expect(Math.abs(yaw)).toBeLessThanOrEqual(Math.PI / 3 / 60 + 1e-6);
    expect(root.position.x).toBe(0);
    expect(root.position.z).toBe(0);
    for (let j = 0; j < wheels.length; j++)
      expect(-(wheels[j].rotation.x - priorAngles[j]) * 0.325).toBeCloseTo(
        Math.sign(wheels[j].position.x) * yaw * 0.95,
        6
      );
    expect(root.metadata.renderResyncCount).toBe(0);
    expect(production.data.units.pivot.cargo?.quantity).toBe(4);
  }
  expect(Math.abs(heading)).toBeGreaterThan(0.8);
  expect(root.metadata.renderedTurnOdometer).toBeCloseTo(motion.turnOdometer ?? 0);
  const left = wheels.findIndex((w) => w.position.x < 0),
    right = wheels.findIndex((w) => w.position.x > 0);
  expect(
    (wheels[left].rotation.x - angles[left]) * (wheels[right].rotation.x - angles[right])
  ).toBeLessThan(0);
});

it.each([
  { heading: 0, terrain: 'plane' },
  { heading: 0.7, terrain: 'plane' },
  { heading: 1.6, terrain: 'plane' },
  { heading: 0, terrain: 'crest' },
  { heading: 0.7, terrain: 'crest' },
  { heading: -Math.PI / 2, terrain: 'bridge' },
])(
  'keeps all six rendered wheels grounded on driveable $terrain at heading $heading',
  async ({ heading, terrain }) => {
    const buildings = useBuildingStore(),
      production = useProductionStore();
    buildings.placedBuildings.push({
      id: 'slope-truck',
      blueprintId: 'hauler_01',
      anchorVersion: 2,
      position: { x: 0, y: 0, z: 0 },
      globalPosition: { x: 1000, y: 0, z: 2000 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'rover',
    });
    await BuildingSpawnService.spawnPlacedBuildings(scene, buildings);
    production.data.units['slope-truck'] = {
      stock: {},
      batches: 0,
      progress: 0,
      motion: {
        version: 1,
        position: { x: 1000, y: terrain === 'bridge' ? 4 : 0, z: 2000 },
        heading,
        odometer: 0,
        path: [],
        waypoint: 0,
        phase: 'loading',
        dockSeconds: 0,
      },
    };
    const roads =
      terrain === 'bridge'
        ? {
            nodes: [
              { x: 990, y: 2, z: 2002.1, id: 'w' },
              { x: 1010, y: 6, z: 2002.1, id: 'e' },
            ],
            edges: [{ id: 'span', from: 'w', to: 'e', lift: 0, heights: [2, 6], piers: [] }],
          }
        : undefined;
    const sample = (p: { x: number; z: number }) =>
      terrain === 'bridge'
        ? 4 + 0.2 * (p.x - 1000)
        : terrain === 'crest'
          ? 0.06 * Math.cos(((p.z - 2000) * Math.PI) / 0.9)
          : 0.1 * (p.x - 1000) + 0.2 * (p.z - 2000);
    startRovers(scene, () => ({
      engineOrigin: { x: 1000, z: 2000 },
      ground: { sample: roads ? () => -7 : sample, obstacles: [], roads },
    }));
    scene.onBeforeRenderObservable.notifyObservers(scene);
    const root = required(scene.getTransformNodeByName('placed_slope-truck_root'));
    if (roads) {
      expect(root.metadata.onRoad).toBe(true);
      expect(root.position.y).toBeCloseTo(4);
    }
    const wheels = root.getChildMeshes().filter((m) => m.metadata?.roverWheel);
    expect(wheels).toHaveLength(6);
    for (const wheel of wheels) {
      wheel.computeWorldMatrix(true);
      const center = wheel.getAbsolutePosition(),
        axle = Vector3.TransformNormal(Vector3.Up(), wheel.getWorldMatrix()).normalize(),
        bottom = center.y - 0.325 * Math.sqrt(1 - axle.y * axle.y),
        groundY = sample({ x: center.x + 1000, z: center.z + 2000 });
      expect(Math.abs(bottom - groundY)).toBeLessThanOrEqual(
        terrain === 'crest' && heading === 0 ? 0.0001 : 0.08
      );
      expect(Math.abs(wheel.metadata.roverSuspensionOffset)).toBeLessThanOrEqual(0.120001);
    }
    const heights = wheels.map((w) => w.position.y);
    for (let i = 0; i < 10; i++) scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(wheels.map((w) => w.position.y)).toEqual(heights);
  }
);

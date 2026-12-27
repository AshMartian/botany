import { buildFreight, createFreight } from '@/models/building/FactoryFreight';
import { beltPath, compactPose } from '@/models/building/FactoryLayout';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  AbstractMesh,
  Ray,
  FreeCamera,
  NullEngine,
  Scene,
  TransformNode,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core';
import { setupFactoryMotion, updateFactoryMotion } from '@/models/building/FactoryMotion';
import { arrangeStorage } from '@/models/building/StorageCargo';
import { type BayKind } from '@/models/machines/FactoryBays';

let engine: NullEngine, scene: Scene, camera: FreeCamera;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  camera = new FreeCamera('visitor', new Vector3(0, 2, 0), scene);
});
afterEach(() => engine.dispose());

function build(kind: BayKind) {
  const cell = new TransformNode(kind, scene);
  const meshes: AbstractMesh[] = [];
  setupFactoryMotion(cell, kind, meshes);
  return { cell, meshes };
}

it('shares all rigid bodies and repeats an absolute phase without drift', () => {
  for (const kind of ['press', 'mill', 'assembler'] as const) {
    const { cell, meshes } = build(kind);
    const twin = build(kind);
    setupFactoryMotion(cell, kind, meshes);
    expect(meshes.length).toBe(kind === 'assembler' ? 2 : 1);
    for (const [i, mesh] of meshes.entries()) {
      expect(mesh.geometry).toBe(twin.meshes[i].geometry);
      expect(mesh.getVerticesData(VertexBuffer.ColorKind)).toHaveLength(
        mesh.getTotalVertices() * 4
      );
      expect(mesh.getVerticesData(VertexBuffer.UVKind)).toHaveLength(mesh.getTotalVertices() * 2);
      expect(mesh.isVisible && mesh.isPickable).toBe(true);
    }
    const pose = () => meshes.map((m) => Array.from(m.computeWorldMatrix(true).m));
    const start = pose();
    updateFactoryMotion(cell, kind, kind === 'assembler' ? 0.25 : 0.5);
    expect(pose()).not.toEqual(start);
    if (kind === 'press') {
      expect(meshes[0].getBoundingInfo().boundingBox.minimumWorld.y).toBeCloseTo(1.5835, 4);
    } else if (kind === 'mill') {
      expect(meshes[0].rotation.y).toBeCloseTo(3 * Math.PI);
      expect(meshes[0].position.y).toBeCloseTo(-0.189);
    } else {
      expect(meshes[0].rotation.x).toBeCloseTo(0);
      expect(meshes[1].rotation.x).toBeCloseTo(-0.36);
      expect(meshes[0].getBoundingInfo().boundingBox.minimumWorld.y).toBeCloseTo(1.5295, 4);
      updateFactoryMotion(cell, kind, 0.75);
      expect(meshes[1].rotation.x).toBeCloseTo(0);
    }
    updateFactoryMotion(cell, kind, 1);
    expect(pose()).toEqual(start);
    cell.dispose();
    expect(twin.meshes.every((m) => !m.isDisposed() && m.getTotalVertices() > 0)).toBe(true);
  }
});

it('represents real items in one noninteractive depot mesh and changes only visible loads', () => {
  const root = new TransformNode('rack', scene);
  const stock = { wire: 34, iron: 1, regolith: 2, water: 0 };
  arrangeStorage(root, stock);
  const load = root.getChildMeshes()[0];
  expect(load.isPickable || load.checkCollisions).toBe(false);
  expect(load.metadata.slots.map((s: { id: string }) => s.id)).toEqual([
    'wire',
    'regolith',
    'iron',
    'wire',
  ]);
  expect(load.computeWorldMatrix(true)).toBeDefined();
  expect(load.getBoundingInfo().boundingBox.minimumWorld.y).toBeCloseTo(1.42, 4);
  expect(load.getBoundingInfo().boundingBox.maximumWorld.z).toBeLessThan(1.01);
  arrangeStorage(root, { ...stock, wire: 35 });
  expect(root.getChildMeshes()[0]).toBe(load);
  camera.position.z = 60;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(load.isEnabled()).toBe(false);
  arrangeStorage(root, { silicon_wafer: 240 });
  expect(root.getChildMeshes()[0]).toBe(load);
  camera.position.z = 3;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(load.isDisposed()).toBe(true);
  expect(root.getChildMeshes()).toHaveLength(1);
  expect(root.getChildMeshes()[0].metadata.slots).toHaveLength(12);
  arrangeStorage(root, {});
  expect(root.getChildMeshes()).toHaveLength(0);
  arrangeStorage(root, { maintenance_kit: 1 });
  root.dispose();
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(scene.meshes).toHaveLength(0);
});

it('builds one union of reverse, shared and branching belt runs with clear turntables', () => {
  const parent = new TransformNode('floor', scene);
  expect(buildFreight(parent, [])).toHaveLength(0);
  const bays = Array(6).fill(null);
  const paths = [beltPath(-1, 0, bays), beltPath(1, 5, bays), beltPath(2, 5, bays)];
  const [frame] = buildFreight(parent, paths);
  const duplicate = buildFreight(parent, [
    ...paths,
    ...paths.map((path) => [...path].reverse()),
    beltPath(1, 0, bays),
  ]);
  expect(duplicate).toHaveLength(1);
  expect(frame.getTotalVertices()).toBe(duplicate[0].getTotalVertices());
  expect(frame.isPickable && frame.checkCollisions).toBe(true);
  expect(frame.getTotalIndices() / 3).toBeLessThan(7000);
  frame.computeWorldMatrix(true);
  const y = (x: number, z: number) => {
    const ray = new Ray(new Vector3(x, 3, z), Vector3.Down(), 4);
    return ray.intersectsMesh(frame).pickedPoint?.y;
  };
  for (const x of [-0.605, 0, 0.605]) expect(y(x, -4.07)).toBeCloseTo(1.85, 4);
  expect(y(-1.28, 2.489)).toBeCloseTo(1.15, 4);
  expect(y(-1.28, -0.582)).toBeCloseTo(1.15, 4);
  expect(y(0, 0)).toBeUndefined();
  expect(y(0.965, 1.5)).toBeUndefined();
  expect(y(-1.28, 1.5)).toBeGreaterThan(1.06);
});

it('shares a long rear turn when an expanded machine spur meets the wall crossing', () => {
  const floor = new TransformNode('expanded', scene);
  const bays = Array.from({ length: 8 }, (_, i) => ({ pose: compactPose(i) }));
  const paths = bays.map((_, i) => beltPath(i, -1, bays));
  const [mesh] = buildFreight(floor, paths);
  const [duplicate] = buildFreight(floor, [...paths, beltPath(6, 7, bays), beltPath(2, 5, bays)]);
  expect(mesh.getTotalVertices()).toBe(duplicate.getTotalVertices());
  expect(mesh.getTotalIndices() / 3).toBeLessThan(11500);
  const triangles = mesh.getIndices() ?? [],
    uv = mesh.getVerticesData(VertexBuffer.UVKind) ?? [];
  let collapsed = 0;
  for (let i = 0; i < triangles.length; i += 3) {
    const a = 2 * triangles[i],
      b = 2 * triangles[i + 1],
      c = 2 * triangles[i + 2];
    const area =
      (uv[b] - uv[a]) * (uv[c + 1] - uv[a + 1]) - (uv[b + 1] - uv[a + 1]) * (uv[c] - uv[a]);
    if (Math.abs(area) < 1e-10) collapsed++;
  }
  expect(collapsed).toBe(0);
});

it('rides loaded bins on a zero-height origin with no gameplay colliders or cloned buffers', () => {
  const parent = new TransformNode('freight', scene);
  const items = [
    'iron_ore',
    'water_ice',
    'iron',
    'wire',
    'solar_cell',
    'power_core',
    'maintenance_kit',
  ];
  for (const item of items) {
    const cargo = createFreight(parent, item);
    const second = createFreight(parent, item);
    expect(cargo.geometry).toBe(second.geometry);
    expect(cargo.isVisible).toBe(true);
    expect(cargo.isPickable || cargo.checkCollisions).toBe(false);
    cargo.computeWorldMatrix(true);
    const { minimumWorld: min, maximumWorld: max } = cargo.getBoundingInfo().boundingBox;
    expect(min.y).toBeCloseTo(0, 4);
    expect(max.y).toBeLessThanOrEqual(0.42);
    expect(Math.max(max.x, -min.x, max.z, -min.z)).toBeLessThanOrEqual(0.25);
    cargo.dispose();
    expect(second.getTotalVertices()).toBeGreaterThan(100);
  }
  parent.dispose();
  expect(scene.meshes.every((m) => !m.isVisible && !m.isPickable)).toBe(true);
});

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  FreeCamera,
  MeshBuilder,
  NullEngine,
  Ray,
  Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { registerBuildingBounds, buildingShadowTest } from '@/models/building/BuildingBounds';
import { trimFactoryPort } from '@/models/building/FactoryPorts';
import { pickWorldRay } from '@/models/terrain/TerrainRayPicker';

let scene: Scene;
beforeEach(() => {
  scene = new Scene(new NullEngine());
  new FreeCamera('eye', new Vector3(0, 2, 0), scene);
});
afterEach(() => scene.getEngine().dispose());

function building(x: number, z: number) {
  const root = new TransformNode('plant', scene);
  root.position.set(x, 2, z);
  const meshes = [-1, 1].map((offset) => {
    const mesh = MeshBuilder.CreateBox('shell', { size: 2 }, scene);
    mesh.parent = root;
    mesh.position.x = offset;
    mesh.computeWorldMatrix(true);
    return mesh;
  });
  return { root, meshes };
}

it('skips entire out-of-reach buildings and preserves nearest hits after rebases', () => {
  const remote = building(40, 4),
    local = building(0, 6);
  registerBuildingBounds(remote.root, remote.meshes, 'wind_turbine');
  registerBuildingBounds(local.root, local.meshes, 'industrial_factory');
  const eligible = vi.fn(() => true);
  const ray = new Ray(new Vector3(0.5, 2, 0), Vector3.Forward(), 10);
  expect(pickWorldRay(scene, ray, eligible)?.pickedMesh).toBe(local.meshes[1]);
  expect(eligible).toHaveBeenCalledTimes(2);
  remote.root.position.x = 0;
  remote.root.rotation.y = Math.PI / 2;
  for (const m of remote.meshes) m.computeWorldMatrix(true);
  const hit = pickWorldRay(scene, ray, eligible);
  expect(hit?.pickedMesh).toBe(scene.pickWithRay(ray)?.pickedMesh);
  expect(hit?.pickedMesh?.parent).toBe(remote.root);
});

it('matches Babylon camera selection across a district and tests shadows independently', () => {
  const camera = scene.activeCamera as FreeCamera;
  camera.maxZ = 62;
  const sites = Array.from({ length: 150 }, (_, i) =>
    building((i % 15) * 8 - 56, Math.floor(i / 15) * 9 - 27)
  );
  const native = scene.getActiveMeshCandidates;
  for (const site of sites) registerBuildingBounds(site.root, site.meshes, 'storage_depot');
  const grouped = scene.getActiveMeshCandidates;
  function render() {
    scene.render();
    const a = scene.getActiveMeshes();
    return a.data.slice(0, a.length).map((m) => m.uniqueId);
  }
  for (const yaw of [0, 0.78, 1.57, 3.14]) {
    camera.rotation.y = yaw;
    scene.getActiveMeshCandidates = native;
    const reference = render();
    expect(reference.length).toBeGreaterThan(10);
    scene.getActiveMeshCandidates = grouped;
    expect(render()).toEqual(reference);
    expect(grouped().length).toBe(300);
  }
  const check = vi.fn(() => true);
  expect(sites.flatMap((s) => s.meshes).filter(buildingShadowTest(check))).toHaveLength(300);
  expect(check).toHaveBeenCalledTimes(150);
  expect(sites.flatMap((s) => s.meshes).filter(buildingShadowTest(() => false))).toHaveLength(0);
});

it('keeps moving vehicles and unregistered meshes in the normal picking path', () => {
  const rover = building(40, 4);
  registerBuildingBounds(rover.root, rover.meshes, 'hauler');
  const eligible = vi.fn(() => true);
  pickWorldRay(scene, new Ray(Vector3.Zero(), Vector3.Forward(), 3), eligible);
  expect(eligible).toHaveBeenCalledTimes(2);
});

it('trims bends at the rotated expanded shell and preserves paid path coordinates', () => {
  const factory = {
    id: 'f',
    blueprintId: 'industrial_factory_01',
    position: { x: 40, y: 0, z: 20 },
    rotation: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 },
  };
  const paid = [factory.position, { x: 42, z: 21 }, { x: 42, z: 34 }];
  const points = paid.slice();
  trimFactoryPort(points, factory, true);
  expect(points).toHaveLength(2);
  expect(points[0].z).toBeCloseTo(27.4);
  expect(points[0].x).toBe(42);
  expect(paid[1].z).toBe(21);
  const other = [factory.position, { x: 60, z: 20 }];
  trimFactoryPort(other, factory);
  expect(other[0].x).toBeCloseTo(45.32);
});

it('keeps ray order and live anchors across a same-length replacement and a nested pick', () => {
  const target = building(0, 5);
  registerBuildingBounds(target.root, target.meshes, 'industrial_factory');
  for (let i = 0; i < 150; i++) {
    const remote = building(50 + i, 4);
    registerBuildingBounds(remote.root, remote.meshes, 'solar_array');
  }
  const ray = new Ray(new Vector3(0.4, 2, 0), Vector3.Forward(), 12);
  const compare = () =>
    expect(pickWorldRay(scene, ray, () => true)?.pickedMesh?.uniqueId).toBe(
      scene.pickWithRay(ray)?.pickedMesh?.uniqueId
    );
  compare();
  const previous = scene.meshes;
  const count = previous.length;
  const allowed = vi.fn(() => true);
  expect(pickWorldRay(scene, ray, allowed)?.pickedMesh?.uniqueId).toBe(target.meshes[1].uniqueId);
  expect(allowed).toHaveBeenCalledTimes(2);
  target.root.position.x = 60;
  for (const m of target.meshes) m.computeWorldMatrix(true);
  compare();
  target.meshes[1].dispose();
  const fresh = MeshBuilder.CreateBox('loose', { size: 1 }, scene);
  fresh.position.set(0, 2, 3);
  expect(scene.meshes.length).toBe(count);
  fresh.computeWorldMatrix(true);
  const hit = pickWorldRay(scene, ray, (m) => {
    expect(scene.meshes).toBe(previous);
    if (m === fresh) compare();
    return true;
  });
  expect(hit?.pickedMesh?.uniqueId).toBe(fresh.uniqueId);
});

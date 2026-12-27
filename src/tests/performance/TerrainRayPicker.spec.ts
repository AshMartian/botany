import { installTerrainCollisions } from '@/models/terrain/TerrainCollisions';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  AbstractMesh,
  Mesh,
  MeshBuilder,
  NullEngine,
  Ray,
  Scene,
  StandardMaterial,
  Vector3,
  VertexData,
  VertexBuffer,
} from '@babylonjs/core';
import { buildTerrainMeshBuffers, syncSkirtVertexHeights } from '@/models/terrain/HeightmapParser';
import { pickWorldRay } from '@/models/terrain/TerrainRayPicker';
let engine: NullEngine;
let scene: Scene;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
});
afterEach(() => {
  vi.restoreAllMocks();
  scene.dispose();
  engine.dispose();
});
function terrain(resolution = 17, size = 16, heights?: (x: number, z: number) => number) {
  const buffers = buildTerrainMeshBuffers({
    heightmapData: new Float32Array(resolution * resolution),
    chunkX: 0,
    chunkY: 0,
    chunkSize: size,
    resolution,
    heightScale: 1,
    skirtDepth: 2,
  });
  for (let z = 0; z < resolution; z++)
    for (let x = 0; x < resolution; x++)
      buffers.positions[(z * resolution + x) * 3 + 1] = heights?.(x, z) ?? 0;
  syncSkirtVertexHeights(buffers.positions, resolution, 2);
  const mesh = new Mesh('terrain_chunk_test', scene);
  const data = new VertexData();
  data.positions = buffers.positions;
  data.indices = buffers.indices;
  data.uvs = buffers.uvs;
  const normals = new Float32Array(buffers.positions.length);
  VertexData.ComputeNormals(buffers.positions, buffers.indices, normals);
  data.normals = normals;
  data.applyToMesh(mesh, true);
  mesh.material = new StandardMaterial('terrain', scene);
  mesh.checkCollisions = true;
  mesh.metadata = {
    isTerrainChunk: true,
    terrainChunk: {
      getResolution: () => resolution,
      getMutablePositions: () => mesh.getVerticesData(VertexBuffer.PositionKind),
    },
  };
  mesh.computeWorldMatrix(true);
  return mesh;
}
const eligible = (mesh: AbstractMesh) => mesh.isPickable;
function sameHit(ray: Ray) {
  const expected = scene.pickWithRay(ray, eligible);
  const actual = pickWorldRay(scene, ray, eligible);
  expect(!!actual?.hit).toBe(!!expected?.hit);
  if (expected?.hit && expected.pickedPoint) {
    if (!actual?.hit || !actual.pickedPoint) throw new Error('Expected a complete hit');
    expect(actual.pickedMesh?.uniqueId).toBe(expected.pickedMesh?.uniqueId);
    expect(actual.distance).toBeCloseTo(expected.distance, 5);
    expect(Vector3.Distance(actual.pickedPoint, expected.pickedPoint)).toBeLessThan(0.0001);
    const normal = actual.getNormal(true),
      expectedNormal = expected.getNormal(true);
    const uv = actual.getTextureCoordinates(),
      expectedUv = expected.getTextureCoordinates();
    if (!normal || !expectedNormal || !uv || !expectedUv) throw new Error('Expected normal and UV');
    expect(Vector3.Distance(normal, expectedNormal)).toBeLessThan(0.0001);
    expect(Math.abs(uv.x - expectedUv.x)).toBeLessThan(0.0001);
  }
  return actual;
}
test('a short ray on a full 128-grid checks local cells rather than the entire mesh', () => {
  terrain(128, 128);
  const ray = new Ray(new Vector3(63.3, 4, 63.7), Vector3.Down(), 8);
  const triangles = vi.spyOn(Ray.prototype, 'intersectsTriangle');
  const baseline = scene.pickWithRay(ray, eligible);
  const bruteCount = triangles.mock.calls.length;
  triangles.mockClear();
  const hit = pickWorldRay(scene, ray, eligible);
  if (!hit?.hit || !baseline?.hit) throw new Error('Expected ground hit');
  expect(hit.distance).toBeCloseTo(baseline.distance, 6);
  expect(bruteCount).toBeGreaterThan(32000);
  expect(triangles.mock.calls.length).toBeLessThan(32);
});
test('the closest object and terrain remain mutual occluders regardless of mesh order', () => {
  const front = MeshBuilder.CreateBox('front', { size: 1 }, scene);
  front.position.set(5, 2, 5);
  front.computeWorldMatrix(true);
  const ground = terrain();
  ground.metadata.isInteractable = false;
  const behind = MeshBuilder.CreateBox('behind', { size: 1 }, scene);
  behind.position.set(5, -3, 5);
  behind.computeWorldMatrix(true);
  const ray = new Ray(new Vector3(5, 5, 5), Vector3.Down(), 12);
  expect(sameHit(ray)?.pickedMesh?.uniqueId).toBe(front.uniqueId);
  front.isPickable = false;
  expect(sameHit(ray)?.pickedMesh?.uniqueId).toBe(ground.uniqueId);
});
test('skirts and finite rays preserve mesh picking without inventing underground hits', () => {
  const mesh = terrain();
  const skirt = sameHit(new Ray(new Vector3(-3, -1, 4.3), Vector3.Right(), 6));
  expect(skirt?.hit).toBe(true);
  expect(skirt?.faceId).toBeGreaterThanOrEqual(16 * 16 * 2);
  expect(sameHit(new Ray(new Vector3(5, -1, 5), Vector3.Right(), 2))?.hit).toBeFalsy();
  expect(sameHit(new Ray(new Vector3(5, 4, 5), Vector3.Down(), 2))?.hit).toBeFalsy();
  mesh.isPickable = false;
  expect(sameHit(new Ray(new Vector3(5, 4, 5), Vector3.Down(), 8))?.hit).toBeFalsy();
});
test('edited nonplanar cells, grazing rays and transformed chunks agree with Babylon', () => {
  const mesh = terrain(17, 16, (x, z) => Math.sin(x * 1.8) * 1.5 + Math.cos(z * 1.1) * 2);
  mesh.position.set(20, -2, 30);
  mesh.rotation.y = 0.4;
  mesh.scaling.set(1.2, 0.8, 0.9);
  mesh.computeWorldMatrix(true);
  let seed = 513;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 160; i++) {
    const origin = new Vector3(16 + random() * 30, -4 + random() * 14, 25 + random() * 27);
    const direction = new Vector3(random() - 0.5, random() - 0.8, random() - 0.5).normalize();
    sameHit(new Ray(origin, direction, 3 + random() * 25));
  }
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (!positions) throw new Error('Expected terrain positions');
  positions[(8 * 17 + 8) * 3 + 1] = 12;
  mesh.updateVerticesData(VertexBuffer.PositionKind, positions);
  mesh.refreshBoundingInfo();
  const point = Vector3.TransformCoordinates(new Vector3(8.1, 20, 8.1), mesh.getWorldMatrix());
  sameHit(new Ray(point, Vector3.Down(), 40));
});
test('unregistered terrain meshes retain normal picking as a safe fallback', () => {
  const mesh = MeshBuilder.CreateBox('unknown-terrain', { size: 2 }, scene);
  mesh.metadata = { isTerrainChunk: true };
  const ray = new Ray(new Vector3(0, 4, 0), Vector3.Down(), 8);
  const hit = pickWorldRay(scene, ray, eligible);
  expect(hit?.pickedMesh?.uniqueId).toBe(mesh.uniqueId);
  expect(hit?.distance).toBeCloseTo(3);
});

test('zero-distance surface ties keep the original terrain occluder', () => {
  const ground = terrain();
  const box = MeshBuilder.CreateBox('coplanar-at-origin', { size: 1 }, scene);
  box.position.set(2.3, -0.5, 2.1);
  box.computeWorldMatrix(true);
  const hit = sameHit(new Ray(new Vector3(2.3, 0, 2.1), Vector3.Down(), 5));
  expect(hit?.pickedMesh?.name).toBe(ground.name);
});

test('swept grid returns the native contacts and slide positions, including edges and cutouts', () => {
  const mesh = terrain(129, 64, (x, z) => Math.sin(x * 0.3) * 0.4 + z * 0.015);
  const coordinator = scene.collisionCoordinator;
  const native = scene.getCollidingSubMeshCandidates;
  installTerrainCollisions(scene);
  installTerrainCollisions(scene);
  const spatial = scene.getCollidingSubMeshCandidates;
  function sweep(start: Vector3, delta: Vector3, accelerated: boolean) {
    let triangles = 0;
    scene.getCollidingSubMeshCandidates = (m, c) => {
      const list = (accelerated ? spatial : native).call(scene, m, c);
      for (let i = 0; i < list.length; i++) triangles += list.data[i].indexCount / 3;
      return list;
    };
    const collider = coordinator.createCollider();
    collider._radius.set(0.4, 1, 0.4);
    let contact: string | undefined;
    const position = coordinator.getNewPosition(
      start.clone(),
      delta.clone(),
      collider,
      3,
      null,
      (_, __, hit) => {
        contact = hit?.name;
      },
      0
    );
    return { position: position.asArray(), contact, triangles };
  }
  function compare(start: Vector3, delta: Vector3) {
    const nativeResult = sweep(start, delta, false),
      filtered = sweep(start, delta, true);
    expect(filtered.position).toEqual(nativeResult.position);
    expect(filtered.contact).toBe(nativeResult.contact);
    return filtered;
  }
  const step = compare(new Vector3(10, 1.6, 12), new Vector3(0.1, -0.4, 0.1));
  expect(step.contact).toBe(mesh.name);
  expect(step.triangles).toBeGreaterThan(0);
  expect(step.triangles).toBeLessThan(mesh.getTotalIndices() / 300);
  for (const [x, z, dx, dz] of [
    [-1, 5, 2, 0],
    [65, 5, -2, 0],
    [10, 65, 0, -2],
    [10, -1, 0, 2],
    [0, 0, 1, 1],
    [26, 10, 5, 7],
    [2, 2, 55, 54],
  ]) {
    compare(new Vector3(x, -0.25, z), new Vector3(dx, -0.1, dz));
    compare(new Vector3(x, 3, z), new Vector3(dx, -4, dz));
  }
  const original = mesh.getIndices()!;
  const map = new Int32Array(original.length / 3).fill(-1);
  const kept: number[] = [];
  for (let i = 0; i < map.length; i++) {
    const cell = Math.floor(i / 2);
    if (cell % 128 >= 16 && cell % 128 < 24 && cell >= 16 * 128 && cell < 24 * 128) continue;
    map[i] = kept.length / 3;
    kept.push(original[i * 3], original[i * 3 + 1], original[i * 3 + 2]);
  }
  mesh.metadata.volumeSourceIndices = original;
  mesh.metadata.volumeFaceMap = map;
  mesh.setIndices(kept);
  expect(compare(new Vector3(10, 4, 10), new Vector3(0, -6, 0)).contact).toBeUndefined();
  mesh.position.set(-40, 3, 12);
  mesh.rotation.y = 0.48;
  mesh.scaling.set(1.2, 1, 0.6);
  const world = mesh.computeWorldMatrix(true);
  for (const x of [8, 12, 33, 62]) {
    const start = Vector3.TransformCoordinates(new Vector3(x, 4, 10), world);
    expect(compare(start, new Vector3(0.1, -5, 0.1)).contact).toBe(mesh.name);
  }
});

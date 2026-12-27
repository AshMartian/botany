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

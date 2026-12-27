import { afterEach, beforeEach, expect, test } from 'vitest';
import {
  AbstractMesh,
  Mesh,
  MeshBuilder,
  NullEngine,
  Ray,
  Scene,
  StandardMaterial,
  Vector3,
  VertexBuffer,
  VertexData,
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
  scene.dispose();
  engine.dispose();
});
function terrain(name: string, x: number, z: number) {
  const resolution = 5;
  const buffers = buildTerrainMeshBuffers({
    heightmapData: new Float32Array(25),
    chunkX: 0,
    chunkY: 0,
    chunkSize: 4,
    resolution,
    heightScale: 1,
    skirtDepth: 2,
  });
  for (let i = 0; i < resolution * resolution; i++) buffers.positions[i * 3 + 1] = 0;
  syncSkirtVertexHeights(buffers.positions, resolution, 2);
  const mesh = new Mesh(name, scene);
  const data = new VertexData();
  data.positions = buffers.positions;
  data.indices = buffers.indices;
  data.uvs = buffers.uvs;
  const normals = new Float32Array(buffers.positions.length);
  VertexData.ComputeNormals(buffers.positions, buffers.indices, normals);
  data.normals = normals;
  data.applyToMesh(mesh, true);
  mesh.material = new StandardMaterial(name, scene);
  mesh.metadata = {
    isTerrainChunk: true,
    terrainChunk: {
      getResolution: () => resolution,
      getMutablePositions: () => mesh.getVerticesData(VertexBuffer.PositionKind),
    },
  };
  mesh.position.set(x, 0, z);
  mesh.computeWorldMatrix(true);
  return mesh;
}
const eligible = (mesh: AbstractMesh) => mesh.isPickable;
function oracle(ray: Ray) {
  const expected = scene.pickWithRay(ray, eligible, false);
  const actual = pickWorldRay(scene, ray, eligible);
  expect(Boolean(actual?.hit)).toBe(Boolean(expected?.hit));
  if (!expected?.hit) return actual;
  if (!actual?.pickedPoint || !expected.pickedPoint) throw new Error('Expected hit points');
  expect(actual.pickedMesh?.name).toBe(expected.pickedMesh?.name);
  expect(actual.distance).toBeCloseTo(expected.distance, 6);
  expect(Vector3.Distance(actual.pickedPoint, expected.pickedPoint)).toBeLessThan(1e-6);
  const normal = actual.getNormal(true);
  const expectedNormal = expected.getNormal(true);
  const uv = actual.getTextureCoordinates();
  const expectedUv = expected.getTextureCoordinates();
  if (!normal || !expectedNormal || !uv || !expectedUv) throw new Error('Expected normals/UVs');
  expect(Vector3.Distance(normal, expectedNormal)).toBeLessThan(1e-6);
  expect(Math.abs(uv.x - expectedUv.x) + Math.abs(uv.y - expectedUv.y)).toBeLessThan(1e-6);
  return actual;
}
test('shared borders and four-chunk corners preserve exact hits from either side', () => {
  terrain('a', 0, 0);
  terrain('b', 4, 0);
  terrain('c', 0, 4);
  terrain('d', 4, 4);
  for (const x of [4 - 1e-7, 4, 4 + 1e-7])
    for (const z of [2.3, 4 - 1e-7, 4, 4 + 1e-7]) {
      oracle(new Ray(new Vector3(x, 3, z), Vector3.Down(), 6));
      oracle(new Ray(new Vector3(x, -1, z), Vector3.Up(), 3));
    }
});
test('unloaded gaps remain empty and retain real skirt hits at loaded boundaries', () => {
  terrain('near', 0, 0);
  terrain('far', 8, 0);
  expect(oracle(new Ray(new Vector3(6, 3, 2), Vector3.Down(), 6))?.hit).toBeFalsy();
  expect(oracle(new Ray(new Vector3(6, -1, 2), Vector3.Right(), 5))?.pickedMesh?.name).toBe('far');
  expect(oracle(new Ray(new Vector3(6, -3, 2), Vector3.Right(), 5))?.hit).toBeFalsy();
});
test('underground origins do not invent zero-distance height hits', () => {
  terrain('ground', 0, 0);
  expect(oracle(new Ray(new Vector3(2.3, -1, 2.1), Vector3.Up(), 2))?.distance).toBeCloseTo(1);
  expect(oracle(new Ray(new Vector3(2.3, -1, 2.1), Vector3.Down(), 2))?.hit).toBeFalsy();
  expect(oracle(new Ray(new Vector3(2.3, -1, 2.1), Vector3.Right(), 0.5))?.hit).toBeFalsy();
});
test('closest hit ignores mesh creation order when terrain and objects overlap the ray', () => {
  terrain('ground', 0, 0);
  const behind = MeshBuilder.CreateBox('behind', { size: 1 }, scene);
  behind.position.set(2, -4, 2);
  behind.computeWorldMatrix(true);
  const front = MeshBuilder.CreateBox('front', { size: 1 }, scene);
  front.position.set(2, 2, 2);
  front.computeWorldMatrix(true);
  const ray = new Ray(new Vector3(2, 5, 2), Vector3.Down(), 12);
  expect(oracle(ray)?.pickedMesh?.name).toBe(front.name);
  front.isPickable = false;
  expect(oracle(ray)?.pickedMesh?.name).toBe('ground');
});
test('equal-distance object and terrain preserve Babylon mesh-order precedence', () => {
  const ground = terrain('ground-first', 0, 0);
  const box = MeshBuilder.CreateBox('coplanar-box-second', { size: 1 }, scene);
  box.position.set(2, -0.5, 2);
  box.computeWorldMatrix(true);
  expect(oracle(new Ray(new Vector3(2, 3, 2), Vector3.Down(), 6))?.pickedMesh?.name).toBe(
    ground.name
  );
});

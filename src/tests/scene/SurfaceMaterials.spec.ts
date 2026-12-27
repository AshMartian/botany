import { afterEach, beforeEach, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  LoadAssetContainerAsync,
  MeshBuilder,
  NullEngine,
  PBRMaterial,
  RawTexture,
  Scene,
  VertexBuffer,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import {
  detailModel,
  detailSurface,
  setSurfaceQuality,
  surfaceTile,
} from '@/models/scene/SurfaceMaterials';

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

it('packs reproducible independent finish variations with bounded XY normals and cavity AO', () => {
  for (const grain of ['cloth', 'stone', 'alloy', 'foliage', 'bark'] as const) {
    const data = surfaceTile(grain);
    expect(Buffer.from(data).equals(Buffer.from(surfaceTile(grain)))).toBe(true);
    const ranges = [new Set(), new Set(), new Set(), new Set()];
    let maxXY = 0;
    for (let i = 0; i < data.length; i += 4) {
      for (let c = 0; c < ranges.length; c++) ranges[c].add(data[i + c]);
      maxXY = Math.max(maxXY, Math.hypot(data[i + 1] / 127.5 - 1, data[i + 3] / 127.5 - 1));
    }
    expect(maxXY).toBeLessThan(1);
    for (const range of ranges) expect(range.size).toBeGreaterThan(10);
  }
  expect(Buffer.from(surfaceTile('alloy')).equals(Buffer.from(surfaceTile('stone')))).toBe(false);
});

it('allocates only on demand, shares GPU storage and releases per-material views', () => {
  const a = new PBRMaterial('a', scene);
  const b = new PBRMaterial('b', scene);
  const count = scene.textures.length;
  detailSurface(a, 'alloy');
  detailSurface(b, 'alloy');
  expect(scene.textures.length).toBe(count);
  expect(a.detailMap.isEnabled).toBe(false);
  setSurfaceQuality(scene, 'balanced');
  expect(a.detailMap.isEnabled).toBe(true);
  const texture = a.detailMap.texture?.getInternalTexture();
  expect(texture).toBeTruthy();
  expect(b.detailMap.texture?.getInternalTexture()).toBe(texture);
  expect(b.detailMap.texture).not.toBe(a.detailMap.texture);
  a.dispose(false, true);
  expect(b.detailMap.texture?.getInternalTexture()).toBe(texture);
  setSurfaceQuality(scene, 'low');
  expect(b.detailMap.isEnabled).toBe(false);
  setSurfaceQuality(scene, 'high');
  expect(b.detailMap.texture?.getInternalTexture()).toBe(texture);
  b.dispose(false, false);
  expect(scene.textures.length).toBe(count + 1);
  setSurfaceQuality(scene, 'low');
  setSurfaceQuality(scene, 'high');
  expect(scene.textures.length).toBe(count + 1);
});

it('preserves existing authored maps and only scatters on selected surfaces at High', () => {
  const face = MeshBuilder.CreateSphere('test face', {}, scene);
  const skin = new PBRMaterial('face', scene);
  const normal = RawTexture.CreateRGBATexture(new Uint8Array([128, 128, 255, 255]), 1, 1, scene);
  skin.bumpTexture = normal;
  skin.metallicTexture = normal;
  face.material = skin;
  const surface = new PBRMaterial('suit', scene);
  detailSurface(surface, 'cloth');
  detailModel(face);
  setSurfaceQuality(scene, 'high');
  const count = scene.textures.length;
  detailModel(face);
  expect(scene.textures.length).toBe(count);
  expect(skin.detailMap.isEnabled).toBe(true);
  expect(skin.subSurface.isTranslucencyEnabled).toBe(true);
  expect(surface.subSurface.isTranslucencyEnabled).toBe(false);
  expect(scene.prePassRenderer).toBeFalsy();
  setSurfaceQuality(scene, 'balanced');
  expect(skin.subSurface.isTranslucencyEnabled).toBe(false);
  expect(skin.bumpTexture).toBe(normal);
  expect(skin.metallicTexture).toBe(normal);
});

it('adds bind-space UVs once for Ares suits without changing positions or skinning', async () => {
  const bytes = readFileSync('public/resources/graphics/characters/Ares-Survey.glb');
  const source = await LoadAssetContainerAsync(new Uint8Array(bytes), scene, {
    pluginExtension: '.glb',
  });
  try {
    setSurfaceQuality(scene, 'high');
    const mesh = source.meshes.find((m) => m.material?.name === 'Ceramic weave');
    if (!mesh) throw Error('Missing ceramic shell');
    const positions = mesh.getVertexBuffer(VertexBuffer.PositionKind);
    const joints = mesh.getVertexBuffer(VertexBuffer.MatricesIndicesKind);
    expect(mesh.isVerticesDataPresent(VertexBuffer.UVKind)).toBe(false);
    detailModel(mesh);
    const uv = mesh.getVertexBuffer(VertexBuffer.UVKind);
    detailModel(mesh);
    expect((mesh.material as PBRMaterial).detailMap.isEnabled).toBe(true);
    expect(mesh.getVerticesData(VertexBuffer.UVKind)?.length).toBe(mesh.getTotalVertices() * 2);
    expect(mesh.getVertexBuffer(VertexBuffer.UVKind)).toBe(uv);
    expect(mesh.getVertexBuffer(VertexBuffer.PositionKind)).toBe(positions);
    expect(mesh.getVertexBuffer(VertexBuffer.MatricesIndicesKind)).toBe(joints);
  } finally {
    source.dispose();
  }
});

it.each(['bark', 'foliage'] as const)('shares %s pigment and restores it after Low', (finish) => {
  const a = new PBRMaterial('grove A', scene);
  const b = new PBRMaterial('grove B', scene);
  const count = scene.textures.length;
  detailSurface(a, finish);
  detailSurface(b, finish);
  expect(a.albedoTexture).toBeNull();
  setSurfaceQuality(scene, 'high');
  const pigment = a.albedoTexture?.getInternalTexture();
  expect(pigment).toBeTruthy();
  expect(a.detailMap.texture?.getInternalTexture()).not.toBe(pigment);
  expect(b.albedoTexture?.getInternalTexture()).toBe(pigment);
  a.dispose(false, true);
  setSurfaceQuality(scene, 'low');
  expect(b.albedoTexture).toBeNull();
  setSurfaceQuality(scene, 'balanced');
  expect(b.albedoTexture?.getInternalTexture()).toBe(pigment);
  b.dispose(false, false);
  expect(scene.textures.length).toBe(count + 2);
});

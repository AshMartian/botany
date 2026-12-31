import { beforeAll, afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { NullEngine, Scene, PBRMaterial, MeshBuilder, SubMesh, VertexData } from '@babylonjs/core';
import {
  initVolumeKernel,
  buildVolumePatch,
  clearVolumeKernelCache,
} from '@/models/terrain/VolumeKernel';
import {
  buildRimGeometry,
  excavationRimSupport,
  surfaceOcclusion,
  type DetailSurface,
} from '@/models/terrain/ExcavationDetail';
import { TerrainBiomePlugin } from '@/models/terrain/TerrainMaterial';
beforeAll(async () =>
  initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')))
);
afterEach(clearVolumeKernelCache);
function cavity(y = -1, radius = 3): DetailSurface {
  const mesh = buildVolumePatch({
    key: 'detail',
    origin: { x: 0, y: -12, z: 0 },
    width: 8,
    depth: 8,
    nx: 9,
    nz: 9,
    heights: Array(81).fill(0),
    cuts: [{ id: 'saved-cut', center: { x: 4, y, z: 4 }, radius }],
  });
  const normals: number[] = [];
  VertexData.ComputeNormals(mesh.positions, mesh.indices, normals);
  return {
    positions: mesh.positions,
    indices: mesh.indices,
    normals,
    depths: Array.from({ length: mesh.positions.length / 3 }, (_, i) =>
      Math.max(0, -mesh.positions[i * 3 + 1] + 12)
    ),
    origin: { x: 0, y: -12, z: 0 },
    width: 8,
    depth: 8,
  };
}
it('extrudes deterministic dirt banks and embedded rocks outward from the real mouth, keeping its opening clear', () => {
  const source = cavity(),
    before = JSON.stringify(source),
    a = buildRimGeometry(source, () => 0),
    b = buildRimGeometry(source, () => 0);
  expect(a).toEqual(b);
  expect(a.segments).toBeGreaterThan(8);
  expect(a.segments).toBeLessThanOrEqual(96);
  expect(a.rocks).toBeGreaterThan(0);
  expect(a.rocks).toBeLessThanOrEqual(12);
  expect(a.positions.every(Number.isFinite)).toBe(true);
  for (let i = 0; i < a.positions.length; i += 3) {
    expect(Math.hypot(a.positions[i] - 4, a.positions[i + 2] - 4)).toBeGreaterThan(2.45);
    expect(a.positions[i + 1] - 12).toBeLessThan(0.65);
  }
  expect(JSON.stringify(source)).toBe(before);
});
it('does not put a square berm on a sector boundary or decorate a buried cave roof', () => {
  const source = cavity(-4, 2);
  expect(buildRimGeometry(source, () => 0).segments).toBe(0);
  expect(buildRimGeometry(source, () => 0).rocks).toBe(0);
});

it('bounds spoil and every support probe even when a Boolean mouth edge is fourteen metres long', () => {
  const source: DetailSurface = {
    positions: [1, 0, 8, 15, 0, 8, 8, 0, 9, 8, -1, 7],
    indices: [0, 1, 2, 1, 0, 3],
    depths: [0, 0, 0, 1],
    normals: Array(12).fill(0),
    origin: { x: 0, y: 0, z: 0 },
    width: 16,
    depth: 16,
  };
  let probes = 0,
    reach = 0;
  const rim = buildRimGeometry(source, (x, z) => {
    probes++;
    reach = Math.max(reach, Math.hypot(x - 8, z - 8));
    return 0;
  });
  expect(probes).toBeGreaterThan(0);
  expect(reach).toBeLessThan(2);
  for (let i = 0; i < rim.positions.length; i += 3)
    expect(Math.hypot(rim.positions[i] - 8, rim.positions[i + 2] - 8)).toBeLessThan(2);
});

it('keeps mounds, stones and ambient visibility identical after an engine-origin rebase', () => {
  const first = cavity();
  first.seedOrigin = { x: 32, z: 64 };
  const rebased = { ...first, origin: { x: 100, y: first.origin.y, z: -200 } };
  expect(buildRimGeometry(rebased, () => 0)).toEqual(buildRimGeometry(first, () => 0));
  expect(surfaceOcclusion([rebased], () => 0)[0]).toEqual(surfaceOcclusion([first], () => 0)[0]);
});
it('uses actual closed cave geometry to occlude ambient light while leaving intact ground fully exposed', () => {
  const source = cavity(-4, 2),
    before = JSON.stringify(source),
    ao = surfaceOcclusion([source], () => 0)[0];
  const cut = Array.from(ao).filter((_, i) => source.depths[i] > 0.3);
  expect(Math.min(...cut)).toBeLessThan(0.8);
  expect(Array.from(ao).every((v) => v >= 0.279 && v <= 1)).toBe(true);
  for (let i = 0; i < ao.length; i++) if (source.depths[i] < 0.03) expect(ao[i]).toBe(1);
  expect(JSON.stringify(source)).toBe(before);
});
it('binds each sector offset on every draw even when the PBR material is cached', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    material = new PBRMaterial('shared', scene);
  const plugin = new TerrainBiomePlugin(material, {} as never, {} as never, {} as never);
  const mesh = MeshBuilder.CreateGround('sector', {}, scene);
  mesh.material = material;
  mesh.metadata = { nativeTerrainOffset: { x: 8, y: -32, z: 24 } };
  const ubo = (material as any)._uniformBuffer,
    write = vi.spyOn(ubo, 'updateFloat3').mockImplementation(() => undefined);
  try {
    (material as any)._callbackPluginEventHardBindForSubMesh({ subMesh: mesh.subMeshes[0] });
    expect(write).toHaveBeenCalledWith('tbSectorOffset', 8, -32, 24);
    mesh.metadata.nativeTerrainOffset = { x: 16, y: -31, z: 24 };
    write.mockClear();
    (material as any)._callbackPluginEventHardBindForSubMesh({ subMesh: mesh.subMeshes[0] });
    expect(write).toHaveBeenCalledWith('tbSectorOffset', 16, -31, 24);
    expect(plugin.registerForExtraEvents).toBe(true);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it('never suspends spoil across an overlapping mouth or a narrow unsupported bridge', () => {
  const s = cavity(),
    support = excavationRimSupport([s], () => 0);
  expect(support(4, 4)).toBeUndefined();
  expect(support(0.1, 0.1)).toBeCloseTo(0);
  const original = buildRimGeometry(s, () => 0);
  const noSupport = buildRimGeometry(s, () => undefined);
  expect(noSupport.positions).toHaveLength(0);
  const overlap = buildRimGeometry(s, (x, z) => (x > 4 ? undefined : support(x, z)));
  expect(overlap.segments).toBeLessThan(original.segments);
  for (let i = 0; i < overlap.positions.length; i += 3)
    expect(overlap.positions[i]).toBeLessThan(4.1);
});

it('shares stable ambient visibility across sector ownership, order and engine rebasing', async () => {
  const { stitchExcavationNormals, exposedExcavationIndices } = await import(
    '@/models/terrain/ExcavationNormals'
  );
  const step = 128 / 127,
    size = 8 * step;
  const height = (x: number, z: number) => 0.2 * Math.sin(x / 5) * Math.cos(z / 7);
  const cuts = [-2.2, 2.2].map((dx, i) => ({
    id: `two-overlapping-old-cuts-${i}`,
    center: { x: size + dx, y: height(size, size) - 0.7, z: size },
    radius: 3.2,
  }));
  const surfaces = [0, size].flatMap((x) =>
    [0, size].map((z) => {
      const heights = Array.from({ length: 81 }, (_, i) =>
        height(x + (i % 9) * step, z + Math.floor(i / 9) * step)
      );
      const origin = { x, y: Math.min(...heights) - 32, z };
      const data = buildVolumePatch({
        key: `ao-join-${x}-${z}`,
        origin,
        width: size,
        depth: size,
        nx: 9,
        nz: 9,
        heights,
        cuts,
      });
      const normals: number[] = [];
      VertexData.ComputeNormals(data.positions, data.indices, normals);
      const depths = Array.from({ length: data.positions.length / 3 }, (_, i) =>
        Math.max(
          0,
          height(x + data.positions[i * 3], z + data.positions[i * 3 + 2]) -
            data.positions[i * 3 + 1] -
            origin.y
        )
      );
      return {
        positions: data.positions,
        indices: exposedExcavationIndices(data.positions, data.indices, size, size, depths, false),
        normals,
        depths,
        origin,
        seedOrigin: { x, z },
        width: size,
        depth: size,
      };
    })
  );
  stitchExcavationNormals(surfaces);
  const before = JSON.stringify(surfaces),
    ao = surfaceOcclusion(surfaces, height);
  const shared = new Map<string, { s: number; v: number }[]>();
  surfaces.forEach((s, index) =>
    s.depths.forEach((d, v) => {
      if (d < 0.03) return;
      const key = [
        s.positions[v * 3] + s.origin.x,
        s.positions[v * 3 + 1] + s.origin.y,
        s.positions[v * 3 + 2] + s.origin.z,
      ]
        .map((n) => Math.round(n * 10000))
        .join(':');
      const rows = shared.get(key) ?? [];
      rows.push({ s: index, v });
      shared.set(key, rows);
    })
  );
  let joined = 0;
  for (const rows of shared.values())
    for (const a of rows)
      for (const b of rows)
        if (a.s !== b.s) {
          joined++;
          expect(Math.abs(ao[a.s][a.v] - ao[b.s][b.v])).toBeLessThan(1e-6);
        }
  expect(joined).toBeGreaterThan(10);
  const reverse = surfaceOcclusion([...surfaces].reverse(), height).reverse();
  expect(reverse).toEqual(ao);
  const rebased = surfaces.map((s) => ({
    ...s,
    origin: { ...s.origin, x: s.origin.x + 109.123, z: s.origin.z - 270.456 },
  }));
  expect(surfaceOcclusion(rebased, (x, z) => height(x - 109.123, z + 270.456))).toEqual(ao);
  expect(JSON.stringify(surfaces)).toBe(before);
});

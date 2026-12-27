import { describe, it, expect, vi, afterEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Mesh, NullEngine, Scene, VertexBuffer, VertexData } from '@babylonjs/core';
import { buildTerrainMeshBuffers, copyEdgeNormalsToSkirt } from '@/models/terrain/HeightmapParser';
import {
  computeTerrainSurfaceNormals,
  captureTerrainEdgeNormals,
  stitchTerrainNormalEdges,
  type TerrainNormalPatch,
} from '@/models/terrain/TerrainNormals';
import TerrainModificationManager from '@/models/terrain/TerrainModificationManager';

vi.mock('idb', () => ({
  openDB: vi.fn(async () => ({ get: async () => undefined, put: async () => undefined })),
}));

afterEach(() => vi.useRealTimers());

describe('terrain surface normals', () => {
  it('keeps untouched perimeter shading unchanged after an interior edit', async () => {
    setActivePinia(createPinia());
    vi.useFakeTimers();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const resolution = 128;
      const mesh = new Mesh('terrain_chunk_10_20', scene);
      const buffers = buildTerrainMeshBuffers({
        heightmapData: new Float32Array(resolution ** 2).fill(0.5),
        chunkX: 10,
        chunkY: 20,
        chunkSize: 128,
        resolution,
        heightScale: 512,
      });
      const initial = new Float32Array(buffers.positions.length);
      VertexData.ComputeNormals(
        buffers.positions,
        buffers.indices.subarray(0, buffers.mainIndexCount),
        initial
      );
      copyEdgeNormalsToSkirt(initial, resolution);
      mesh.setVerticesData(VertexBuffer.PositionKind, buffers.positions, true);
      mesh.setVerticesData(VertexBuffer.NormalKind, initial.slice(), true);
      mesh.setIndices(buffers.indices);
      const centerIndex = (64 * resolution + 64) * 3 + 1;
      const initialHeight = buffers.positions[centerIndex];
      const manager = TerrainModificationManager.getInstance();
      manager.setScene(scene);
      manager.modifyTerrainAtPoint('10_20', 64, 64, 3, 1);
      await vi.advanceTimersByTimeAsync(100);
      const updatedPositions = mesh.getVerticesData(VertexBuffer.PositionKind)!;
      expect(updatedPositions[centerIndex]).toBeGreaterThan(initialHeight + 0.05);
      const actual = mesh.getVerticesData(VertexBuffer.NormalKind)!;
      for (let z = 0; z < resolution; z++)
        for (let x = 0; x < resolution; x++) {
          if (x && z && x !== resolution - 1 && z !== resolution - 1) continue;
          const i = (z * resolution + x) * 3;
          for (let component = 0; component < 3; component++)
            expect(actual[i + component]).toBeCloseTo(initial[i + component], 6);
        }
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it('excludes skirt faces and keeps copied skirt normals after a border height edit', () => {
    const resolution = 8;
    const buffers = buildTerrainMeshBuffers({
      heightmapData: new Float32Array(resolution ** 2).fill(0.5),
      chunkX: 2,
      chunkY: 3,
      chunkSize: 128,
      resolution,
      heightScale: 512,
    });
    buffers.positions[3 * resolution * 3 + 1] += 1;
    const actual = computeTerrainSurfaceNormals(buffers.positions, buffers.indices, resolution);
    const expected = new Float32Array(actual.length);
    VertexData.ComputeNormals(
      buffers.positions,
      buffers.indices.subarray(0, buffers.mainIndexCount),
      expected
    );
    copyEdgeNormalsToSkirt(expected, resolution);
    expect(actual).toEqual(expected);
  });

  it('shares identical edge/corner normals without accumulating changes when neighbours reload', () => {
    const resolution = 5,
      last = resolution - 1;
    const patches = new Map<string, TerrainNormalPatch>();
    for (let z = 0; z < 2; z++)
      for (let x = 0; x < 2; x++) {
        const buffers = buildTerrainMeshBuffers({
          heightmapData: new Float32Array(resolution ** 2).fill(0.5),
          chunkX: x,
          chunkY: z,
          chunkSize: 128,
          resolution,
          heightScale: 512,
        });
        // Curved ground gives genuinely different one-sided normals on either side.
        for (let row = 0; row < resolution; row++)
          for (let col = 0; col < resolution; col++) {
            const wx = x * 128 + col * 32,
              wz = z * 128 + row * 32;
            buffers.positions[(row * resolution + col) * 3 + 1] =
              Math.sin(wx * 0.01) * 6 + Math.cos(wz * 0.02) * 3;
          }
        const sourceNormals = computeTerrainSurfaceNormals(
          buffers.positions,
          buffers.indices,
          resolution
        );
        patches.set(`${x}_${z}`, {
          chunkX: x,
          chunkZ: z,
          resolution,
          sourceEdges: captureTerrainEdgeNormals(sourceNormals, resolution),
          normals: sourceNormals.slice(),
        });
      }
    stitchTerrainNormalEdges(patches, patches.values());
    const normal = (patch: string, x: number, z: number) => [
      ...patches.get(patch)!.normals.slice((z * resolution + x) * 3, (z * resolution + x) * 3 + 3),
    ];
    for (let i = 0; i < resolution; i++) {
      expect(normal('0_0', last, i)).toEqual(normal('1_0', 0, i));
      expect(normal('0_0', i, last)).toEqual(normal('0_1', i, 0));
    }
    const corner = normal('0_0', last, last);
    expect(corner).toEqual(normal('1_1', 0, 0));
    const baseline = [...patches.values()].map((patch) => patch.normals.slice());
    for (const patch of [...patches.values()].reverse()) stitchTerrainNormalEdges(patches, [patch]);
    expect([...patches.values()].map((patch) => patch.normals)).toEqual(baseline);
    expect(Math.hypot(...corner)).toBeCloseTo(1, 6);
  });
});

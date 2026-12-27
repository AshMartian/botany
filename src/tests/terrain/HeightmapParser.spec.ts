import { describe, it, expect } from 'vitest';
import { createNoise2D } from 'simplex-noise';
import alea from 'alea';
import {
  parseRaw16BitHeightmap,
  computeSubtleSurfaceNoise,
  buildTerrainMeshBuffers,
  generateProceduralHeightmap,
  syncSkirtVertexHeights,
  DEFAULT_TERRAIN_SKIRT_DEPTH,
} from '@/models/terrain/HeightmapParser';

describe('HeightmapParser', () => {
  it('parses a 16-bit little-endian heightmap with Z-flipped orientation', () => {
    // 2x2 grid = 4 pixels = 8 bytes
    const buffer = new ArrayBuffer(8);
    const view = new Uint8Array(buffer);
    // Row 0 in file (maps to z = 1): (0,1) = 0, (1,1) = 65535
    view[0] = 0;
    view[1] = 0;
    view[2] = 255;
    view[3] = 255;
    // Row 1 in file (maps to z = 0): (0,0) = 256 (1*256), (1,0) = 32768 (128*256)
    view[4] = 0;
    view[5] = 1;
    view[6] = 0;
    view[7] = 128;

    const result = parseRaw16BitHeightmap(buffer);
    expect(result.resolution).toBe(2);
    expect(result.min).toBe(0);
    expect(result.max).toBe(1);
    // z = 0, x = 0 -> index 0
    expect(result.data[0]).toBeCloseTo(256 / 65535, 5);
    // z = 0, x = 1 -> index 1
    expect(result.data[1]).toBeCloseTo(32768 / 65535, 5);
    // z = 1, x = 0 -> index 2
    expect(result.data[2]).toBe(0);
    // z = 1, x = 1 -> index 3
    expect(result.data[3]).toBe(1);
  });

  it('throws on non-square or empty heightmap buffers', () => {
    expect(() => parseRaw16BitHeightmap(new ArrayBuffer(0))).toThrow();
    expect(() => parseRaw16BitHeightmap(new ArrayBuffer(6))).toThrow();
  });

  it('produces deterministic surface noise in [0, 1]', () => {
    const a = computeSubtleSurfaceNoise(123.4, 567.8);
    const b = computeSubtleSurfaceNoise(123.4, 567.8);
    expect(a).toBe(b);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThanOrEqual(1);
  });

  it('preserves main grid vertex indices 0..res*res-1 and appends downward perimeter skirts', () => {
    const resolution = 4;
    const chunkSize = 128;
    const heightmapData = new Float32Array(resolution * resolution).fill(0.5);

    const { positions, indices, uvs, mainVertexCount, mainIndexCount } = buildTerrainMeshBuffers({
      heightmapData,
      chunkX: 1,
      chunkY: 2,
      chunkSize,
      resolution,
      heightScale: 100,
    });

    expect(positions).toBeInstanceOf(Float32Array);
    expect(indices).toBeInstanceOf(Uint32Array);
    expect(uvs).toBeInstanceOf(Float32Array);

    const expectedMainVertices = resolution * resolution;
    const expectedSkirtVertices = 4 * resolution;
    const expectedMainIndices = (resolution - 1) * (resolution - 1) * 6;
    const expectedSkirtIndices = 4 * (resolution - 1) * 6;

    expect(mainVertexCount).toBe(expectedMainVertices);
    expect(mainIndexCount).toBe(expectedMainIndices);
    expect(positions.length).toBe((expectedMainVertices + expectedSkirtVertices) * 3);
    expect(uvs.length).toBe((expectedMainVertices + expectedSkirtVertices) * 2);
    expect(indices.length).toBe(expectedMainIndices + expectedSkirtIndices);

    // Main grid vertex indices z * resolution + x remain 100% preserved
    const spacing = chunkSize / (resolution - 1);
    for (let z = 0; z < resolution; z++) {
      for (let x = 0; x < resolution; x++) {
        const idx = z * resolution + x;
        const expectedX = x === resolution - 1 ? chunkSize : x * spacing;
        const expectedZ = z === resolution - 1 ? chunkSize : z * spacing;
        expect(positions[idx * 3]).toBe(Math.fround(expectedX));
        expect(positions[idx * 3 + 2]).toBe(Math.fround(expectedZ));
        expect(uvs[idx * 2]).toBe(Math.fround(x / (resolution - 1)));
        expect(uvs[idx * 2 + 1]).toBe(Math.fround(z / (resolution - 1)));
      }
    }

    // Detail stays within its amplitude on both border and interior vertices.
    expect(positions[1]).toBeGreaterThanOrEqual(50);
    expect(positions[1]).toBeLessThanOrEqual(55);
    const interiorIdx = (1 * resolution + 1) * 3 + 1;
    expect(positions[interiorIdx]).toBeGreaterThanOrEqual(50);
    expect(positions[interiorIdx]).toBeLessThanOrEqual(55);

    // Skirt vertices along all 4 perimeter edges must sit exactly DEFAULT_TERRAIN_SKIRT_DEPTH below edge vertices
    const southStart = expectedMainVertices;
    const northStart = expectedMainVertices + resolution;
    const westStart = expectedMainVertices + 2 * resolution;
    const eastStart = expectedMainVertices + 3 * resolution;

    for (let i = 0; i < resolution; i++) {
      const pairs: Array<[number, number]> = [
        [i, southStart + i],
        [(resolution - 1) * resolution + i, northStart + i],
        [i * resolution, westStart + i],
        [i * resolution + (resolution - 1), eastStart + i],
      ];
      for (const [edgeIdx, skirtIdx] of pairs) {
        expect(positions[skirtIdx * 3]).toBe(positions[edgeIdx * 3]);
        expect(positions[skirtIdx * 3 + 1]).toBeCloseTo(
          positions[edgeIdx * 3 + 1] - DEFAULT_TERRAIN_SKIRT_DEPTH,
          6
        );
        expect(positions[skirtIdx * 3 + 2]).toBe(positions[edgeIdx * 3 + 2]);
      }
    }

    // All indices must reference valid vertices
    const totalVertices = expectedMainVertices + expectedSkirtVertices;
    for (let i = 0; i < indices.length; i++) {
      expect(indices[i]).toBeGreaterThanOrEqual(0);
      expect(indices[i]).toBeLessThan(totalVertices);
    }
  });

  it.each([
    [70, 38],
    [71, 38],
    [69, 38],
    [70, 37],
  ])(
    'keeps the offline mountain slopes broad and continuous near the surveyed site at %i,%i',
    (chunkX, chunkY) => {
      const resolution = 128;
      const grid = { chunkX, chunkY, resolution, chunkSize: 128 };
      const heightmapData = generateProceduralHeightmap({
        ...grid,
        noise2D: createNoise2D(alea('mars_global_terrain')),
      });
      const { positions } = buildTerrainMeshBuffers({ ...grid, heightmapData, heightScale: 512 });
      let low = Infinity,
        high = -Infinity,
        maxStep = 0,
        maxBend = 0;
      function measure(i: number, stride: number, distanceToEdge: number) {
        if (distanceToEdge === 0) return;
        const rise = positions[i] - positions[i - stride];
        maxStep = Math.max(maxStep, Math.abs(rise));
        if (distanceToEdge >= 2) {
          const previousRise = positions[i - stride] - positions[i - 2 * stride];
          maxBend = Math.max(maxBend, Math.abs(rise - previousRise));
        }
      }
      // Survey the rendered grid, including surface detail but excluding skirts.
      for (let z = 0; z < resolution; z++) {
        for (let x = 0; x < resolution; x++) {
          const i = 3 * (z * resolution + x) + 1;
          const y = positions[i];
          low = Math.min(low, y);
          high = Math.max(high, y);
          measure(i, 3, x);
          measure(i, 3 * resolution, z);
        }
      }
      expect(high - low).toBeGreaterThan(30);
      expect(high - low).toBeLessThan(60);
      expect(maxStep).toBeLessThan(1.2);
      expect(maxBend).toBeLessThan(0.1);
    }
  );

  it('produces identical edge heights across adjacent chunks on shared X and Z borders', () => {
    const resolution = 16;
    const chunkSize = 128;
    const heightScale = 512;
    const deterministicNoise = (x: number, y: number) =>
      Math.sin(x * 1.7 + y * 0.9) * Math.cos(y * 1.3 - x * 0.4);

    const makeChunk = (chunkX: number, chunkY: number) => {
      const heightmapData = generateProceduralHeightmap({
        chunkX,
        chunkY,
        chunkSize,
        resolution,
        noise2D: deterministicNoise,
      });
      return buildTerrainMeshBuffers({
        heightmapData,
        chunkX,
        chunkY,
        chunkSize,
        resolution,
        heightScale,
      });
    };

    const base = makeChunk(10, 20);
    const east = makeChunk(11, 20);
    const north = makeChunk(10, 21);

    // Shared X border: east edge of (10, 20) === west edge of (11, 20)
    for (let z = 0; z < resolution; z++) {
      const baseEastIdx = (z * resolution + (resolution - 1)) * 3 + 1;
      const eastWestIdx = (z * resolution + 0) * 3 + 1;
      expect(base.positions[baseEastIdx]).toBe(east.positions[eastWestIdx]);
    }

    // Shared Z border: north edge of (10, 20) === south edge of (10, 21)
    for (let x = 0; x < resolution; x++) {
      const baseNorthIdx = ((resolution - 1) * resolution + x) * 3 + 1;
      const northSouthIdx = (0 * resolution + x) * 3 + 1;
      expect(base.positions[baseNorthIdx]).toBe(north.positions[northSouthIdx]);
    }
  });

  it.each(['X', 'Z'] as const)(
    'keeps surface slopes continuous across a shared %s border and four-patch corner',
    (axis) => {
      const resolution = 128;
      const size = 128;
      const last = resolution - 1;
      const make = (chunkX: number, chunkY: number) =>
        buildTerrainMeshBuffers({
          heightmapData: new Float32Array(resolution * resolution).fill(0.5),
          chunkX,
          chunkY,
          chunkSize: size,
          resolution,
          heightScale: 512,
        }).positions;
      const base = make(10, 20);
      const neighbor = axis === 'X' ? make(11, 20) : make(10, 21);
      const height = (p: Float32Array, along: number, across: number) =>
        p[(axis === 'X' ? across * resolution + along : along * resolution + across) * 3 + 1];

      // A smooth source must stay smooth across the seam, including its endpoints.
      // Equal edge heights alone also pass for a grid of deep V-shaped trenches.
      for (const across of [0, 1, 64, last - 1, last]) {
        const edge = height(base, last, across);
        expect(edge).toBe(height(neighbor, 0, across));
        const incoming = edge - height(base, last - 1, across);
        const outgoing = height(neighbor, 1, across) - edge;
        expect(Math.abs(outgoing - incoming)).toBeLessThan(0.02);
      }
    }
  );

  it('syncs perimeter skirt vertex heights after edge stitching updates', () => {
    const resolution = 4;
    const heightmapData = new Float32Array(resolution * resolution).fill(0.5);
    const { positions, mainVertexCount } = buildTerrainMeshBuffers({
      heightmapData,
      chunkX: 0,
      chunkY: 0,
      chunkSize: 128,
      resolution,
      heightScale: 100,
      skirtDepth: 15,
    });

    // Simulate stitching the north-east corner (x = res-1, z = res-1) upward by +10
    const neIdx = (resolution - 1) * resolution + (resolution - 1);
    const raisedHeight = positions[neIdx * 3 + 1] + 10;
    positions[neIdx * 3 + 1] = raisedHeight;

    syncSkirtVertexHeights(positions, resolution, 15);

    const northSkirtNe = mainVertexCount + resolution + (resolution - 1);
    const eastSkirtNe = mainVertexCount + 3 * resolution + (resolution - 1);
    expect(positions[northSkirtNe * 3 + 1]).toBeCloseTo(raisedHeight - 15, 5);
    expect(positions[eastSkirtNe * 3 + 1]).toBeCloseTo(raisedHeight - 15, 5);
  });
});

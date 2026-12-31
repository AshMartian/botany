import { describe, it, expect } from 'vitest';
import {
  sampleGridHeightTriangle,
  sampleGridHeightBilinear,
  rayMarchHeightfield,
} from '@/models/terrain/TerrainHeightSampler';

function makeGridPositions(
  resolution: number,
  chunkSize: number,
  heightFn: (x: number, z: number) => number,
  appendSkirt = false
): Float32Array {
  const mainVertexCount = resolution * resolution;
  const totalVertexCount = appendSkirt ? mainVertexCount + 4 * resolution : mainVertexCount;
  const positions = new Float32Array(totalVertexCount * 3);
  const spacing = chunkSize / (resolution - 1);

  for (let z = 0; z < resolution; z++) {
    const localZ = z === resolution - 1 ? chunkSize : z * spacing;
    for (let x = 0; x < resolution; x++) {
      const localX = x === resolution - 1 ? chunkSize : x * spacing;
      const idx = (z * resolution + x) * 3;
      positions[idx] = localX;
      positions[idx + 1] = heightFn(localX, localZ);
      positions[idx + 2] = localZ;
    }
  }

  if (appendSkirt) {
    // Fill appended skirt vertices with extreme negative heights to verify they are ignored
    for (let i = mainVertexCount; i < totalVertexCount; i++) {
      positions[i * 3] = 0;
      positions[i * 3 + 1] = -999;
      positions[i * 3 + 2] = 0;
    }
  }

  return positions;
}

describe('TerrainHeightSampler', () => {
  describe('sampleGridHeightBilinear', () => {
    const resolution = 5;
    const chunkSize = 4; // spacing = 1.0

    it('returns exact corner heights and ignores appended skirt vertices', () => {
      // Corner heights: (0,0)=10, (4,0)=20, (0,4)=30, (4,4)=40
      const positions = makeGridPositions(
        resolution,
        chunkSize,
        (x, z) => 10 + 2.5 * x + 5 * z,
        true
      );

      expect(sampleGridHeightBilinear(positions, resolution, chunkSize, 0, 0)).toBeCloseTo(10, 6);
      expect(sampleGridHeightBilinear(positions, resolution, chunkSize, chunkSize, 0)).toBeCloseTo(
        20,
        6
      );
      expect(sampleGridHeightBilinear(positions, resolution, chunkSize, 0, chunkSize)).toBeCloseTo(
        30,
        6
      );
      expect(
        sampleGridHeightBilinear(positions, resolution, chunkSize, chunkSize, chunkSize)
      ).toBeCloseTo(40, 6);
    });

    it('accurately bilinearly interpolates center and interior points', () => {
      // 2x2 single cell with distinct corner heights:
      // (0,0)=0, (10,0)=10, (0,10)=20, (10,10)=60
      const positions = new Float32Array([0, 0, 0, 10, 10, 0, 0, 20, 10, 10, 60, 10]);

      // Center (5, 5): average of 0, 10, 20, 60 = 22.5
      expect(sampleGridHeightBilinear(positions, 2, 10, 5, 5)).toBeCloseTo(22.5, 6);

      // Quarter point (2.5, 7.5):
      // fx = 0.25, fz = 0.75
      // h0 = 0 + (10 - 0) * 0.25 = 2.5
      // h1 = 20 + (60 - 20) * 0.25 = 30
      // h  = 2.5 + (30 - 2.5) * 0.75 = 23.125
      expect(sampleGridHeightBilinear(positions, 2, 10, 2.5, 7.5)).toBeCloseTo(23.125, 6);
    });

    it('returns null for out-of-bounds coordinates or invalid inputs', () => {
      const positions = makeGridPositions(resolution, chunkSize, () => 5);

      expect(sampleGridHeightBilinear(positions, resolution, chunkSize, -0.01, 2)).toBeNull();
      expect(sampleGridHeightBilinear(positions, resolution, chunkSize, 2, -0.01)).toBeNull();
      expect(
        sampleGridHeightBilinear(positions, resolution, chunkSize, chunkSize + 0.01, 2)
      ).toBeNull();
      expect(
        sampleGridHeightBilinear(positions, resolution, chunkSize, 2, chunkSize + 0.01)
      ).toBeNull();
      expect(sampleGridHeightBilinear(positions, resolution, chunkSize, Number.NaN, 2)).toBeNull();
      expect(sampleGridHeightBilinear(new Float32Array(3), resolution, chunkSize, 1, 1)).toBeNull();
    });
  });

  describe('rayMarchHeightfield', () => {
    it('hits a flat plane accurately', () => {
      const groundY = 12.5;
      const origin = { x: 0, y: 22.5, z: 0 };
      // 45 degrees downward along +X
      const invSqrt2 = Math.SQRT1_2;
      const direction = { x: invSqrt2, y: -invSqrt2, z: 0 };

      const hit = rayMarchHeightfield({
        origin,
        direction,
        maxDistance: 35,
        sampleHeight: () => ({ y: groundY, chunkId: '10_20' }),
      });

      expect(hit).not.toBeNull();
      const expectedDist = 10 * Math.SQRT2;
      expect(hit!.chunkId).toBe('10_20');
      expect(hit!.y).toBeCloseTo(groundY, 5);
      expect(Math.abs(hit!.distance - expectedDist)).toBeLessThan(0.02);
      expect(Math.abs(hit!.x - 10)).toBeLessThan(0.02);
      expect(Math.abs(hit!.z - 0)).toBeLessThan(0.02);
    });

    it('hits a sloped plane within 0.02m of the exact intersection', () => {
      // Plane: y = 2 + 0.4 * x - 0.25 * z
      const slopeHeight = (x: number, z: number) => 2 + 0.4 * x - 0.25 * z;
      const origin = { x: 1, y: 15, z: 2 };
      const rawDir = { x: 0.6, y: -0.7, z: 0.35 };
      const len = Math.hypot(rawDir.x, rawDir.y, rawDir.z);
      const dx = rawDir.x / len;
      const dy = rawDir.y / len;
      const dz = rawDir.z / len;

      // Exact analytical intersection:
      // origin.y + t * dy = 2 + 0.4 * (origin.x + t * dx) - 0.25 * (origin.z + t * dz)
      const lhsConst = origin.y - (2 + 0.4 * origin.x - 0.25 * origin.z);
      const tCoeff = 0.4 * dx - 0.25 * dz - dy;
      const exactT = lhsConst / tCoeff;
      const exactX = origin.x + dx * exactT;
      const exactY = origin.y + dy * exactT;
      const exactZ = origin.z + dz * exactT;

      const hit = rayMarchHeightfield({
        origin,
        direction: rawDir,
        maxDistance: 35,
        sampleHeight: (x, z) => ({ y: slopeHeight(x, z), chunkId: x >= 10 ? '1_0' : '0_0' }),
      });

      expect(hit).not.toBeNull();
      expect(Math.abs(hit!.distance - exactT)).toBeLessThan(0.02);
      const posError = Math.hypot(hit!.x - exactX, hit!.y - exactY, hit!.z - exactZ);
      expect(posError).toBeLessThan(0.02);
      expect(hit!.chunkId).toBe(exactX >= 10 ? '1_0' : '0_0');
    });

    it('returns null when pointing upward away from the ground', () => {
      const hit = rayMarchHeightfield({
        origin: { x: 0, y: 10, z: 0 },
        direction: { x: 0.5, y: 0.5, z: 0 },
        maxDistance: 35,
        sampleHeight: () => ({ y: 0, chunkId: '0_0' }),
      });

      expect(hit).toBeNull();
    });

    it('returns null when ground is beyond maxDistance', () => {
      const hit = rayMarchHeightfield({
        origin: { x: 0, y: 50, z: 0 },
        direction: { x: 0, y: -1, z: 0 },
        maxDistance: 35,
        sampleHeight: () => ({ y: 0, chunkId: '0_0' }),
      });

      expect(hit).toBeNull();
    });

    it('returns null when terrain is unloaded (sampleHeight returns null)', () => {
      const hit = rayMarchHeightfield({
        origin: { x: 0, y: 10, z: 0 },
        direction: { x: 0, y: -1, z: 0 },
        maxDistance: 35,
        sampleHeight: () => null,
      });

      expect(hit).toBeNull();
    });
  });
});

it('samples each indexed triangle of a saddle instead of a bilinear surface', () => {
  const p = [0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 4, 1];
  expect(sampleGridHeightTriangle(p, 2, 1, 0.75, 0.25)).toBeCloseTo(1);
  expect(sampleGridHeightTriangle(p, 2, 1, 0.25, 0.75)).toBeCloseTo(1);
  expect(sampleGridHeightBilinear(p, 2, 1, 0.75, 0.25)).toBeCloseTo(0.75);
});

import { describe, it, expect } from 'vitest';
import {
  buildIronOreVertexData,
  buildIceVentVertexData,
  chipRockPositionsAtPoint,
  generateIronOreTextureBuffers,
  generateIceVentTextureBuffers,
} from '@/models/terrain/spawners/ProceduralRockBuilder';

function assertValidGeometry(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  normals: ArrayLike<number>,
  uvs: ArrayLike<number>
) {
  expect(positions.length).toBeGreaterThan(0);
  expect(positions.length % 3).toBe(0);
  expect(indices.length).toBeGreaterThan(0);
  expect(indices.length % 3).toBe(0);
  expect(normals.length).toBe(positions.length);
  expect(uvs.length).toBe((positions.length / 3) * 2);

  // Every position and UV must be finite
  for (let i = 0; i < positions.length; i++) {
    expect(Number.isFinite(positions[i])).toBe(true);
  }
  for (let i = 0; i < uvs.length; i++) {
    expect(Number.isFinite(uvs[i])).toBe(true);
  }

  // Every normal must be finite and unit-length
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    expect(Number.isFinite(len)).toBe(true);
    expect(len).toBeCloseTo(1.0, 4);
  }

  // Verify non-degenerate triangles (area > 0)
  let nonDegenerateCount = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i] * 3;
    const i1 = indices[i + 1] * 3;
    const i2 = indices[i + 2] * 3;

    const e1x = positions[i1] - positions[i0];
    const e1y = positions[i1 + 1] - positions[i0 + 1];
    const e1z = positions[i1 + 2] - positions[i0 + 2];

    const e2x = positions[i2] - positions[i0];
    const e2y = positions[i2 + 1] - positions[i0 + 1];
    const e2z = positions[i2 + 2] - positions[i0 + 2];

    const cx = e1y * e2z - e1z * e2y;
    const cy = e1z * e2x - e1x * e2z;
    const cz = e1x * e2y - e1y * e2x;
    const doubleArea = Math.hypot(cx, cy, cz);

    expect(doubleArea).toBeGreaterThan(1e-6);
    nonDegenerateCount++;
  }
  expect(nonDegenerateCount).toBe(indices.length / 3);
}

describe('ProceduralRockBuilder', () => {
  it('generates deterministic iron ore geometry with valid normals and non-degenerate triangles', () => {
    const a = buildIronOreVertexData({ size: 1.4, seed: 'iron_0_0_1', subdivisions: 3 });
    const b = buildIronOreVertexData({ size: 1.4, seed: 'iron_0_0_1', subdivisions: 3 });
    const c = buildIronOreVertexData({ size: 1.4, seed: 'iron_0_0_2', subdivisions: 3 });

    expect(a.positions).toBeTruthy();
    expect(a.indices).toBeTruthy();
    expect(a.normals).toBeTruthy();
    expect(a.uvs).toBeTruthy();

    assertValidGeometry(a.positions!, a.indices!, a.normals!, a.uvs!);

    // Exact determinism for same seed
    expect(Array.from(a.positions!)).toEqual(Array.from(b.positions!));
    expect(Array.from(a.normals!)).toEqual(Array.from(b.normals!));

    // Different seed produces distinct rock silhouette
    expect(Array.from(a.positions!)).not.toEqual(Array.from(c.positions!));
  });

  it('uses higher subdivision count for iron deposits than loose iron chunks', () => {
    const deposit = buildIronOreVertexData({
      size: 1.2,
      seed: 'iron_deposit',
      subdivisions: 3,
      flattenBottom: true,
    });
    const loose = buildIronOreVertexData({
      size: 0.3,
      seed: 'iron_loose',
      subdivisions: 2,
      flattenBottom: false,
    });

    assertValidGeometry(deposit.positions!, deposit.indices!, deposit.normals!, deposit.uvs!);
    assertValidGeometry(loose.positions!, loose.indices!, loose.normals!, loose.uvs!);

    expect(deposit.positions!.length).toBeGreaterThan(loose.positions!.length);
    // Deposits have flattened bottoms (minimum Y should be shallower than -size)
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 1; i < deposit.positions!.length; i += 3) {
      minY = Math.min(minY, deposit.positions![i]);
      maxY = Math.max(maxY, deposit.positions![i]);
    }
    expect(Math.abs(minY)).toBeLessThan(maxY * 1.15);
  });

  it('generates deterministic ice-vent crater-rim mound geometry with valid normals', () => {
    const ventA = buildIceVentVertexData({ size: 1.0, seed: 'water_0_0_0', subdivisions: 4 });
    const ventB = buildIceVentVertexData({ size: 1.0, seed: 'water_0_0_0', subdivisions: 4 });
    const ventC = buildIceVentVertexData({ size: 1.0, seed: 'water_1_2_0', subdivisions: 4 });

    assertValidGeometry(ventA.positions!, ventA.indices!, ventA.normals!, ventA.uvs!);
    expect(Array.from(ventA.positions!)).toEqual(Array.from(ventB.positions!));
    expect(Array.from(ventA.positions!)).not.toEqual(Array.from(ventC.positions!));

    // Verify crater-rim profile: rim vertices around r ~= 0.45..0.65 rise higher than center top vertices
    const pos = ventA.positions!;
    let centerTopSum = 0;
    let centerTopCount = 0;
    let rimTopSum = 0;
    let rimTopCount = 0;

    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i];
      const y = pos[i + 1];
      const z = pos[i + 2];
      if (y <= 0) continue;
      const r = Math.hypot(x, z);
      if (r < 0.25) {
        centerTopSum += y;
        centerTopCount++;
      } else if (r > 0.4 && r < 0.72) {
        rimTopSum += y;
        rimTopCount++;
      }
    }

    expect(centerTopCount).toBeGreaterThan(0);
    expect(rimTopCount).toBeGreaterThan(0);
    expect(rimTopSum / rimTopCount).toBeGreaterThan(centerTopSum / centerTopCount);
  });

  it('generates deterministic iron-ore and ice-vent procedural PBR texture buffers', () => {
    const ironA = generateIronOreTextureBuffers(64, 'test_iron');
    const ironB = generateIronOreTextureBuffers(64, 'test_iron');
    expect(ironA.albedo.length).toBe(64 * 64 * 4);
    expect(ironA.metallicRoughness.length).toBe(64 * 64 * 4);
    expect(ironA.normal.length).toBe(64 * 64 * 4);
    expect(Array.from(ironA.albedo)).toEqual(Array.from(ironB.albedo));

    // Metallic channel (B) should have contrast between oxidized rust and metallic iron veins
    let minMetal = 255;
    let maxMetal = 0;
    for (let i = 2; i < ironA.metallicRoughness.length; i += 4) {
      minMetal = Math.min(minMetal, ironA.metallicRoughness[i]);
      maxMetal = Math.max(maxMetal, ironA.metallicRoughness[i]);
    }
    expect(maxMetal - minMetal).toBeGreaterThan(80);

    const ice = generateIceVentTextureBuffers(64, 'test_ice');
    expect(ice.albedo.length).toBe(64 * 64 * 4);
    expect(ice.normal.length).toBe(64 * 64 * 4);
    // Tangent-space normal map Z channel should remain positive (> 127)
    for (let i = 2; i < ice.normal.length; i += 4) {
      expect(ice.normal[i]).toBeGreaterThan(127);
    }
  });

  describe('chipRockPositionsAtPoint', () => {
    it('moves vertices near localHitPoint inward toward the rock center while leaving distant opposite vertices untouched', () => {
      const vd = buildIronOreVertexData({
        size: 1.5,
        seed: 'iron_chip_test_1',
        subdivisions: 3,
        flattenBottom: true,
      });

      const original = new Float32Array(vd.positions as ArrayLike<number>);
      const positions = new Float32Array(original);
      const indices = vd.indices!;

      // Compute centroid and find an upper-side vertex (+X) as our local hit point
      const vertexCount = original.length / 3;
      let cx = 0;
      let cy = 0;
      let cz = 0;
      let minBaseY = Infinity;
      let hitIdx = -1;
      let bestX = -Infinity;

      for (let i = 0; i < original.length; i += 3) {
        const x = original[i];
        const y = original[i + 1];
        const z = original[i + 2];
        cx += x;
        cy += y;
        cz += z;
        if (y < minBaseY) minBaseY = y;
        if (y > 0.15 && x > bestX) {
          bestX = x;
          hitIdx = i;
        }
      }
      cx /= vertexCount;
      cy /= vertexCount;
      cz /= vertexCount;

      expect(hitIdx).toBeGreaterThanOrEqual(0);
      const localHitPoint = {
        x: original[hitIdx],
        y: original[hitIdx + 1],
        z: original[hitIdx + 2],
      };

      const chipRadius = 0.75;
      const result = chipRockPositionsAtPoint({
        positions,
        indices,
        localHitPoint,
        chipRadius,
        chipDepth: 0.25,
        seed: 'iron_chip_test_1_hit_1',
        minBaseY,
      });

      expect(result.modifiedCount).toBeGreaterThan(0);

      let movedInwardCount = 0;
      let oppositeUntouchedCount = 0;

      for (let i = 0; i < original.length; i += 3) {
        const ox = original[i];
        const oy = original[i + 1];
        const oz = original[i + 2];
        const nx = positions[i];
        const ny = positions[i + 1];
        const nz = positions[i + 2];

        const distToHit = Math.hypot(
          ox - localHitPoint.x,
          oy - localHitPoint.y,
          oz - localHitPoint.z
        );

        if (distToHit < chipRadius * 0.45 && oy > minBaseY + 0.2) {
          const oldDistCenter = Math.hypot(ox - cx, oy - cy, oz - cz);
          const newDistCenter = Math.hypot(nx - cx, ny - cy, nz - cz);
          expect(newDistCenter).toBeLessThan(oldDistCenter);
          movedInwardCount++;
        } else if (distToHit > chipRadius + 0.05) {
          expect(nx).toBe(ox);
          expect(ny).toBe(oy);
          expect(nz).toBe(oz);
          oppositeUntouchedCount++;
        }
      }

      expect(movedInwardCount).toBeGreaterThan(0);
      expect(oppositeUntouchedCount).toBeGreaterThan(0);

      // Verify normals remain finite and unit-length after chipping
      expect(result.normals.length).toBe(positions.length);
      for (let i = 0; i < result.normals.length; i += 3) {
        const len = Math.hypot(result.normals[i], result.normals[i + 1], result.normals[i + 2]);
        expect(Number.isFinite(len)).toBe(true);
        expect(len).toBeCloseTo(1.0, 4);
      }
    });

    it('preserves grounded base vertices below minBaseY + 0.08 so deposits never float', () => {
      const vd = buildIronOreVertexData({
        size: 1.4,
        seed: 'iron_chip_base_guard',
        subdivisions: 3,
        flattenBottom: true,
      });

      const original = new Float32Array(vd.positions as ArrayLike<number>);
      const positions = new Float32Array(original);
      const indices = vd.indices!;

      let minBaseY = Infinity;
      let lowVertexIdx = -1;
      for (let i = 0; i < original.length; i += 3) {
        if (original[i + 1] < minBaseY) {
          minBaseY = original[i + 1];
          lowVertexIdx = i;
        }
      }

      // Aim directly at the bottom edge of the rock
      const localHitPoint = {
        x: original[lowVertexIdx],
        y: original[lowVertexIdx + 1],
        z: original[lowVertexIdx + 2],
      };

      const result = chipRockPositionsAtPoint({
        positions,
        indices,
        localHitPoint,
        chipRadius: 1.2,
        chipDepth: 0.35,
        seed: 'iron_chip_base_guard_hit',
        minBaseY,
      });

      let baseVertexCount = 0;
      for (let i = 0; i < original.length; i += 3) {
        if (original[i + 1] <= minBaseY + 0.08) {
          expect(positions[i]).toBe(original[i]);
          expect(positions[i + 1]).toBe(original[i + 1]);
          expect(positions[i + 2]).toBe(original[i + 2]);
          baseVertexCount++;
        }
      }

      expect(baseVertexCount).toBeGreaterThan(0);

      // Normals must still be finite and unit-length
      for (let i = 0; i < result.normals.length; i += 3) {
        const len = Math.hypot(result.normals[i], result.normals[i + 1], result.normals[i + 2]);
        expect(Number.isFinite(len)).toBe(true);
        expect(len).toBeCloseTo(1.0, 4);
      }
    });
  });
});

import { describe, expect, it } from 'vitest';
import { VertexData } from '@babylonjs/core';
import {
  stitchExcavationNormals,
  exposedExcavationIndices,
  copyExcavationTopNormals,
  type ExcavationNormalSurface,
} from '@/models/terrain/ExcavationNormals';

function sector(right: boolean, offset = { x: 0, y: 0, z: 0 }, fuzz = 0): ExcavationNormalSurface {
  const start = right ? 1 : 0;
  const positions = new Float32Array([
    0,
    4 + start * 0.2,
    0,
    1,
    4 + (start + 1) * 0.2,
    0,
    0,
    4 + start * 0.2 + 0.1,
    1,
    1,
    4 + (start + 1) * 0.2 + 0.1,
    1,
    right ? 0 : 1,
    0,
    0,
    right ? 0 : 1,
    0,
    1,
  ]);
  const indices = [0, 1, 3, 0, 3, 2, ...(right ? [0, 2, 5, 0, 5, 4] : [1, 5, 3, 1, 4, 5])];
  const normals = new Float32Array(positions.length);
  VertexData.ComputeNormals(positions, indices, normals);
  return {
    positions,
    indices,
    normals,
    depths: new Float32Array(6).fill(2),
    origin: { x: offset.x + start + fuzz, y: offset.y, z: offset.z },
    width: 1,
    depth: 1,
  };
}
describe('visible excavation seam normals', () => {
  it.each([0, 0.012345])(
    'excludes hidden column closures and recovers the actual sloping cut plane at offset %s',
    (n) => {
      const offset = { x: 100 + n, y: 200.75, z: -50 + n };
      const a = sector(false, offset),
        b = sector(true, offset, 0.0000005);
      const geometry = JSON.stringify([
        a.positions,
        a.indices,
        a.depths,
        b.positions,
        b.indices,
        b.depths,
      ]);
      const changed = stitchExcavationNormals([a, b]);
      expect([...changed].sort()).toEqual([0, 1]);
      const length = Math.hypot(-0.2, 1, -0.1),
        expected = [-0.2 / length, 1 / length, -0.1 / length];
      for (const [s, vs] of [
        [a, [1, 3]],
        [b, [0, 2]],
      ] as const)
        for (const v of vs)
          for (let k = 0; k < 3; k++) expect(s.normals[v * 3 + k]).toBeCloseTo(expected[k], 5);
      expect(
        JSON.stringify([a.positions, a.indices, a.depths, b.positions, b.indices, b.depths])
      ).toBe(geometry);
      const first = [Array.from(a.normals), Array.from(b.normals)];
      expect(stitchExcavationNormals([b, a]).size).toBe(0);
      expect([Array.from(a.normals), Array.from(b.normals)]).toEqual(first);
    }
  );
  it('preserves authoritative native tops and unshared cave boundaries', () => {
    const a = sector(false),
      b = sector(true);
    a.depths = new Float32Array(6);
    b.depths = new Float32Array(6);
    const before = [Array.from(a.normals), Array.from(b.normals)];
    expect(stitchExcavationNormals([a, b]).size).toBe(0);
    expect([Array.from(a.normals), Array.from(b.normals)]).toEqual(before);
    const c = sector(false);
    expect(stitchExcavationNormals([c]).size).toBe(0);
  });
  it('does not weld separate nearby walls or smooth through empty space', () => {
    const a = sector(false),
      b = sector(true, { x: 0, y: 0, z: 0 }, 0.001);
    const before = [Array.from(a.normals), Array.from(b.normals)];
    expect(stitchExcavationNormals([a, b]).size).toBe(0);
    expect([Array.from(a.normals), Array.from(b.normals)]).toEqual(before);
  });
});

describe('native terrain normal transfer', () => {
  it('retains the source triangle interpolant on both sides of the grid diagonal without touching cut faces', () => {
    const s: ExcavationNormalSurface = {
      positions: [0.25, 4, 0.75, 0.75, 4, 0.25, 0.5, 2, 0.5],
      indices: [],
      normals: [9, 9, 9, 9, 9, 9, -0.2, 0.8, 0.2],
      depths: [0, 0, 2],
      origin: { x: 10.125, y: 0, z: -5.25 },
      width: 1,
      depth: 1,
    };
    const native = {
      normals: [0, 1, 0, 0.8, 0.6, 0, 0, 0.6, 0.8, -0.4, 0.82, 0.4],
      resolution: 2,
      size: 1,
      origin: { x: 10.125, z: -5.25 },
    };
    const before = JSON.stringify([s.positions, s.depths]);
    expect(copyExcavationTopNormals(s, native)).toBe(true);
    for (const [v, weights] of [
      [0, [0.25, 0, 0.5, 0.25]],
      [1, [0.25, 0.5, 0, 0.25]],
    ] as const) {
      const expected = [0, 0, 0];
      for (let i = 0; i < 4; i++)
        for (let k = 0; k < 3; k++) expected[k] += native.normals[i * 3 + k] * weights[i];
      const len = Math.hypot(...expected);
      for (let k = 0; k < 3; k++) expect(s.normals[v * 3 + k]).toBeCloseTo(expected[k] / len, 6);
    }
    expect(Array.from(s.normals).slice(6)).toEqual([-0.2, 0.8, 0.2]);
    expect(JSON.stringify([s.positions, s.depths])).toBe(before);
    const normals = Array.from(s.normals);
    s.origin.x += 37.123456;
    s.origin.z -= 9.2234;
    native.origin.x += 37.123456;
    native.origin.z -= 9.2234;
    copyExcavationTopNormals(s, native);
    for (let i = 0; i < normals.length; i++) expect(s.normals[i]).toBeCloseTo(normals[i], 6);
  });
  it('keeps buffers intact when native normal data is not ready', () => {
    const s = sector(false),
      n = Array.from(s.normals);
    expect(
      copyExcavationTopNormals(s, { normals: [], resolution: 2, size: 1, origin: { x: 0, z: 0 } })
    ).toBe(false);
    expect(Array.from(s.normals)).toEqual(n);
  });
});

describe('cave render partitions', () => {
  it('removes only artificial sector sides/floor while retaining the actual sloping cavity surface', () => {
    const a = sector(false);
    const exposed = exposedExcavationIndices(a.positions, a.indices, 1, 1, a.depths, false);
    expect(exposed).toEqual([0, 1, 3, 0, 3, 2]);
    expect(a.indices.length).toBe(12);
    expect(
      exposedExcavationIndices(a.positions, a.indices, 1, 1, [0, 0, 0, 0, 2, 2], true)
    ).toEqual([]);
  });
});

import { describe, it, expect } from 'vitest';
import { computeFlattenPlan, shallowPitGrade } from '@/models/terrain/TerrainEarthworks';

function makeGridPositions(
  resolution: number,
  chunkSize: number,
  heightFn: (xWorld: number, zWorld: number) => number
): Float32Array {
  const spacing = chunkSize / (resolution - 1);
  const positions = new Float32Array(resolution * resolution * 3);
  for (let z = 0; z < resolution; z++) {
    for (let x = 0; x < resolution; x++) {
      const idx = (z * resolution + x) * 3;
      const wx = x * spacing;
      const wz = z * spacing;
      positions[idx] = wx;
      positions[idx + 1] = heightFn(wx, wz);
      positions[idx + 2] = wz;
    }
  }
  return positions;
}

describe('TerrainEarthworks', () => {
  const resolution = 33;
  const chunkSize = 32; // spacing = 1.0

  it('returns zero cost, zero yield, and no vertex deltas on flat ground at targetHeight', () => {
    const positions = makeGridPositions(resolution, chunkSize, () => 10);

    const plan = computeFlattenPlan({
      positions,
      resolution,
      chunkSize,
      centerLocalX: 16,
      centerLocalZ: 16,
      targetHeight: 10,
      innerRadius: 4,
      blendRadius: 8,
    });

    expect(plan.targetHeight).toBe(10);
    expect(plan.fillVolume).toBe(0);
    expect(plan.cutVolume).toBe(0);
    expect(plan.netVolume).toBe(0);
    expect(plan.regolithNeeded).toBe(0);
    expect(plan.regolithYield).toBe(0);
    expect(plan.vertexDeltas).toEqual([]);
  });

  it('computes cut volume and regolith yield for a raised hill and flattens inner vertices to targetHeight', () => {
    const targetHeight = 5;
    const positions = makeGridPositions(resolution, chunkSize, (wx, wz) => {
      const dist = Math.hypot(wx - 16, wz - 16);
      return targetHeight + Math.max(0, 3 - dist * 0.25);
    });

    const plan = computeFlattenPlan({
      positions,
      resolution,
      chunkSize,
      centerLocalX: 16,
      centerLocalZ: 16,
      targetHeight,
      innerRadius: 3,
      blendRadius: 6,
    });

    expect(plan.cutVolume).toBeGreaterThan(0);
    expect(plan.fillVolume).toBe(0);
    expect(plan.netVolume).toBeLessThan(-0.5);
    expect(plan.regolithYield).toBeGreaterThan(0);
    expect(plan.regolithNeeded).toBe(0);
    expect(plan.vertexDeltas.length).toBeGreaterThan(0);

    // Every vertex inside innerRadius should flatten exactly to targetHeight
    const innerDeltas = plan.vertexDeltas.filter((d) => Math.hypot(d.x - 16, d.z - 16) <= 3);
    expect(innerDeltas.length).toBeGreaterThan(0);
    for (const d of innerDeltas) {
      const currentY = positions[d.vertexIndex * 3 + 1];
      expect(currentY + d.delta).toBeCloseTo(targetHeight, 5);
    }
  });

  it('computes fill volume and regolith needed for a depression below targetHeight', () => {
    const targetHeight = 10;
    const positions = makeGridPositions(resolution, chunkSize, (wx, wz) => {
      const dist = Math.hypot(wx - 16, wz - 16);
      return targetHeight - Math.max(0, 2.5 - dist * 0.2);
    });

    const plan = computeFlattenPlan({
      positions,
      resolution,
      chunkSize,
      centerLocalX: 16,
      centerLocalZ: 16,
      targetHeight,
      innerRadius: 3,
      blendRadius: 6,
    });

    expect(plan.fillVolume).toBeGreaterThan(0);
    expect(plan.cutVolume).toBe(0);
    expect(plan.netVolume).toBeGreaterThan(0.5);
    expect(plan.regolithNeeded).toBeGreaterThan(0);
    expect(plan.regolithYield).toBe(0);

    // Inner vertices should raise exactly to targetHeight
    const centerDelta = plan.vertexDeltas.find((d) => d.x === 16 && d.z === 16);
    expect(centerDelta).toBeDefined();
    expect(positions[centerDelta!.vertexIndex * 3 + 1] + centerDelta!.delta).toBeCloseTo(
      targetHeight,
      5
    );
  });

  it('applies smoothstep decreasing |delta| across the outer blend zone between innerRadius and blendRadius', () => {
    const targetHeight = 0;
    // Uniform elevation of 4.0 so delta magnitude directly reflects the blend weight
    const positions = makeGridPositions(resolution, chunkSize, () => 4.0);

    const plan = computeFlattenPlan({
      positions,
      resolution,
      chunkSize,
      centerLocalX: 16,
      centerLocalZ: 16,
      targetHeight,
      innerRadius: 2,
      blendRadius: 6,
    });

    const deltaAt = (dx: number) =>
      plan.vertexDeltas.find((d) => d.x === 16 + dx && d.z === 16)?.delta ?? 0;

    // Inside innerRadius (dist = 0, 1, 2): full weight = 1 -> delta = -4
    expect(Math.abs(deltaAt(0))).toBeCloseTo(4.0, 5);
    expect(Math.abs(deltaAt(2))).toBeCloseTo(4.0, 5);

    // Across blend zone (dist = 3, 4, 5): smoothstep weights at t = 0.75, 0.5, 0.25
    const d3 = Math.abs(deltaAt(3));
    const d4 = Math.abs(deltaAt(4));
    const d5 = Math.abs(deltaAt(5));
    const d6 = Math.abs(deltaAt(6)); // at blendRadius: t = 0 -> weight = 0

    expect(d3).toBeCloseTo(4.0 * (0.75 * 0.75 * (3 - 2 * 0.75)), 5);
    expect(d4).toBeCloseTo(4.0 * 0.5, 5);
    expect(d5).toBeCloseTo(4.0 * (0.25 * 0.25 * (3 - 2 * 0.25)), 5);
    expect(d6).toBe(0);

    // Strictly decreasing across the blend zone
    expect(4.0).toBeGreaterThan(d3);
    expect(d3).toBeGreaterThan(d4);
    expect(d4).toBeGreaterThan(d5);
    expect(d5).toBeGreaterThan(d6);
  });
});

it('repairs a shallow center depression without raising a slope or guessing on unloaded ground', () => {
  const center = { x: 0, y: 7, z: 0 };
  expect(shallowPitGrade(center, 2, () => 8)).toBe(8);
  expect(shallowPitGrade(center, 2, (x) => 7 + x)).toBe(7);
  expect(shallowPitGrade(center, 2, () => 11)).toBe(7);
  expect(shallowPitGrade(center, 2, (x) => (x < 0 ? undefined : 8))).toBe(7);
});

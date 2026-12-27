import { describe, it, expect } from 'vitest';
import { computeBrushSamples, getAffectedNeighborChunks } from '@/models/terrain/TerrainBrush';

describe('TerrainBrush', () => {
  it('computes quadratic falloff centered on the brush', () => {
    const samples = computeBrushSamples({
      centerX: 10,
      centerZ: 10,
      radiusInVertices: 4,
      resolution: 128,
      heightDelta: 2,
    });

    const centerSample = samples.find((s) => s.x === 10 && s.z === 10);
    const offsetSample = samples.find((s) => s.x === 12 && s.z === 10);
    const edgeSample = samples.find((s) => s.x === 14 && s.z === 10);

    expect(centerSample?.delta).toBeCloseTo(2, 5);
    expect(offsetSample?.delta).toBeCloseTo(0.5, 5); // (1 - 2/4)^2 * 2 = 0.5
    expect(edgeSample).toBeUndefined(); // (1 - 4/4)^2 * 2 = 0 < minDeltaThreshold
  });

  it('clamps brush samples to chunk grid bounds', () => {
    const samples = computeBrushSamples({
      centerX: 0,
      centerZ: 0,
      radiusInVertices: 3,
      resolution: 128,
      heightDelta: 1,
    });

    expect(samples.every((s) => s.x >= 0 && s.z >= 0)).toBe(true);
    expect(samples.some((s) => s.x === 0 && s.z === 0)).toBe(true);
  });

  it('detects neighboring chunks and corners when brush overlaps borders', () => {
    const neighbors = getAffectedNeighborChunks({
      chunkX: 5,
      chunkY: 5,
      centerX: 1,
      centerZ: 1,
      radiusInVertices: 3,
      resolution: 128,
    });

    expect(neighbors).toEqual([
      { chunkX: 4, chunkY: 5, centerX: 128, centerZ: 1 },
      { chunkX: 5, chunkY: 4, centerX: 1, centerZ: 128 },
      { chunkX: 4, chunkY: 4, centerX: 128, centerZ: 128 },
    ]);
  });

  it('returns no neighbors when brush is strictly interior', () => {
    const neighbors = getAffectedNeighborChunks({
      chunkX: 5,
      chunkY: 5,
      centerX: 64,
      centerZ: 64,
      radiusInVertices: 4,
      resolution: 128,
    });

    expect(neighbors).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import { generateRegolith, REGOLITH_SIZE, bakeCavity } from '@/models/terrain/Regolith';
import { buildPolarMask, POLAR_MASK_SIZE } from '@/models/terrain/PolarBiome';
import { computeBrushSamples } from '@/models/terrain/TerrainBrush';
import { screeTransforms } from '@/models/terrain/Scree';

function grid(resolution: number) {
  const positions = new Float32Array(resolution ** 2 * 3);
  for (let z = 0; z < resolution; z++)
    for (let x = 0; x < resolution; x++) {
      positions.set([x, 64 + 0.125 * x + 0.25 * z, z], (z * resolution + x) * 3);
    }
  return positions;
}

describe('geographic regolith and scree', () => {
  it('packs reproducible relief, albedo variation and roughness in one tile', () => {
    const tile = generateRegolith();
    const copy = generateRegolith();
    expect(tile.length).toBe(REGOLITH_SIZE ** 2 * 4);
    expect(tile.every((v, i) => v === copy[i])).toBe(true);
    for (let channel = 0; channel < 4; channel++) {
      const values = new Set(tile.filter((_, i) => i % 4 === channel));
      expect(values.size).toBeGreaterThan(40);
    }
  });

  it('varies the dust field over the world without a visible tile boundary', () => {
    const left = buildPolarMask({ x: 1024, z: 4096 }, 128);
    const right = buildPolarMask({ x: 1152, z: 4096 }, 128);
    expect(left).not.toEqual(right);
    for (let z = 0; z < POLAR_MASK_SIZE; z++)
      expect(left[(z + 1) * POLAR_MASK_SIZE * 4 - 1]).toBe(right[z * POLAR_MASK_SIZE * 4 + 3]);
  });

  it('only darkens concave ground and preserves moss and dug paint', () => {
    const positions = grid(9);
    const splat = new Uint8Array(5 * 5 * 4).fill(98);
    const center = (2 * 5 + 2) * 4;
    bakeCavity(splat, 5, positions, 9);
    expect(splat[center + 2]).toEqual(0);
    positions[(4 * 9 + 4) * 3 + 1] -= 2;
    bakeCavity(splat, 5, positions, 9);
    expect(splat[center + 2]).toBeGreaterThan(150);
    expect([...splat.slice(center, center + 2)]).toEqual([98, 98]);
  });

  it('casts up broken spoil around the normal scoop and agrees on shared samples', () => {
    const common = {
      radiusInVertices: 3,
      resolution: 128,
      heightDelta: -0.8,
      centerZ: 23,
      chunkY: 14,
    };
    const left = computeBrushSamples({ ...common, chunkX: 4, centerX: 126 });
    const right = computeBrushSamples({ ...common, chunkX: 5, centerX: -1 });
    expect(left.find((s) => s.x === 126 && s.z === 23)?.delta).toBe(-0.8);
    expect(left.some((s) => s.delta >= 0.05)).toBe(true);
    expect(left.filter((s) => s.x === 127).map((s) => s.delta)).toEqual(
      right.filter((s) => s.x === 0).map((s) => s.delta)
    );
  });

  it('grounds a bounded, deterministic scatter and clears edited areas', () => {
    const positions = grid(128);
    const splat = new Uint8Array(64 * 64 * 4);
    const scatter = (key: string) => screeTransforms(key, positions, 128, splat, 64);
    const first = scatter('8_26');
    const colors: number[] = [];
    expect(screeTransforms('8_26', positions, 128, splat, 64, [], colors)).toEqual(first);
    expect(colors.length).toBe(first.length / 4);
    expect(new Set(colors.filter((_, i) => i % 4 === 0)).size).toBeGreaterThan(80);
    expect(first.length / 16).toBeGreaterThan(120);
    expect(first.length / 16).toBeLessThanOrEqual(408);
    for (let i = 0; i < first.length; i += 16) {
      const index = first[i + 12] + first[i + 14] * 128;
      expect(first[i + 13]).toEqual(positions[index * 3 + 1]);
    }
    expect(scatter('8_27')).not.toEqual(first);
    expect(scatter('8_26')).toEqual(first);
    splat.fill(255);
    expect(scatter('8_26')).toHaveLength(0);
  });
});

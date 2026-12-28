import { describe, expect, it } from 'vitest';
import { mapStructureFootprint } from '@/models/navigation/MapStructureGeometry';
import {
  PLANET_WIDTH,
  chartAt,
  projectTerrain,
  unprojectTerrain,
} from '@/models/terrain/PlanetTopology';

describe('cartographic building foundation outlines', () => {
  it('preserves the real rectangle dimensions and Babylon yaw', () => {
    const center = { x: 5000, z: 4600 };
    const outline = mapStructureFootprint(center, { shape: 'rectangle', width: 8, depth: 12 }, 2, {
      x: 0,
      y: Math.SQRT1_2,
      z: 0,
      w: Math.SQRT1_2,
    });
    expect(outline).toHaveLength(4);
    expect(Math.max(...outline.map((p) => p.x)) - Math.min(...outline.map((p) => p.x))).toBeCloseTo(
      12
    );
    expect(Math.max(...outline.map((p) => p.z)) - Math.min(...outline.map((p) => p.z))).toBeCloseTo(
      8
    );
  });
  it.each(['north', 'south'] as const)(
    'keeps native foundation edges accurate on the %s cap',
    (chart) => {
      const center = unprojectTerrain({ x: 12, z: 22 }, chart);
      expect(chartAt(center)).toBe(chart);
      const outline = mapStructureFootprint(
        center,
        { shape: 'rectangle', width: 4, depth: 18 },
        3
      ).map((p) => projectTerrain(p, chart));
      const edges = outline
        .map((p, i) => Math.hypot(p.x - outline[(i + 1) % 4].x, p.z - outline[(i + 1) % 4].z))
        .sort((a, b) => a - b);
      expect(edges[0]).toBeCloseTo(4, 5);
      expect(edges[1]).toBeCloseTo(4, 5);
      expect(edges[2]).toBeCloseTo(18, 5);
      expect(edges[3]).toBeCloseTo(18, 5);
    }
  );
  it.each([12, 9204])('preserves current raster gameplay footprints at polar latitude %i', (z) => {
    const center = { x: 5000, z };
    const outline = mapStructureFootprint(
      center,
      { shape: 'rectangle', width: 8, depth: 12 },
      2,
      undefined,
      'raster'
    );
    expect(Math.max(...outline.map((p) => p.x)) - Math.min(...outline.map((p) => p.x))).toBeCloseTo(
      8
    );
    expect(Math.max(...outline.map((p) => p.z)) - Math.min(...outline.map((p) => p.z))).toBeCloseTo(
      12
    );
    expect(outline.reduce((sum, p) => sum + p.x, 0) / outline.length).toBeCloseTo(center.x);
    expect(outline.reduce((sum, p) => sum + p.z, 0) / outline.length).toBeCloseTo(z);
  });
  it('wraps a seam-crossing foundation without making it planet wide', () => {
    const center = { x: PLANET_WIDTH - 2, z: 4600 };
    const outline = mapStructureFootprint(center, { shape: 'rectangle', width: 8, depth: 12 }, 3);
    expect(outline.some((p) => p.x < 10)).toBe(true);
    expect(outline.some((p) => p.x > PLANET_WIDTH - 10)).toBe(true);
    const deltas = outline.map(
      (p) => p.x - center.x - Math.round((p.x - center.x) / PLANET_WIDTH) * PLANET_WIDTH
    );
    expect(Math.max(...deltas) - Math.min(...deltas)).toBeCloseTo(8);
  });
  it('retains concave paid polygon vertices and never mutates the saved shape or anchor', () => {
    const center = { x: 3000, z: 4200 };
    const shape = {
      shape: 'polygon' as const,
      width: 8,
      depth: 10,
      points: [
        { x: 0, z: 0 },
        { x: 8, z: 0 },
        { x: 8, z: 4 },
        { x: 2, z: 4 },
        { x: 2, z: 10 },
        { x: 0, z: 10 },
      ],
    };
    const original = JSON.stringify({ center, shape });
    const outline = mapStructureFootprint(center, shape, 3);
    expect(outline).toHaveLength(6);
    expect(outline[3]).toEqual({ x: 3002, z: 4204 });
    expect(JSON.stringify({ center, shape })).toBe(original);
  });
});

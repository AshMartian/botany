// @vitest-environment node
import { expect, it } from 'vitest';
import { geologyScatterOpenings } from '@/models/terrain/GeologyView';
import type { SavedVolumePatch } from '@/models/terrain/ExcavationState';

const patch = (): SavedVolumePatch => ({
  key: 'source',
  chunkX: 0,
  chunkZ: 0,
  gridX: 0,
  gridZ: 0,
  resolution: 9,
  origin: { x: 10, y: -32, z: 20 },
  width: 8,
  depth: 8,
  nx: 9,
  nz: 9,
  heights: Array(81).fill(0),
  cuts: [],
});
it('clears exposed spheres and strokes while preserving covered roofs, including flat-ended shafts', () => {
  const p = patch();
  p.cuts = [
    { id: 'open', center: { x: 14, y: -0.5, z: 24 }, radius: 1.5 },
    { id: 'covered', center: { x: 14, y: -4, z: 24 }, radius: 1 },
    { id: 'drag', center: { x: 14, y: -0.2, z: 24 }, radius: 0.65, axis: { x: 0, y: 0, z: 0.55 } },
    { id: 'roof', center: { x: 14, y: -2, z: 24 }, radius: 0.6, axis: { x: 2, y: 0, z: 0 } },
    { id: 'shaft', center: { x: 14, y: -2, z: 24 }, radius: 0.6, axis: { x: 0, y: 3, z: 0 } },
  ];
  const before = JSON.stringify(p),
    out = geologyScatterOpenings(p, []);
  expect(out.map((p) => p.id)).toEqual(['open', 'drag', 'shaft']);
  expect(out[1].radius).toBeCloseTo(1.2, 12);
  expect(out[2].radius).toBe(0.6);
  expect(JSON.stringify(p)).toBe(before);
});
it.each([0, Math.PI / 4, -Math.PI / 2])(
  'carries foreign openings through rotation and raster copies at angle %s',
  (angle) => {
    const source = patch(),
      target = { ...patch(), key: 'target', heights: Array(81).fill(300) };
    source.cuts = [{ id: 'paid', center: { x: 14, y: -0.5, z: 24 }, radius: 3 }];
    const origin = { x: 18432 + 100, y: 240, z: 200 };
    const before = JSON.stringify([source, target]);
    const out = geologyScatterOpenings(target, [
      { patch: source, origin, angle, targetHeights: target.heights },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].x).toBeCloseTo(origin.x + 4 * Math.cos(angle) + 4 * Math.sin(angle), 8);
    expect(out[0].z).toBeCloseTo(origin.z - 4 * Math.sin(angle) + 4 * Math.cos(angle), 8);
    expect(out[0].radius).toBe(3);
    expect(JSON.stringify([source, target])).toBe(before);
  }
);

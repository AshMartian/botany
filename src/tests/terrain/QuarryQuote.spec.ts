import { expect, it } from 'vitest';
import { quarryQuote } from '@/models/terrain/QuarryQuote';
import { quarryWorkStrokes, type QuarryPlan } from '@/models/terrain/QuarryPlan';
import { quarryReserve } from '@/models/terrain/QuarryReserve';
import {
  geologyPoint,
  registrationInChart,
  registerPoint,
} from '@/models/terrain/GeologyRegistration';
import { newExcavation, isExcavation } from '@/models/terrain/ExcavationState';
import type { VolumeBrush } from '@/models/terrain/VolumeTypes';
import { compactQuarryColumns } from '@/models/terrain/QuarryColumns';
const base = { x: 0, y: 0, z: 0 };
const plan: QuarryPlan = {
  version: 1,
  id: 'quote',
  frame: 'raster',
  registration: registerPoint('quote', base, 'raster', 0),
  base,
  surfaceY: 0,
  yaw: 0,
  stageDepth: 6,
  opening: [
    { x: -7, z: 3 },
    { x: 7, z: 3 },
    { x: 7, z: 23 },
    { x: -7, z: 23 },
  ],
};
it('quotes the reachable sloped workface, deducting saved air, supports and known ore', () => {
  const first = quarryQuote(plan, base, { surface: () => 0 });
  expect(first.regolith).toBeGreaterThan(0);
  expect(first.depth).toBeGreaterThan(0);
  expect(quarryQuote(plan, base, { surface: () => undefined }).unloaded).toBe(true);
  expect(
    quarryQuote(plan, base, {
      surface: () => 0,
      supports: [{ x: 0, z: 8, radius: 30, top: 5, bottom: -50 }],
    }).regolith
  ).toBe(0);
  expect(
    quarryQuote(plan, base, {
      surface: () => 0,
      ore: [{ center: { x: 0, y: -1, z: 8 }, radius: 30 }],
    }).regolith
  ).toBe(0);
  const strokes = quarryWorkStrokes(plan, base, () => 0)!;
  const excavation = newExcavation();
  let cuts: VolumeBrush[] = [];
  for (const [i, s] of strokes.entries())
    cuts = compactQuarryColumns([
      ...cuts,
      {
        id: `quarry:${i}`,
        center: s.center,
        axis: s.axis,
        radius: s.radius,
        quarryColumn: true,
        floorSlope: s.floorSlope,
      },
    ]);
  excavation.patches.flat = {
    key: 'flat',
    chunkX: 0,
    chunkZ: 0,
    gridX: 0,
    gridZ: 0,
    resolution: 9,
    origin: { x: -32, y: -32, z: -16 },
    width: 64,
    depth: 64,
    nx: 9,
    nz: 9,
    heights: Array(81).fill(0),
    cuts,
  };
  expect(isExcavation(excavation)).toBe(true);
  const after = quarryQuote(plan, base, { surface: () => 0, excavation });
  expect(after.volume).toBeLessThan(first.volume * 0.02);
});
it('retains surface depletion and aliases while deeper finite rock strata stay available', () => {
  const spent = { 'regolith-v1:0:0': 360 },
    capacities = { 'regolith-v1:0:0': 360 };
  expect(quarryReserve({ x: 5, z: 5 }, 5, spent, capacities).left).toBe(0);
  const deep = quarryReserve({ x: 5, z: 5 }, 12, spent, capacities);
  expect(deep.key).toContain('stratum');
  expect(deep.left).toBe(360);
  expect(spent['regolith-v1:0:0']).toBe(360);
  expect(
    quarryReserve({ x: 13, z: 5 }, 1, spent, capacities, { 'regolith-v1:1:0': 'regolith-v1:0:0' })
      .left
  ).toBe(0);
});

it('deducts the same graded saved air after a rotated chart presentation', () => {
  const base = { x: 4608, y: 0, z: 1000 };
  const registered = {
    ...plan,
    base,
    registration: registerPoint('rotated', base, 'raster', 0),
    opening: plan.opening.map((p) => ({ x: p.x + base.x, z: p.z + base.z })),
  };
  const cut: VolumeBrush = {
    id: 'graded-air',
    center: { x: base.x, y: -0.4, z: base.z + 6 },
    radius: 2,
    axis: { x: 0, y: 0.6, z: 0 },
    quarryColumn: true,
    floorSlope: { x: 0.17, z: -0.32 },
  };
  const patch = {
    key: 'air',
    frame: 'raster' as const,
    registration: registered.registration,
    chunkX: 0,
    chunkZ: 0,
    gridX: 0,
    gridZ: 0,
    resolution: 9,
    origin: { x: base.x - 4, y: -32, z: base.z },
    width: 8,
    depth: 8,
    nx: 9,
    nz: 9,
    heights: Array(81).fill(0),
    cuts: [cut],
  };
  const same = newExcavation();
  same.patches.air = patch;
  const rotated = newExcavation();
  rotated.patches.air = {
    ...patch,
    frame: 'north',
    registration: registrationInChart(patch.registration, 'north'),
    cuts: [
      {
        ...cut,
        center: geologyPoint(cut.center, patch, 'north'),
        floorSlope: { x: cut.floorSlope!.z, z: -cut.floorSlope!.x },
      },
    ],
  };
  const first = quarryQuote(registered, base, { surface: () => 0, excavation: same });
  const other = quarryQuote(registered, base, { surface: () => 0, excavation: rotated });
  expect(other.volume).toBeCloseTo(first.volume, 7);
});

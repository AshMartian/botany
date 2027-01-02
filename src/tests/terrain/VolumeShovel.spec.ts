import { expect, it } from 'vitest';
import { Vector3 } from '@babylonjs/core';
import { nearbyShovelGrade, volumeShovelPlan } from '@/models/terrain/VolumeShovel';
import { isVolumeBrush } from '@/models/terrain/ExcavationState';

it('normalizes live Babylon contact vectors into valid saved brush coordinates in every mode', () => {
  const point = new Vector3(7.99, -28, 8.01),
    normal = Vector3.Up();
  for (const mode of ['Dig', 'Raise', 'Flatten', 'Smooth'] as const)
    for (const grade of [-29, -27]) {
      const plan = volumeShovelPlan(point, normal, mode, grade, grade);
      expect(plan.center.x).toBe(point.x);
      expect(plan.center.z).toBe(point.z);
      expect(Object.keys(plan.center).sort()).toEqual(['x', 'y', 'z']);
      expect(
        isVolumeBrush({
          id: 'live-contact',
          center: plan.center,
          radius: plan.radius,
          axis: plan.kind === 'cut' ? plan.axis : undefined,
        })
      ).toBe(true);
    }
});

it('cuts a shallow overlapping cap into floors and walls without a surface-height shortcut', () => {
  for (const y of [0, -3, -15])
    for (const n of [
      { x: 0, y: 1, z: 0 },
      { x: 1, y: 0, z: 0 },
    ]) {
      const p = { x: 7.99, y, z: 8.01 },
        plan = volumeShovelPlan(p, n, 'Dig');
      expect(plan.kind).toBe('cut');
      expect(plan.radius).toBe(0.65);
      const distance = Math.hypot(plan.center.x - p.x, plan.center.y - y, plan.center.z - p.z);
      expect(distance).toBeCloseTo(0.28, 9);
      expect(plan.radius - distance).toBeCloseTo(0.37, 9);
    }
});
it('raises a thin supported layer, and flatten clips it to the retained stroke grade', () => {
  const p = { x: 8, y: -4, z: 8 },
    n = { x: 0, y: 1, z: 0 };
  const raise = volumeShovelPlan(p, n, 'Raise');
  expect(raise.kind).toBe('fill');
  if (raise.kind !== 'fill') throw new Error('wrong brush');
  expect(raise.center.y + raise.radius * raise.verticalScale).toBeCloseTo(-3.65, 8);
  expect(volumeShovelPlan(p, n, 'Flatten', -3.8)).toMatchObject({ kind: 'fill', ceilingY: -3.8 });
  const high = volumeShovelPlan(p, n, 'Flatten', -10);
  expect(high).toMatchObject({ kind: 'cut', column: { quarryColumn: true } });
  if (high.kind !== 'cut') throw new Error('wrong brush');
  expect(high.center.y - high.axis!.y).toBeCloseTo(-4.35, 8);
});
it('smooths toward nearby same-level ground and never borrows the roof or a distant cave', () => {
  const p = { x: 100, y: -4, z: 100 },
    n = { x: 0, y: 1, z: 0 },
    origin = { x: 100, y: -10, z: 100 };
  const positions = [0, 6.5, 1, 1, 6.5, 0, 0, 10, 0, 10, 6, 10];
  const average = nearbyShovelGrade(positions, origin, p);
  expect(average).toBeCloseTo(-3.5, 8);
  expect(volumeShovelPlan(p, n, 'Smooth', p.y, average)).toMatchObject({
    kind: 'fill',
    ceilingY: -3.825,
  });
  expect(volumeShovelPlan(p, n, 'Smooth', p.y, -5)).toMatchObject({ kind: 'cut' });
  expect(nearbyShovelGrade([], origin, p)).toBe(p.y);
});
it('refuses wall/ceiling soil placement and non-finite brush intent', () => {
  for (const mode of ['Raise', 'Flatten', 'Smooth'] as const)
    expect(() => volumeShovelPlan({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, mode)).toThrow(
      /floor/
    );
  expect(() => volumeShovelPlan({ x: NaN, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 'Dig')).toThrow(
    /loaded/
  );
});

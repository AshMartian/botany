import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { initVolumeKernel, previewVolumeCutSummary } from '@/models/terrain/VolumeKernel';
import { applyExcavation } from '@/models/terrain/ExcavationOperations';
import {
  newExcavation,
  isExcavation,
  type SavedVolumePatch,
} from '@/models/terrain/ExcavationState';
import {
  quarryPlanIssue,
  quarryFloor,
  quarryCells,
  quarryStroke,
  quarryWorkStrokes,
  type QuarryPlan,
} from '@/models/terrain/QuarryPlan';
import { registerPoint } from '@/models/terrain/GeologyRegistration';
import type { VolumeBrush } from '@/models/terrain/VolumeTypes';
const base = { x: 0, y: 0, z: 0 };
const plan: QuarryPlan = {
  version: 1,
  id: 'test-quarry',
  frame: 'raster',
  base,
  surfaceY: 0,
  yaw: 0,
  stageDepth: 6,
  registration: registerPoint('test', base, 'raster', 0),
  opening: [
    { x: -7, z: 3 },
    { x: 7, z: 3 },
    { x: 7, z: 23 },
    { x: -7, z: 23 },
  ],
};
const patch: SavedVolumePatch = {
  key: '0:0:0:0',
  chunkX: 0,
  chunkZ: 0,
  gridX: 0,
  gridZ: 0,
  resolution: 9,
  origin: { x: 0, y: -32, z: 0 },
  width: 8,
  depth: 8,
  nx: 9,
  nz: 9,
  heights: Array(81).fill(0),
  cuts: [],
};
beforeAll(async () => {
  await initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')));
});
describe('planned sloped quarry', () => {
  it('slopes down away from the base, keeps the surface opening and widens only underground', () => {
    expect(quarryPlanIssue(plan)).toBe('');
    expect(quarryFloor(plan, base, { x: 0, z: 14 })).toBeLessThan(
      quarryFloor(plan, base, { x: 0, z: 6 })!
    );
    expect(quarryFloor(plan, base, { x: 8.5, z: 18 })).toBeUndefined();
    const underground = { x: 6, y: -12, z: 14 },
      cells = quarryCells(plan, underground);
    const strokes = quarryWorkStrokes(plan, underground, () => 0)!;
    expect(strokes.some((s) => s!.center.x > 7.65)).toBe(true);
    expect(strokes.filter((s) => s.center.x > 7.65).every((s) => s.center.y + s.axis.y < 0)).toBe(
      true
    );
    expect(Math.min(...strokes.map((s) => s!.floorY))).toBeLessThan(underground.y);
  });
  it('does not turn the surface polygon into a growing underground stop boundary', () => {
    for (const z of [40, 100, 300]) {
      const source = { x: 0, y: -(z - 3) * 0.32, z };
      const strokes = quarryWorkStrokes(plan, source, () => 0)!;
      expect(strokes.some((s) => s.floorY < source.y && s.center.z > z)).toBe(true);
      expect(strokes.every((s) => s.center.y + s.axis.y <= -1.25)).toBe(true);
    }
  });
  it('rejects crossed/oversize outlines without changing the previous order', () => {
    expect(
      quarryPlanIssue({
        ...plan,
        opening: [plan.opening[0], plan.opening[2], plan.opening[1], plan.opening[3]],
      })
    ).toMatch(/cross/);
    expect(
      quarryPlanIssue({ ...plan, opening: plan.opening.map((p) => ({ x: p.x * 10, z: p.z })) })
    ).toMatch(/48/);
  });
  it('compacts hundreds of powered column cuts exactly, retaining historic cuts and all volume', () => {
    let state = newExcavation();
    const old: VolumeBrush = { id: 'paid-old-cut', center: { x: 1, y: 0, z: 1 }, radius: 0.3 };
    state = applyExcavation(state, [patch], old, false).state;
    for (let i = 1; i <= 300; i++) {
      const floor = -i * 0.1;
      const brush: VolumeBrush = {
        id: `quarry:test:${i}`,
        center: { x: 4, y: floor + 0.55, z: 4 },
        axis: { x: 0, y: 0.55, z: 0 },
        radius: 0.65,
        quarryColumn: true,
        floorSlope: { x: 0, z: 0 },
      };
      state = applyExcavation(state, [patch], brush, false).state;
    }
    const saved = state.patches[patch.key];
    expect(saved.cuts).toHaveLength(2);
    expect(saved.cuts[0]).toEqual(old);
    expect(isExcavation(JSON.parse(JSON.stringify(state)))).toBe(true);
    const combined = previewVolumeCutSummary({ ...patch, cuts: [old] }, saved.cuts[1]);
    const oldVolume = previewVolumeCutSummary(patch, old).removedVolume;
    expect(state.removedVolume).toBeCloseTo(oldVolume + combined.removedVolume, 5);
    expect(applyExcavation(state, [patch], saved.cuts[1], false).removedVolume).toBe(0);
  }, 30000);
  it('cuts a graded floor and extends native bedrock downward without losing old voids', () => {
    const cut: VolumeBrush = {
      id: 'slope',
      center: { x: 4, y: -1.45, z: 4 },
      axis: { x: 0, y: 0.55, z: 0 },
      radius: 0.65,
      quarryColumn: true,
      floorSlope: { x: 0, z: -0.32 },
    };
    const first = applyExcavation(newExcavation(), [patch], cut, false);
    expect(first.removedVolume).toBeGreaterThan(0);
    const deep = { ...cut, id: 'deep', center: { x: 4, y: -49.45, z: 4 } };
    const extended = applyExcavation(
      first.state,
      [{ ...patch, origin: { ...patch.origin, y: -80 } }],
      deep,
      false
    );
    expect(extended.state.patches[patch.key].origin.y).toBe(-80);
    expect(extended.removedVolume).toBeGreaterThan(0);
    expect(extended.state.patches[patch.key].cuts).toContainEqual(cut);
    expect(isExcavation(extended.state)).toBe(true);
  });
});

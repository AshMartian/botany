import { describe, it, expect } from 'vitest';
import { NullEngine, Scene, StandardMaterial } from '@babylonjs/core';
import { fallingTerrainPose } from '@/models/terrain/ExcavationFall';
import { ExcavationFallView } from '@/services/ExcavationFallView';
import type { VolumeSettlement } from '@/models/terrain/VolumeTypes';
const event: VolumeSettlement = {
  id: 'fall:test',
  origin: { x: 0, y: 0, z: 0 },
  afterCut: 1,
  drop: 2,
  positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1],
  indices: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3],
};
describe('bounded terrain fall presentation', () => {
  it('integrates real Mars gravity, lands without overshoot and stops at any frame cadence', () => {
    expect(fallingTerrainPose(2, 0.5).distance).toBeCloseTo(0.46375);
    expect(fallingTerrainPose(2, 0.5).velocity).toBeCloseTo(1.855);
    expect(fallingTerrainPose(2, 10)).toEqual({ distance: 2, velocity: 0, landed: true });
    expect(fallingTerrainPose(2, -1).distance).toBe(0);
  });
  it('does not replay on load, animate twice, retain disposed bodies or mutate saved terrain', () => {
    const e = new NullEngine(),
      s = new Scene(e),
      m = new StandardMaterial('rock', s),
      v = new ExcavationFallView(s);
    const saved = JSON.stringify(event);
    v.sync([], m, false);
    v.sync([event, event], m, false);
    const bodies = () => s.meshes.filter((m) => m.metadata?.fallingTerrain);
    expect(bodies()).toHaveLength(1);
    const y = bodies()[0].position.y;
    v.step(0.5);
    expect(bodies()[0].position.y).toBeCloseTo(y - 0.46375);
    v.step(10);
    expect(bodies()).toHaveLength(0);
    for (let i = 0; i < 100; i++) v.sync([event], m, false);
    expect(bodies()).toHaveLength(0);
    expect(JSON.stringify(event)).toBe(saved);
    v.sync([{ ...event, id: 'new' }], m, false);
    expect(bodies()).toHaveLength(1);
    v.sync([{ ...event, id: 'new' }], m, true);
    expect(bodies()).toHaveLength(0);
    s.dispose();
    e.dispose();
  });
  it('restores a settled save directly and releases bodies with the scene', () => {
    const e = new NullEngine(),
      s = new Scene(e),
      m = new StandardMaterial('rock', s),
      v = new ExcavationFallView(s);
    v.sync([event], m, false);
    expect(s.meshes).toHaveLength(0);
    v.sync([event, { ...event, id: 'next' }], m, false);
    expect(s.meshes).toHaveLength(1);
    s.dispose();
    expect(s.meshes).toHaveLength(0);
    e.dispose();
  });
});

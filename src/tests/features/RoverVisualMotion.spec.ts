import { describe, expect, it } from 'vitest';
import type { GroundMotion } from '@/models/machines/HaulJob';
import { advanceRoverVisual, createRoverVisual } from '@/services/RoverVisualMotion';
const point = (x: number, z = 0) => ({ x, y: 0, z });
const motion = (): GroundMotion => ({
  position: point(0),
  heading: 0,
  odometer: 0,
  path: [],
  waypoint: 0,
});

describe('rendered rover motion', () => {
  it('replays a 1 Hz commit at steady speed without mutating the authoritative snapshot', () => {
    const commit = motion(),
      visual = createRoverVisual(commit);
    commit.position = point(2);
    commit.odometer = 2;
    const saved = JSON.stringify(commit);
    for (let i = 0; i < 10; i++) {
      advanceRoverVisual(visual, commit, 0.1);
      expect(visual.world.x).toBeCloseTo((i + 1) * 0.2, 8);
      expect(visual.odometer).toBeCloseTo(visual.world.x, 8);
      expect(visual.speed).toBeCloseTo(2, 8);
      expect(visual.resyncReason).toBeNull();
    }
    expect(JSON.stringify(commit)).toBe(saved);
    advanceRoverVisual(visual, commit, 0.1);
    expect(visual.speed).toBe(0);
    expect(visual.odometer).toBeCloseTo(2);
  });
  it('spreads slow reserve/condition-limited commits over the full driving second', () => {
    const commit = motion(),
      visual = createRoverVisual(commit);
    commit.position = point(0.5);
    commit.odometer = 0.5;
    for (let i = 0; i < 10; i++) {
      advanceRoverVisual(visual, commit, 0.1);
      expect(visual.world.x).toBeCloseTo((i + 1) * 0.05, 8);
      expect(visual.speed).toBeCloseTo(0.5, 8);
      expect(visual.odometer).toBeCloseTo(visual.world.x, 8);
    }
  });
  it('follows the consumed route corner instead of cutting across its obstacle', () => {
    const commit = motion(),
      visual = createRoverVisual(commit);
    commit.path = [point(0), point(1), point(1, 1)];
    commit.position = point(1, 1);
    commit.odometer = 2;
    commit.waypoint = 3;
    for (let i = 0; i < 5; i++) advanceRoverVisual(visual, commit, 0.1);
    expect(visual.world.x).toBeCloseTo(1);
    expect(visual.world.z).toBeCloseTo(0);
    for (let i = 0; i < 5; i++) advanceRoverVisual(visual, commit, 0.1);
    expect(visual.world).toEqual(point(1, 1));
    expect(visual.odometer).toBeCloseTo(2);
  });
  it('retains the previous committed route if the dock clears its path', () => {
    const commit = motion();
    commit.path = [point(0), point(1), point(1, 1)];
    const visual = createRoverVisual(commit);
    commit.position = point(1, 1);
    commit.odometer = 2;
    commit.path = [];
    advanceRoverVisual(visual, commit, 0.1);
    expect(visual.world.x).toBeCloseTo(0.2);
    expect(visual.world.z).toBe(0);
    expect(visual.resyncCount).toBe(0);
  });
  it('queues an early commit without increasing speed or changing an in-flight corner', () => {
    const commit = motion(),
      visual = createRoverVisual(commit);
    commit.position = point(2);
    commit.odometer = 2;
    for (let i = 0; i < 5; i++) advanceRoverVisual(visual, commit, 0.1);
    commit.position = point(2, 2);
    commit.odometer = 4;
    for (let i = 0; i < 5; i++) advanceRoverVisual(visual, commit, 0.1);
    expect(visual.world).toEqual(point(2));
    for (let i = 0; i < 10; i++) advanceRoverVisual(visual, commit, 0.1);
    expect(visual.world).toEqual(point(2, 2));
    expect(visual.odometer).toBeCloseTo(4);
    expect(visual.resyncCount).toBe(0);
  });
  it('marks missed commits and invalid shortcuts as resyncs rather than fabricating a road', () => {
    const commit = motion(),
      visual = createRoverVisual(commit);
    commit.position = point(10);
    commit.odometer = 10;
    advanceRoverVisual(visual, commit, 0.016);
    expect(visual.resyncReason).toBe('missed-commits');
    expect(visual.world).toEqual(point(10));
    expect(visual.speed).toBe(0);
    commit.position = point(11, 1);
    commit.odometer = 12; // No route explains the corner.
    advanceRoverVisual(visual, commit, 0.016);
    expect(visual.resyncReason).toBe('route-discontinuity');
    expect(visual.resyncCount).toBe(2);
  });
});

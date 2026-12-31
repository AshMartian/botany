import { expect, it } from 'vitest';
import { neighborhoodState, excavationNeighborhood } from '@/models/terrain/ExcavationNeighborhood';
import { newExcavation, type SavedVolumePatch } from '@/models/terrain/ExcavationState';
const patch = (x: number, frame: 'raster' | 'north' = 'raster'): SavedVolumePatch => ({
  key: `${frame}:${x}`,
  frame,
  origin: { x, y: -10, z: 0 },
  width: 8,
  depth: 8,
  nx: 9,
  nz: 9,
  heights: Array(81).fill(0),
  cuts: [],
  chunkX: x / 8,
  chunkZ: 0,
  gridX: 0,
  gridZ: 0,
  resolution: 9,
});
it('never serializes remote cave histories or global machine ledgers into a worker payload', () => {
  const state = newExcavation(),
    local = patch(0),
    neighbor = patch(8);
  state.patches[local.key] = local;
  state.patches[neighbor.key] = neighbor;
  for (let i = 0; i < 4090; i++) {
    const far = patch(1000 + i * 16);
    Object.defineProperty(far, 'cuts', {
      enumerable: true,
      get() {
        throw Error('Remote history read');
      },
    });
    state.patches[far.key] = far;
  }
  state.autoOrdinal = { paid: 37 };
  state.autoRemainder = { paid: 2.25 };
  state.manualRemainder = 0.375;
  const payload = neighborhoodState(state, [local]);
  expect(Object.keys(payload.patches)).toEqual([local.key, neighbor.key]);
  expect(JSON.stringify(payload).length).toBeLessThan(2000);
  expect(payload.manualRemainder).toBe(0);
  expect(payload.autoOrdinal).toEqual({});
  expect(state.autoOrdinal).toEqual({ paid: 37 });
  expect(state.autoRemainder).toEqual({ paid: 2.25 });
  expect(Object.keys(state.patches)).toHaveLength(4092);
});
it('includes uncut new candidate neighbors without attaching an opposite-chart worksite', () => {
  const state = newExcavation(),
    a = patch(0),
    b = patch(8),
    polar = patch(0, 'north');
  state.patches[b.key] = b;
  state.patches[polar.key] = polar;
  expect(excavationNeighborhood(state, [a])).toEqual([a, b]);
  expect(Object.values(neighborhoodState(state, [a]).patches)).toEqual([b]);
});
it('refuses an oversized support component before submitting or changing its source', () => {
  const state = newExcavation();
  for (let i = 0; i < 129; i++) {
    const p = patch(i * 8);
    state.patches[p.key] = p;
  }
  const before = JSON.stringify(state);
  expect(() => neighborhoodState(state, [state.patches['raster:0']])).toThrow(/128/);
  expect(JSON.stringify(state)).toBe(before);
});

it('keeps support job identity stable when remote mining or a manual cooldown changes global counters', () => {
  const state = newExcavation(),
    local = patch(0);
  state.patches[local.key] = local;
  const before = JSON.stringify(neighborhoodState(state, [local]));
  state.manualRemainder = 0.75;
  state.removedVolume = 120;
  state.manualReadyAt = 100000;
  state.autoOrdinal = { remote: 57 };
  state.autoRemainder = { remote: 15 };
  const far = patch(1000);
  state.patches[far.key] = far;
  expect(JSON.stringify(neighborhoodState(state, [local]))).toBe(before);
  expect(state.manualRemainder).toBe(0.75);
  expect(state.removedVolume).toBe(120);
});

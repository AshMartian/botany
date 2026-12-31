// @vitest-environment node
import { readFileSync } from 'node:fs';
import { beforeAll, afterEach, describe, it, expect } from 'vitest';
import {
  initVolumeKernel,
  clearVolumeKernelCache,
  buildVolumePatch,
  previewVolumeCut,
  settleVolumePatches,
  measureVolumeCutRegions,
} from '@/models/terrain/VolumeKernel';
import { applyExcavation, stabilizeExcavation } from '@/models/terrain/ExcavationOperations';
import {
  isExcavation,
  newExcavation,
  type SavedVolumePatch,
} from '@/models/terrain/ExcavationState';
import { terrainDropDistance } from '@/models/terrain/TerrainGravity';
import type { VolumeBrush } from '@/models/terrain/VolumeTypes';
const patch = (x = 0): SavedVolumePatch => ({
  key: `${x}:0:0:0`,
  origin: { x, y: -10, z: 0 },
  width: 8,
  depth: 8,
  nx: 9,
  nz: 9,
  heights: Array(81).fill(0),
  cuts: [],
  chunkX: x / 8,
  chunkZ: 0,
  resolution: 9,
  gridX: 0,
  gridZ: 0,
});
function island(x = 4): SavedVolumePatch {
  let p = patch();
  for (const [i, dx, dz] of [
    [0, -2, 0],
    [1, 2, 0],
    [2, 0, -2],
    [3, 0, 2],
  ]) {
    p = {
      ...p,
      cuts: [
        ...p.cuts,
        {
          id: `trench${i}`,
          center: { x: x + dx, y: -1, z: 4 + dz },
          radius: 1.5,
          axis: { x: 0, y: 2, z: 0 },
        },
      ],
    };
  }
  return p;
}
const undercut = (x = 4): VolumeBrush => ({
  id: 'undercut',
  center: { x, y: -2.5, z: 4 },
  radius: 1.5,
});
describe('gravity support and persisted solid settlement', () => {
  beforeAll(() =>
    initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')))
  );
  afterEach(clearVolumeKernelCache);
  it('drops an undercut isolated island to actual triangle contact, retains its mass and no mining credit', () => {
    const p = island(),
      state = { ...newExcavation(), patches: { [p.key]: p } };
    const raw = previewVolumeCut(p, undercut());
    const result = applyExcavation(state, [p], undercut(), false);
    const next = result.state.patches[p.key];
    expect(next.settlements?.length).toBeGreaterThan(0);
    expect(next.settlements![0].drop).toBeGreaterThan(0.5);
    expect(buildVolumePatch(next).volume).toBeCloseTo(raw.volume, 3);
    expect(result.removedVolume).toBeCloseTo(raw.removedVolume, 6);
    expect(result.state.manualRemainder).toBe(0);
    expect(result.regolith).toBe(0);
    expect(state.patches[p.key]).toBe(p);
    expect(p.settlements).toBeUndefined();
    const restored = JSON.parse(JSON.stringify(result.state));
    expect(isExcavation(restored)).toBe(true);
    clearVolumeKernelCache();
    expect(buildVolumePatch(restored.patches[p.key]).volume).toBeCloseTo(raw.volume, 3);
    const again = settleVolumePatches([restored.patches[p.key]], 'again');
    expect(again[0].settlements).toEqual(next.settlements);
    expect(again[0].cuts).toEqual(next.cuts);
  });
  it('does not collapse a supported roof, a foundation column, or already-paid legacy geometry', () => {
    const p = patch(),
      roof = { ...p, cuts: [{ id: 'cave', center: { x: 4, y: -4, z: 4 }, radius: 2 }] };
    expect(settleVolumePatches([roof], 'roof')[0]).toBe(roof);
    const protectedCut = {
      ...undercut(),
      protectedColumns: [{ x: 4, z: 4, radius: 0.3, top: 1, bottom: -10 }],
    };
    let supported = island();
    supported = { ...supported, cuts: previewVolumeCut(supported, protectedCut).updatedPatch.cuts };
    expect(settleVolumePatches([supported], 'supported')[0].settlements).toBeUndefined();
  });
  it('rejects malformed fall records rather than dropping the old excavation ledger', () => {
    const p = island(),
      result = applyExcavation(
        { ...newExcavation(), patches: { [p.key]: p } },
        [p],
        undercut(),
        false
      ).state;
    expect(isExcavation(result)).toBe(true);
    for (const bad of [NaN, -1, 5000]) {
      const copy = structuredClone(result);
      copy.patches[p.key].settlements![0].drop = bad;
      expect(isExcavation(copy)).toBe(false);
    }
  });
  it('finds edge/face contact against a sloping triangle floor, not a bilinear approximation', () => {
    const moving = buildVolumePatch({
      ...patch(),
      origin: { x: 0, y: 0, z: 0 },
      heights: Array(81).fill(1),
    });
    const ground = buildVolumePatch({
      ...patch(),
      heights: Array.from({ length: 81 }, (_, i) => -2 + (i % 9) * 0.1),
    });
    for (let i = 1; i < ground.positions.length; i += 3) ground.positions[i] -= 10;
    expect(terrainDropDistance(moving, ground)).toBeCloseTo(1.2, 5);
  });
  it('supports bodies across internal sector faces and conserves a detached cross-sector roof', () => {
    // Same physical island centered on x=8. Adjacent sectors must not claim
    // their artificial partition plane is a bedrock support.
    const full = island(8); // translate the actual trench pattern across the join
    const left = patch(),
      right = patch(8);
    left.cuts = full.cuts;
    right.cuts = full.cuts;
    const state = { ...newExcavation(), patches: { [left.key]: left, [right.key]: right } };
    const result = applyExcavation(state, [left, right], undercut(8), false);
    expect(result.state.patches[left.key].settlements?.length).toBeGreaterThan(0);
    expect(result.state.patches[right.key].settlements?.length).toBeGreaterThan(0);
    const before = [left, right].reduce((s, p) => s + previewVolumeCut(p, undercut(8)).volume, 0);
    const after = Object.values(result.state.patches).reduce(
      (s, p) => s + buildVolumePatch(p).volume,
      0
    );
    expect(after).toBeCloseTo(before, 3);
  });
  it.each(['raster', 'north', 'south'] as const)(
    'keeps the %s frame, legacy IDs and finite material identity when settled rock is mined',
    (frame) => {
      const p = { ...island(), frame },
        state = { ...newExcavation(), patches: { [p.key]: p } };
      state.autoOrdinal['bucket-v1:saved'] = 17;
      state.autoRemainder = { old: 2.25 };
      const result = applyExcavation(state, [p], undercut(), false),
        next = result.state.patches[p.key];
      const drop = next.settlements![0].drop;
      const mining = { id: 'mine-fallen', center: { x: 4, y: -0.5 - drop, z: 4 }, radius: 0.8 };
      const mineral = { id: 'finite-ore', center: { x: 4, y: -0.5, z: 4 }, radius: 1 };
      const amounts = measureVolumeCutRegions(next, mining, [mineral]);
      expect(amounts['finite-ore']).toBeGreaterThan(0.05);
      const mined = applyExcavation(result.state, [p], mining, false, [mineral]);
      expect(mined.removedRegions['finite-ore']).toBeCloseTo(amounts['finite-ore'], 6);
      expect(mined.state.autoOrdinal['bucket-v1:saved']).toBe(17);
      expect(mined.state.autoRemainder).toEqual({ old: 2.25 });
      expect(mined.state.patches[p.key].frame).toBe(frame);
      const repeat = applyExcavation(JSON.parse(JSON.stringify(mined.state)), [p], mining, false, [
        mineral,
      ]);
      expect(repeat.removedVolume).toBeCloseTo(0, 6);
    }
  );
  it('migrates an old floating cave on restore without rewriting old cuts, balances or cursors', () => {
    const p = island();
    p.cuts.push(undercut());
    const state = {
      ...newExcavation(),
      patches: { [p.key]: p },
      removedVolume: 88,
      manualRemainder: 0.75,
      autoOrdinal: { 'bucket-v1:old': 51 },
      autoRemainder: { paid: 2.125 },
    };
    const original = JSON.stringify(state);
    const restored = stabilizeExcavation(JSON.parse(original), [p.key], 'restore-test');
    expect(restored.patches[p.key].settlements?.length).toBeGreaterThan(0);
    expect(restored.patches[p.key].cuts).toEqual(p.cuts);
    expect({ ...restored, patches: {} }).toEqual({ ...state, patches: {} });
    expect(
      stabilizeExcavation(JSON.parse(JSON.stringify(restored)), [p.key], 'restore-again')
    ).toEqual(restored);
    expect(JSON.stringify(state)).toBe(original);
  });
  it('does not refill a previously removed ore body when different material falls into its old address', () => {
    const p = island(),
      a = { id: 'upper', center: { x: 4, y: -0.5, z: 4 }, radius: 1 },
      b = { id: 'lower', center: { x: 4, y: -3, z: 4 }, radius: 1 };
    const cut = applyExcavation(
      { ...newExcavation(), patches: { [p.key]: p } },
      [p],
      undercut(),
      false,
      [a, b]
    );
    const next = cut.state.patches[p.key],
      drop = next.settlements![0].drop;
    const mining = { id: 'landed-ore', center: { x: 4, y: -0.5 - drop, z: 4 }, radius: 0.8 };
    const actual = applyExcavation(cut.state, [p], mining, false, [a, b]);
    expect(actual.removedRegions.upper).toBeGreaterThan(0.05);
    expect(actual.removedRegions.lower).toBeLessThan(0.001);
    expect(actual.removedRegions.upper + actual.removedRegions.lower).toBeLessThanOrEqual(
      actual.removedVolume + 1e-6
    );
  });
  it('bounds duplicated cross-sector fall geometry before allocating physics meshes', () => {
    const p = island(),
      result = applyExcavation(
        { ...newExcavation(), patches: { [p.key]: p } },
        [p],
        undercut(),
        false
      ).state;
    const event = result.patches[p.key].settlements![0],
      expanded = {
        ...event,
        positions: Array.from(
          { length: 30000 },
          (_, i) => event.positions[i % event.positions.length]
        ),
      };
    const patches = Object.fromEntries(
      Array.from({ length: 30 }, (_, i) => {
        const key = `${i}:0:0:0`;
        return [
          key,
          {
            ...result.patches[p.key],
            key,
            chunkX: i,
            origin: { x: i * 8, y: -10, z: 0 },
            settlements: [expanded],
          },
        ];
      })
    );
    expect(isExcavation({ ...result, patches })).toBe(false);
    expect(isExcavation(result)).toBe(true);
  });
});

it('cold-reloads a fractional native-grid cross-sector fall identically from every seed and save-key order', () => {
  // Compiled-game engineering fixture that exposed a second ~1m fall on reload.
  // Fractional 128/127 spacing and per-sector floor heights matter here.
  const patches = JSON.parse(
    readFileSync('src/tests/fixtures/terrain/fractional-support.json', 'utf8')
  ) as SavedVolumePatch[];
  const state = { ...newExcavation(), patches: Object.fromEntries(patches.map((p) => [p.key, p])) };
  const first = stabilizeExcavation(state, [patches[0].key], 'fractional-first');
  expect(first.patches[patches[0].key].settlements?.length).toBeGreaterThan(0);
  const saved = JSON.stringify(first);
  for (const seed of patches.map((p) => p.key)) {
    clearVolumeKernelCache();
    const loaded = JSON.parse(saved);
    const repaired = stabilizeExcavation(loaded, [seed], 'fractional-reload');
    expect(repaired).toEqual(loaded);
    expect(JSON.stringify(repaired)).toBe(saved);
  }
  clearVolumeKernelCache();
  const reversed = {
    ...first,
    patches: Object.fromEntries(Object.entries(first.patches).reverse()),
  };
  expect(stabilizeExcavation(reversed, patches.map((p) => p.key).reverse(), 'reverse')).toEqual(
    reversed
  );
});

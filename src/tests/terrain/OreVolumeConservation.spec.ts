// @vitest-environment node
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  clearVolumeKernelCache,
  initVolumeKernel,
  measureVolumeCutRegions,
  previewVolumeCut,
} from '@/models/terrain/VolumeKernel';
import { applyExcavation } from '@/models/terrain/ExcavationOperations';
import {
  isExcavation,
  newExcavation,
  type SavedVolumePatch,
} from '@/models/terrain/ExcavationState';
import type { VolumeBrush, VolumeCutRegion } from '@/models/terrain/VolumeTypes';
import {
  bankOre,
  candidatesNear,
  claimOre,
  discoverOre,
  newOreState,
  validOreState,
} from '@/models/terrain/UndergroundOre';

function patch(x = 0): SavedVolumePatch {
  return {
    key: `sector-${x}`,
    chunkX: x / 8,
    chunkZ: 0,
    gridX: 0,
    gridZ: 0,
    resolution: 9,
    origin: { x, y: -10, z: 0 },
    width: 8,
    depth: 8,
    nx: 9,
    nz: 9,
    heights: Array(81).fill(0),
    cuts: [],
  };
}
const brush: VolumeBrush = { id: 'mixed-cut', center: { x: 4, y: -4, z: 4 }, radius: 2 };
const body: VolumeCutRegion = { id: 'ore-body', center: brush.center, radius: 1 };

describe('exact regional excavation volume', () => {
  beforeAll(async () => {
    await initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')));
  });
  afterEach(clearVolumeKernelCache);

  it('attributes newly removed solid once and keeps ore out of manual regolith credits', () => {
    const result = applyExcavation(newExcavation(), [patch()], brush, true, [body]);
    const measured = measureVolumeCutRegions(patch(), brush, [body]);
    expect(measured[body.id]).toBeGreaterThan(4);
    expect(result.removedRegions[body.id]).toBeCloseTo(measured[body.id], 8);
    expect(result.regolithVolume + result.removedRegions[body.id]).toBeCloseTo(
      result.removedVolume,
      8
    );
    expect(result.regolith).toBe(Math.floor(result.regolithVolume / 4));
    expect(result.state.manualRemainder).toBeCloseTo(
      result.regolithVolume - result.regolith * 4,
      8
    );
  });

  it('returns no new ore for old air after a JSON reload or an overlapping repeat', () => {
    const initial = applyExcavation(newExcavation(), [patch()], brush, true, [body]);
    const restored = JSON.parse(JSON.stringify(initial.state));
    const repeat = applyExcavation(restored, [patch()], brush, true, [body]);
    expect(repeat.removedVolume).toBe(0);
    expect(Object.values(repeat.removedRegions).reduce((a, b) => a + b, 0)).toBe(0);
    const overlap = { ...brush, id: 'overlap', center: { ...brush.center, x: 5 } };
    const partial = applyExcavation(restored, [patch()], overlap, true, [body]);
    // The complete ore body was already removed by the first cut.
    expect(partial.removedRegions[body.id]).toBeCloseTo(0, 8);
    expect(partial.regolithVolume).toBeCloseTo(partial.removedVolume, 8);
  });

  it('excludes protected columns from ore measurement and conserves a cross-sector vein', () => {
    const enclosing = { ...body, radius: 3 };
    const protectedBrush = {
      ...brush,
      protectedColumns: [{ x: 4, z: 4, radius: 0.65, top: 0, bottom: -10 }],
    };
    const protectedResult = applyExcavation(newExcavation(), [patch()], protectedBrush, true, [
      enclosing,
    ]);
    expect(protectedResult.removedRegions[body.id]).toBeCloseTo(protectedResult.removedVolume, 7);
    expect(protectedResult.regolith).toBe(0);
    expect(protectedResult.removedVolume).toBeLessThan(
      previewVolumeCut(patch(), brush).removedVolume
    );
    const across = { ...brush, center: { x: 8, y: -4, z: 4 } };
    const region = { ...enclosing, center: across.center };
    const split = applyExcavation(newExcavation(), [patch(), patch(8)], across, true, [region]);
    expect(split.regolithVolume).toBeCloseTo(0, 7);
    expect(split.removedRegions[region.id]).toBeCloseTo(
      previewVolumeCut(patch(), brush).removedVolume,
      7
    );
  });

  it('rejects overlapping attribution regions atomically and separates equal grid coordinates in different charts', () => {
    const initial = newExcavation();
    expect(() =>
      applyExcavation(initial, [patch()], brush, true, [body, { ...body, id: 'duplicate-body' }])
    ).toThrow(/overlap/);
    expect(initial.patches).toEqual({});
    const raster = applyExcavation(initial, [patch()], brush, true).state;
    const north = { ...patch(), key: 'cap-aeqd-v1:north:0:0:0:0', frame: 'north' as const };
    const combined = applyExcavation(raster, [north], brush, true).state;
    expect(Object.keys(combined.patches)).toHaveLength(2);
    expect(isExcavation(combined)).toBe(true);
    expect(
      isExcavation({
        ...combined,
        patches: { ...combined.patches, [north.key]: { ...north, frame: 'future' } },
      })
    ).toBe(false);
  });

  it('conserves actual dug vein volume through finite ore claims without granting delivery evidence', () => {
    const deposit = candidatesNear({ x: 12, y: 0, z: 12 }, 48, () => 0).find(
      (candidate) => candidate.id === 'ore-v1:raster:0:0'
    )!;
    const sector: SavedVolumePatch = {
      ...patch(),
      origin: { x: 0, y: -32, z: 0 },
      width: 24,
      depth: 24,
    };
    const cut: VolumeBrush = {
      id: 'whole-vein',
      center: deposit.center,
      radius: deposit.radius + 0.1,
    };
    const result = applyExcavation(newExcavation(), [sector], cut, true, [deposit]);
    const ore = discoverOre(newOreState(), [deposit]);
    const oreVolume = result.removedRegions[deposit.id];
    bankOre(ore, deposit.id, oreVolume);
    expect(claimOre(ore, deposit.id, 1000)).toBe(48);
    expect(ore.loose[deposit.id] + ore.deposits[deposit.id].spent * 2).toBeCloseTo(oreVolume, 8);
    expect(result.regolithVolume + oreVolume).toBeCloseTo(result.removedVolume, 8);
    expect(ore.delivered).toEqual({ iron_ore: 0, silica_ore: 0 });
    const restored = JSON.parse(JSON.stringify(ore));
    expect(validOreState(restored)).toBe(true);
    expect(claimOre(restored, deposit.id, 1000)).toBe(0);
    const repeated = applyExcavation(result.state, [sector], cut, true, [deposit]);
    expect(repeated.removedVolume).toBe(0);
    expect(Object.values(repeated.removedRegions).reduce((sum, volume) => sum + volume, 0)).toBe(0);
  });
});

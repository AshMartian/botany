// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  isExcavation,
  MAX_EXCAVATION_CUTS,
  newExcavation,
  type SavedVolumePatch,
} from '@/models/terrain/ExcavationState';
import { planBackfill, quoteBackfill } from '@/models/terrain/ExcavationFill';
import { isExcavatedSector, intersectsExcavationSupport } from '@/models/terrain/ExcavationSupport';
import { applyExcavation } from '@/models/terrain/ExcavationOperations';
import { buildVolumePatch, initVolumeKernel } from '@/models/terrain/VolumeKernel';
import type { VolumeBrush } from '@/models/terrain/VolumeTypes';

function sector(x = 0): SavedVolumePatch {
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
const brush = (x = 4, radius = 2): VolumeBrush => ({
  id: `cut-${x}`,
  center: { x, y: -4, z: 4 },
  radius,
});

describe('persisted excavation accounting', () => {
  beforeAll(async () => {
    await initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')));
  });

  it('quotes actual missing volume across a seam and restores soil without respawning ore', () => {
    const hole = { ...brush(8, 1.2), center: { x: 8, y: -0.3, z: 4 } };
    const ore = [{ id: 'deposit', center: hole.center, radius: 0.9 }];
    const first = applyExcavation(newExcavation(), [sector(), sector(8)], hole, true, ore);
    expect(first.removedRegions.deposit).toBeGreaterThan(0);
    const plan = planBackfill(first.state, [hole.id], 'raster')!;
    expect(plan.patches).toHaveLength(2);
    expect(quoteBackfill(plan).cost).toBe(Math.ceil(first.removedVolume / 4));
    expect(isExcavatedSector(first.state, 7, 4)).toBe(true);
    const restored = JSON.parse(JSON.stringify(first.state));
    for (const patch of plan.patches) {
      restored.patches[patch.key] = patch;
      expect(buildVolumePatch(patch).volume).toBeCloseTo(640, 6);
    }
    expect(isExcavation(restored)).toBe(true);
    expect(isExcavatedSector(restored, 7, 4)).toBe(false);
    expect(
      intersectsExcavationSupport(restored, [{ x: 8, z: 4, radius: 2, top: 0, bottom: -40 }])
    ).toBe(false);
    expect(planBackfill(restored, [hole.id], 'raster')).toBeUndefined();
    const second = applyExcavation(
      restored,
      [sector(), sector(8)],
      { ...hole, id: 'reopen' },
      true,
      ore
    );
    expect(second.removedVolume).toBeCloseTo(first.removedVolume, 6);
    expect(second.removedRegions.deposit ?? 0).toBeCloseTo(0, 6);
    expect(second.state.removedVolume).toBeCloseTo(first.removedVolume * 2, 6);
  });

  it('keeps deep cuts, other scoops and the deposit history intact after a local fill', () => {
    const deep = brush(2, 1);
    const shallow = { ...brush(6, 1), center: { x: 6, y: 0, z: 4 } };
    const a = applyExcavation(newExcavation(), [sector()], deep, true);
    const b = applyExcavation(a.state, [sector()], shallow, true);
    expect(planBackfill(b.state, [deep.id, shallow.id], 'raster')).toBeUndefined();
    expect(planBackfill(b.state, [shallow.id], 'south')).toBeUndefined();
    const plan = planBackfill(b.state, [shallow.id], 'raster')!;
    expect(buildVolumePatch(plan.patches[0]).volume).toBeCloseTo(640 - a.removedVolume, 6);
    expect(plan.patches[0].cuts[0]).toEqual(deep);
    expect(isExcavation({ ...b.state, patches: { [plan.patches[0].key]: plan.patches[0] } })).toBe(
      true
    );
    expect(() =>
      applyExcavation(newExcavation(), [sector()], { ...shallow, backfilled: true }, true)
    ).toThrow();
  });

  it('persists exact cut geometry and manual remainder through JSON reload', () => {
    const initial = newExcavation();
    const result = applyExcavation(initial, [sector()], brush(), true);
    expect(result.regolith).toBe(Math.floor(result.removedVolume / 4));
    expect(result.state.manualRemainder).toBeCloseTo(
      result.removedVolume - result.regolith * 4,
      10
    );
    expect(initial).toEqual(newExcavation());
    const restored: unknown = JSON.parse(JSON.stringify(result.state));
    expect(isExcavation(restored)).toBe(true);
    if (!isExcavation(restored)) throw new Error('Reload failed');
    const mesh = buildVolumePatch(restored.patches['sector-0']);
    expect(mesh.volume).toBeCloseTo(640 - result.removedVolume, 8);
    const repeat = applyExcavation(restored, [sector()], brush(), true);
    expect(repeat.state).toBe(restored);
    expect(repeat.regolith).toBe(0);
    expect(repeat.removedVolume).toBe(0);
  });

  it('conserves volume and resource credits across sectors and duplicate supplied sectors', () => {
    const split = applyExcavation(newExcavation(), [sector(), sector(8), sector()], brush(8), true);
    const whole = applyExcavation(newExcavation(), [sector()], brush(), true);
    expect(split.removedVolume).toBeCloseTo(whole.removedVolume, 6);
    expect(split.regolith).toBe(whole.regolith);
    expect(split.state.manualRemainder).toBeCloseTo(whole.state.manualRemainder, 6);
    expect(Object.keys(split.state.patches)).toHaveLength(2);
  });

  it('preserves manual fractional credit across automation without awarding it twice', () => {
    const small = applyExcavation(newExcavation(), [sector()], brush(2, 0.75), true);
    expect(small.regolith).toBe(0);
    const automated = applyExcavation(small.state, [sector()], brush(5), false);
    expect(automated.regolith).toBe(0);
    expect(automated.state.manualRemainder).toBe(small.removedVolume);
    const manual = applyExcavation(automated.state, [sector()], brush(3, 1), true);
    expect(manual.regolith).toBe(Math.floor((small.removedVolume + manual.removedVolume) / 4));
    expect(manual.state.removedVolume).toBeCloseTo(
      small.removedVolume + automated.removedVolume + manual.removedVolume,
      8
    );
    expect(manual.state.autoOrdinal).toEqual({});
    const repeatAuto = applyExcavation(manual.state, [sector()], brush(5), true);
    expect(repeatAuto.regolith).toBe(0);
  });

  it('credits only excavated volume outside protected support columns', () => {
    const cut = brush();
    cut.protectedColumns = [{ x: 4, z: 4, radius: 0.65, top: 1, bottom: -10 }];
    const supported = applyExcavation(newExcavation(), [sector()], cut, true);
    const unprotected = applyExcavation(newExcavation(), [sector()], brush(), true);
    expect(supported.removedVolume).toBeLessThan(unprotected.removedVolume);
    expect(isExcavation(JSON.parse(JSON.stringify(supported.state)))).toBe(true);
    expect(supported.state.patches['sector-0'].cuts[0].protectedColumns).toEqual(
      cut.protectedColumns
    );
  });

  it('uses persisted topography and rejects conflicting sector aliases', () => {
    const first = applyExcavation(newExcavation(), [sector()], brush(2), true);
    const regenerated = sector();
    regenerated.heights.fill(50);
    const next = applyExcavation(first.state, [regenerated], brush(6), true);
    expect(next.state.patches['sector-0'].heights).toEqual(Array(81).fill(0));
    const alias = { ...sector(), key: 'another-key' };
    expect(() => applyExcavation(first.state, [alias], brush(), true)).toThrow(/Conflicting/);
  });

  it('rejects a full sector atomically rather than discarding old cave data', () => {
    const patch = sector();
    patch.cuts = Array.from({ length: MAX_EXCAVATION_CUTS }, (_, i) => ({
      ...brush(100),
      id: `miss-${i}`,
    }));
    const initial = { ...newExcavation(), patches: { [patch.key]: patch } };
    expect(isExcavation(initial)).toBe(true);
    expect(() => applyExcavation(initial, [sector()], brush(), true)).toThrow(/cut limit/);
    expect(initial.patches[patch.key].cuts).toHaveLength(MAX_EXCAVATION_CUTS);
    expect(initial.removedVolume).toBe(0);
  });

  it('validates bounded finite saves, brushes, supports, grids and counters', () => {
    expect(isExcavation(newExcavation())).toBe(true);
    expect(isExcavation({ ...newExcavation(), manualReadyAt: 1730000000000 })).toBe(true);
    expect(isExcavation({ ...newExcavation(), autoRemainder: { '0:0': 12.5 } })).toBe(true);
    const valid = { ...newExcavation(), patches: { 'sector-0': sector() } };
    const invalid: unknown[] = [
      null,
      [],
      { ...valid, version: 2 },
      { ...valid, removedVolume: NaN },
      { ...valid, manualRemainder: 4 },
      { ...valid, autoOrdinal: { rover: -1 } },
      { ...valid, autoOrdinal: { rover: 1.5 } },
      { ...valid, manualReadyAt: -1 },
      { ...valid, manualReadyAt: Infinity },
      { ...valid, manualReadyAt: Number.MAX_SAFE_INTEGER + 1 },
      { ...valid, autoRemainder: { '0:0': -1 } },
      { ...valid, autoRemainder: { '0:0': NaN } },
      { ...valid, autoRemainder: { '0:0': 4097 } },
    ];
    for (const mutation of [
      { gridX: 1 },
      { resolution: Infinity },
      { nx: 100000 },
      { heights: Array(81).fill(NaN) },
      { cuts: Array(MAX_EXCAVATION_CUTS + 1).fill(brush()) },
      { cuts: [{ ...brush(), radius: Infinity }] },
      {
        cuts: [{ ...brush(), protectedColumns: [{ x: 4, z: 4, radius: 1, top: -10, bottom: 0 }] }],
      },
    ])
      invalid.push({ ...valid, patches: { 'sector-0': { ...sector(), ...mutation } } });
    for (const value of invalid) expect(isExcavation(value)).toBe(false);
    expect(() =>
      applyExcavation(newExcavation(), [sector()], { ...brush(), radius: NaN }, true)
    ).toThrow(/Invalid excavation operation/);
  });
});

// @vitest-environment node
import { beforeAll, afterEach, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  initVolumeKernel,
  clearVolumeKernelCache,
  buildVolumePatch,
  measureVolumeCutRegions,
} from '@/models/terrain/VolumeKernel';
import {
  newExcavation,
  isExcavation,
  REGOLITH_VOLUME,
  type SavedVolumePatch,
} from '@/models/terrain/ExcavationState';
import { applyExcavation } from '@/models/terrain/ExcavationOperations';
import {
  prepareExcavationFill,
  backfillPayment,
  type FillTarget,
} from '@/models/terrain/ExcavationFill';
import { registerSavedGeology, geologyPoint } from '@/models/terrain/GeologyRegistration';
import { geologyVoids } from '@/models/terrain/GeologyView';
import { captureTerrainWork } from '@/models/terrain/TerrainWork';

const sector = (x = 0): SavedVolumePatch => ({
  key: `${x}:0:0:0`,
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
});
const cut = (x = 4, id = 'dig') => ({ id, center: { x, y: -1, z: 4 }, radius: 2 });
const target = (patch: SavedVolumePatch, x = 4, y = -2.8): FillTarget => ({
  patch,
  billable: true,
  voids: [],
  fill: {
    id: 'fill',
    afterCut: patch.cuts.length,
    afterFall: patch.settlements?.length ?? 0,
    brush: { id: 'fill-shape', center: { x, y, z: 4 }, radius: 1.65 },
    verticalScale: 0.35 / 1.65,
  },
});
beforeAll(async () =>
  initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')))
);
afterEach(clearVolumeKernelCache);

it('pays for exact added volume, preserves old cuts, cold-reloads, and can re-dig paid soil without minting material', () => {
  const p = sector(),
    first = applyExcavation(newExcavation(), [p], cut(), true);
  const state = { ...first.state, manualRemainder: 0 };
  const before = JSON.stringify(state),
    old = state.patches[p.key];
  const volume = buildVolumePatch(old).volume;
  const filled = prepareExcavationFill(state, [target(old)]);
  expect(filled.addedVolume).toBeGreaterThan(0.01);
  expect(JSON.stringify(state)).toBe(before);
  const payment = backfillPayment(state.manualRemainder, filled.addedVolume);
  expect(payment.regolith).toBeGreaterThan(0);
  const committed = {
    ...filled.state,
    manualRemainder: payment.remainder,
    filledVolume: filled.addedVolume,
  };
  expect(committed.patches[p.key].cuts).toEqual(old.cuts);
  expect(isExcavation(committed)).toBe(true);
  clearVolumeKernelCache();
  const restored = JSON.parse(JSON.stringify(committed));
  const replay=captureTerrainWork(()=>buildVolumePatch(restored.patches[p.key]));
  expect(replay.timings['fill.support']).toBeUndefined();
  expect(replay.value.volume - volume).toBeCloseTo(
    filled.addedVolume,
    5
  );
  const redig = applyExcavation(restored, [p], cut(4, 'redig'), true);
  expect(redig.removedVolume).toBeCloseTo(filled.addedVolume, 5);
  expect(buildVolumePatch(redig.state.patches[p.key]).volume).toBeCloseTo(volume, 5);
  // Pack + fractional bank conserves all paid regolith, including an almost
  // whole unit represented fractionally at floating-point boundaries.
  expect(redig.regolith * REGOLITH_VOLUME + redig.state.manualRemainder).toBeCloseTo(
    payment.regolith * REGOLITH_VOLUME,
    5
  );
  expect(redig.state.filledVolume).toBe(committed.filledVolume);
  expect(redig.state.removedVolume).toBeCloseTo(first.state.removedVolume + filled.addedVolume, 5);
});

it('does not put removed mineral back into regolith fill', () => {
  const p = sector(),
    first = applyExcavation(newExcavation(), [p], cut(), false);
  const old = first.state.patches[p.key],
    filled = prepareExcavationFill(first.state, [target(old)]);
  const mineral = { id: 'old-vein', center: { x: 4, y: -2.7, z: 4 }, radius: 0.15 };
  const amount = measureVolumeCutRegions(filled.state.patches[p.key], cut(4, 'redig'), [mineral]);
  expect(amount[mineral.id] ?? 0).toBeLessThan(1e-6);
});

it('rejects floating deposits instead of publishing unsupported soil', () => {
  const p = sector(),
    first = applyExcavation(newExcavation(), [p], cut(), true);
  const before = JSON.stringify(first.state),
    request = target(first.state.patches[p.key], 4, -1);
  request.fill.brush.radius = 0.4;
  request.fill.verticalScale = 0.4;
  expect(prepareExcavationFill(first.state, [request]).addedVolume).toBe(0);
  expect(JSON.stringify(first.state)).toBe(before);
});

it('cannot cantilever a soil skin from a rim over a deep pit, but fills its actual floor', () => {
  const p = sector();
  p.cuts = [
    { id: 'deep-pit', center: { x: 4, y: -2.5, z: 4 }, radius: 2, axis: { x: 0, y: 3.5, z: 0 } },
  ];
  const state = { ...newExcavation(), patches: { [p.key]: p } };
  for (let n = 0; n < 4; n++)
    expect(prepareExcavationFill(state, [target(p, 6.1, -0.1)]).addedVolume).toBe(0);
  const floor = prepareExcavationFill(state, [target(p, 4, -6.1)]);
  expect(floor.addedVolume).toBeGreaterThan(0.01);
  const before = JSON.stringify(state);
  clearVolumeKernelCache();
  expect(
    buildVolumePatch(floor.state.patches[p.key]).volume - buildVolumePatch(p).volume
  ).toBeCloseTo(floor.addedVolume, 5);
  expect(JSON.stringify(state)).toBe(before);
});

it('supports a continuous thin layer above an existing slab thinner than the layer height', () => {
  const p = sector();
  p.cuts = [
    { id: 'above', center: { x: 4, y: 1.5, z: 4 }, radius: 2, axis: { x: 0, y: 2.5, z: 0 } },
    { id: 'below', center: { x: 4, y: -4, z: 4 }, radius: 2, axis: { x: 0, y: 2.9, z: 0 } },
  ];
  const state = { ...newExcavation(), patches: { [p.key]: p } };
  const filled = prepareExcavationFill(state, [target(p, 4, -1.1)]);
  expect(filled.addedVolume).toBeGreaterThan(0.2);
  expect(filled.addedVolume).toBeLessThan(Math.PI * 1.65 ** 2 * 0.351);
  clearVolumeKernelCache();
  expect(
    buildVolumePatch(filled.state.patches[p.key]).volume - buildVolumePatch(p).volume
  ).toBeCloseTo(filled.addedVolume, 5);
});

it('is a no-op on intact ground and does not round unused paid fractions away', () => {
  const p = sector(),
    state = newExcavation();
  const fill = prepareExcavationFill(state, [target(p, 4, 0)]);
  expect(fill.addedVolume).toBe(0);
  expect(fill.state).toBe(state);
  const loose = backfillPayment(0.6, 0.2);
  expect(loose.regolith).toBe(0);
  expect(loose.remainder).toBeCloseTo(0.4, 8);
  const paid = backfillPayment(0.2, 4.6);
  expect(paid.regolith).toBe(2);
  expect(paid.remainder).toBeCloseTo(3.6, 8);
  expect(() => backfillPayment(NaN, 1)).toThrow();
  expect(() => backfillPayment(0, -1)).toThrow();
});

it('fills a sector seam once and retains finite records through repeated same-id preparation', () => {
  const ps = [sector(), sector(8)],
    first = applyExcavation(newExcavation(), ps, cut(8), true);
  const requests = ps.map((p) => target(first.state.patches[p.key], 8));
  const filled = prepareExcavationFill(first.state, requests);
  expect(filled.addedVolume).toBeGreaterThan(0);
  expect(filled.state.patches[ps[0].key].fills?.[0].id).toBe('fill');
  const again = prepareExcavationFill(filled.state, requests);
  expect(again.addedVolume).toBe(0);
  expect(again.state).toBe(filled.state);
  expect(() => prepareExcavationFill(first.state, [requests[0], requests[0]])).toThrow(/sector/);
});

it('cold replay keeps fill before subsequent cuts and validates recorded event ordering', () => {
  const p = sector(),
    first = applyExcavation(newExcavation(), [p], cut(), true);
  const filled = prepareExcavationFill(first.state, [target(first.state.patches[p.key])]);
  const redig = applyExcavation(filled.state, [p], cut(4, 'later'), false);
  const warm = buildVolumePatch(redig.state.patches[p.key]).volume;
  clearVolumeKernelCache();
  expect(
    buildVolumePatch(JSON.parse(JSON.stringify(redig.state.patches[p.key]))).volume
  ).toBeCloseTo(warm, 6);
  const invalid = JSON.parse(JSON.stringify(filled.state));
  invalid.patches[p.key].fills[0].afterCut = 100;
  expect(isExcavation(invalid)).toBe(false);
  invalid.patches[p.key].fills[0].afterCut = 1;
  invalid.patches[p.key].fills[0].verticalScale = NaN;
  expect(isExcavation(invalid)).toBe(false);
});

it.each(['north', 'south'] as const)(
  'mirrors a paid %s fill into the original raster cave without recreating mineral',
  (frame) => {
    const p = { ...sector(), origin: { x: 32, y: -10, z: 32 } };
    const brush = { id: 'original', center: { x: 36, y: -1, z: 36 }, radius: 2 };
    const first = applyExcavation(newExcavation(), [p], brush, true);
    registerSavedGeology({ excavation: first.state });
    const source = first.state.patches[p.key];
    const mapped = geologyPoint(brush.center, source, frame);
    const active: SavedVolumePatch = {
      ...sector(),
      key: `${frame}-view`,
      frame,
      origin: { x: mapped.x - 4, y: -10, z: mapped.z - 4 },
    };
    const state = { ...first.state, patches: { ...first.state.patches, [active.key]: active } };
    const voids = geologyVoids(state, active, frame, () => 0);
    expect(voids).toHaveLength(1);
    const sourceFill = target(source, 36, -2.8);
    sourceFill.fill.brush.center.z = 36;
    sourceFill.billable = false;
    sourceFill.fill.yaw = -voids[0].angle;
    const point = geologyPoint(sourceFill.fill.brush.center, source, frame);
    const activeFill = { ...target(active, point.x, point.y), voids };
    activeFill.fill.brush.center.z = point.z;
    const baseline = buildVolumePatch(active, voids).volume;
    const originalVolume = buildVolumePatch(source).volume;
    const filled = prepareExcavationFill(state, [activeFill, sourceFill]);
    expect(filled.addedVolume).toBeGreaterThan(0.01);
    const canonical = filled.state.patches[source.key];
    expect(buildVolumePatch(canonical).volume - originalVolume).toBeCloseTo(filled.addedVolume, 4);
    expect(canonical.cuts).toEqual(source.cuts);
    const restored = JSON.parse(JSON.stringify(filled.state));
    clearVolumeKernelCache();
    const afterVoids = geologyVoids(restored, restored.patches[active.key], frame, () => 0);
    expect(
      buildVolumePatch(restored.patches[active.key], afterVoids).volume - baseline
    ).toBeCloseTo(filled.addedVolume, 4);
    const region = { id: 'spent-vein', center: { ...point }, radius: 0.1 };
    const mineral = measureVolumeCutRegions(
      restored.patches[active.key],
      { id: 'redig', center: mapped, radius: 2 },
      [region],
      afterVoids
    );
    expect(mineral[region.id] ?? 0).toBeLessThan(1e-6);
    expect(restored.removedVolume).toBe(first.state.removedVolume);
  }
);

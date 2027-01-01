import { excavationSurfaceQuery } from '@/models/terrain/ExcavationSurfaceQuery';
// @vitest-environment node
import { beforeAll, afterEach, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  initVolumeKernel,
  clearVolumeKernelCache,
  buildVolumePatch,
  previewVolumeCut,
  measureVolumeCutRegions,
  measureFilledChange,
  prepareVolumeFillMaterial,
} from '@/models/terrain/VolumeKernel';
import {
  newExcavation,
  isExcavation,
  REGOLITH_VOLUME,
  MAX_FILL_VERTICES,
  MAX_FILL_TRIANGLES,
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
import { volumeGridHeight, savedVolumeSurface } from '@/models/terrain/VolumeGrid';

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

it('returns no material for a valid empty sector intersection without requiring positive-stamp metadata', () => {
  const patch = sector();
  const fill = target(patch, 40, -2.8).fill;
  expect(prepareVolumeFillMaterial(patch, fill)).toEqual({
    origin: patch.origin,
    positions: [],
    indices: [],
  });
});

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
  const replay = captureTerrainWork(() => buildVolumePatch(restored.patches[p.key]));
  expect(replay.timings['fill.support']).toBeUndefined();
  expect(replay.value.volume - volume).toBeCloseTo(filled.addedVolume, 5);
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

it('rejects saved soil translated outside its sector or above its original triangle envelope', () => {
  const p = sector(),
    first = applyExcavation(newExcavation(), [p], cut(), true);
  const filled = prepareExcavationFill(first.state, [target(first.state.patches[p.key])]).state;
  expect(isExcavation(filled)).toBe(true);
  for (const [axis, shift] of [
    ['x', 100],
    ['y', 100],
    ['z', -100],
    ['y', -100],
  ] as const) {
    const invalid = JSON.parse(JSON.stringify(filled));
    invalid.patches[p.key].fills[0].material.origin[axis] += shift;
    expect(isExcavation(invalid)).toBe(false);
  }
});

it('bounds serialized soil copies globally and refuses an over-budget edit without changing paid history', () => {
  const p = sector(),
    first = applyExcavation(newExcavation(), [p], cut(), true);
  // This is a structural save-budget fixture. Repeated unused finite vertices
  // exercise hydration size; only the real target sector enters the kernel.
  const far = sector(800);
  const stamp = {
    origin: { ...far.origin },
    positions: Array(4096 * 3).fill(0),
    indices: [0, 1, 2, 0, 3, 1, 1, 3, 2, 2, 3, 0],
  };
  far.fills = Array.from({ length: MAX_FILL_VERTICES / 4096 }, (_, i) => ({
    ...target(far).fill,
    id: 'saved-' + i,
    afterCut: 0,
    material: stamp,
  }));
  const state = { ...first.state, patches: { ...first.state.patches, [far.key]: far } };
  expect(isExcavation(state)).toBe(true);
  const before = JSON.stringify(state);
  expect(() => prepareExcavationFill(state, [target(state.patches[p.key])])).toThrow(
    /save capacity/
  );
  expect(JSON.stringify(state)).toBe(before);
  const damaged = JSON.parse(before);
  damaged.patches[far.key].fills.push({ ...damaged.patches[far.key].fills[0], id: 'extra-copy' });
  expect(isExcavation(damaged)).toBe(false);
  const triangles = JSON.parse(before);
  triangles.patches[far.key].fills = Array.from({ length: 17 }, (_, i) => ({
    ...target(far).fill,
    id: 'index-copy-' + i,
    afterCut: 0,
    material: {
      origin: far.origin,
      positions: Array(12).fill(0),
      indices: Array(8192 * 3).fill(0),
    },
  }));
  expect(17 * 8192).toBeGreaterThan(MAX_FILL_TRIANGLES);
  expect(isExcavation(triangles)).toBe(false);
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
    registerSavedGeology({ excavation: state });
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
    const redig = applyExcavation(
      restored,
      [restored.patches[active.key]],
      { id: 'foreign-redig', center: mapped, radius: 2.25 },
      true,
      [],
      (q) => geologyVoids(restored, q, frame, () => 0)
    );
    const canonicalAfter = redig.state.patches[source.key];
    expect(
      buildVolumePatch(
        canonicalAfter,
        geologyVoids(redig.state, canonicalAfter, 'raster', () => 0)
      ).volume
    ).toBeLessThanOrEqual(originalVolume + 1e-5);
    const noFreeRepeat = applyExcavation(
      redig.state,
      [canonicalAfter],
      { ...brush, id: 'canonical-redig' },
      true,
      [],
      (q) => geologyVoids(redig.state, q, 'raster', () => 0)
    );
    expect(noFreeRepeat.removedVolume).toBeLessThan(1e-6);
    expect(noFreeRepeat.regolith).toBe(0);
    expect(noFreeRepeat.state.filledVolume).toBe(redig.state.filledVolume);
  }
);

it.each(['north', 'south'] as const)(
  'keeps successive paid layers after a %s Dig with a different curved native surface',
  (frame) => {
    const source = { ...sector(), origin: { x: 32, y: -10, z: 32 } };
    source.heights = Array.from({ length: 81 }, (_, j) => 0.15 * Math.abs((j % 9) - 4));
    const originalCut = { id: 'old-cave', center: { x: 36, y: -1, z: 36 }, radius: 2 };
    let state = applyExcavation(newExcavation(), [source], originalCut, false).state;
    registerSavedGeology({ excavation: state });
    const p = state.patches[source.key],
      mapped = geologyPoint(originalCut.center, p, frame);
    const active: SavedVolumePatch = {
      ...sector(),
      key: 'active-' + frame,
      frame,
      origin: { x: mapped.x - 4, y: -10, z: mapped.z - 4 },
      heights: Array.from(
        { length: 81 },
        (_, i) => -1 + 0.3 * Math.sin(((i % 9) - 4) * 0.7) * Math.cos((Math.floor(i / 9) - 4) * 0.6)
      ),
    };
    state = { ...state, patches: { ...state.patches, [active.key]: active } };
    registerSavedGeology({ excavation: state });
    const height = (patch: SavedVolumePatch) => (x: number, z: number) =>
      volumeGridHeight(patch, patch.heights, x - patch.origin.x, z - patch.origin.z);
    const dig = { id: 'active-dig', center: { x: mapped.x, y: -4, z: mapped.z }, radius: 0.65 };
    const beforeDig = state.removedVolume;
    state = applyExcavation(state, [active], dig, false, [], (q) =>
      geologyVoids(state, q, frame, height(active))
    ).state;
    expect(state.removedVolume).toBeGreaterThan(beforeDig);
    const spent = state.removedVolume;
    for (let i = 0; i < 2; i++) {
      const a = state.patches[active.key],
        canonical = state.patches[p.key];
      const views = geologyVoids(state, a, frame, height(a)),
        view = views.find((v) => v.patch.key === p.key)!;
      const activeFill = target(a, mapped.x, -4.75 + i * 0.35);
      activeFill.fill.brush.center.z = mapped.z;
      activeFill.fill.id = 'layer-' + i;
      activeFill.voids = views;
      const center = geologyPoint(activeFill.fill.brush.center, a, 'raster');
      const mirror = target(canonical, center.x, center.y);
      mirror.fill.brush.center.z = center.z;
      mirror.fill.id = activeFill.fill.id;
      mirror.billable = false;
      mirror.fill.yaw = -view.angle;
      mirror.fill.heightOffsets = view.targetHeights!.map((h, j) => h - canonical.heights[j]);
      mirror.voids = geologyVoids(
        state,
        canonical,
        'raster',
        savedVolumeSurface(
          Object.values(state.patches).filter((q) => (q.frame ?? 'raster') === 'raster'),
          canonical
        )
      );
      const canonicalBefore = buildVolumePatch(canonical, mirror.voids).volume;
      const filled = prepareExcavationFill(state, [activeFill, mirror]);
      expect(filled.addedVolume).toBeGreaterThan(0.01);
      const c = filled.state.patches[p.key];
      const canonicalGain =
        buildVolumePatch(
          c,
          geologyVoids(
            filled.state,
            c,
            'raster',
            savedVolumeSurface(
              Object.values(filled.state.patches).filter((q) => (q.frame ?? 'raster') === 'raster'),
              c
            )
          )
        ).volume - canonicalBefore;
      expect(canonicalGain).toBeCloseTo(filled.addedVolume, 3);
      state = { ...filled.state, filledVolume: (state.filledVolume ?? 0) + filled.addedVolume };
      const activeSaved = state.patches[a.key],
        canonicalSaved = state.patches[p.key];
      const surface = (patch: SavedVolumePatch, chart: 'raster' | 'north' | 'south') => {
        const sample = savedVolumeSurface(
          Object.values(state.patches).filter((q) => (q.frame ?? 'raster') === chart),
          patch
        );
        const mesh = buildVolumePatch(patch, geologyVoids(state, patch, chart, sample));
        return {
          sample,
          query: excavationSurfaceQuery(
            [
              {
                ...mesh,
                origin: patch.origin,
                width: patch.width,
                depth: patch.depth,
                normals: [],
                depths: [],
              },
            ],
            sample
          ),
        };
      };
      const activeSurface = surface(activeSaved, frame),
        canonicalSurface = surface(canonicalSaved, 'raster');
      for (const dx of [-0.1, 0, 0.1])
        for (const dz of [-0.1, 0, 0.1])
          for (const y of [-4.9, -4.6, -4.4, -4.2, -3.8]) {
            const q = { x: mapped.x + dx, y, z: mapped.z + dz },
              other = geologyPoint(q, activeSaved, 'raster');
            other.y += canonicalSurface.sample(other.x, other.z) - activeSurface.sample(q.x, q.z);
            expect(canonicalSurface.query.solid(other.x, other.y, other.z)).toBe(
              activeSurface.query.solid(q.x, q.y, q.z)
            );
          }
      const before = buildVolumePatch(
        state.patches[a.key],
        geologyVoids(state, state.patches[a.key], frame, height(a))
      ).volume;
      const restored = JSON.parse(JSON.stringify(state));
      clearVolumeKernelCache();
      expect(
        buildVolumePatch(
          restored.patches[a.key],
          geologyVoids(restored, restored.patches[a.key], frame, height(a))
        ).volume
      ).toBeCloseTo(before, 5);
      expect(restored.removedVolume).toBe(spent);
      expect(restored.patches[p.key].cuts).toEqual(p.cuts);
      state = restored;
    }
  }
);

it('uses neighboring saved triangles and extrapolates edge slopes at rotated foreign grid nodes', () => {
  const p = sector();
  p.heights = Array.from({ length: 81 }, (_, i) => i % 9);
  const adjacent = sector(8);
  adjacent.heights = Array.from({ length: 81 }, (_, i) => 8 + (i % 9) * 2);
  const surface = savedVolumeSurface([p, adjacent], p);
  expect(surface(-2, 4)).toBe(-2);
  expect((surface(-2, 4) + surface(2, 4)) / 2).toBe(0);
  expect(surface(10, 4)).toBe(12);
  expect(volumeGridHeight(p, p.heights, -2, 4)).toBe(0);
});

it('reuses continuous support skins through16 paid fill and re-dig cycles without a growing prism workface', () => {
  const p = sector();
  let state = applyExcavation(newExcavation(), [p], cut(), false).state;
  const original = buildVolumePatch(state.patches[p.key]),
    baseline = original.volume;
  const neighbor = sector(8);
  neighbor.cuts = [cut(12, 'neighbor-cave')];
  const neighborVolume = buildVolumePatch(neighbor).volume;
  let paid = 0,
    received = 0;
  for (let i = 0; i < 16; i++) {
    const request = target(state.patches[p.key]);
    request.fill.id = 'repeat-' + i;
    const measure = captureTerrainWork(() => prepareExcavationFill(state, [request]));
    expect(measure.timings['fill.support.prism']).toBeUndefined();
    expect(measure.timings['fill.support.shell']?.calls ?? 0).toBeLessThanOrEqual(8);
    const fill = measure.value,
      payment = backfillPayment(state.manualRemainder, fill.addedVolume);
    paid += payment.regolith;
    state = {
      ...fill.state,
      manualRemainder: payment.remainder,
      filledVolume: (state.filledVolume ?? 0) + fill.addedVolume,
    };
    const redig = applyExcavation(state, [p], cut(4, 'repeat-dig-' + i), true);
    received += redig.regolith;
    state = redig.state;
    expect(buildVolumePatch(state.patches[p.key]).volume).toBeCloseTo(baseline, 5);
    expect(paid * 4 - received * 4 - state.manualRemainder).toBeCloseTo(0, 5);
  }
  const mesh = buildVolumePatch(state.patches[p.key]);
  expect(mesh.indices.length).toBeLessThan(original.indices.length * 8);
  const retained = captureTerrainWork(() => buildVolumePatch(neighbor));
  expect(retained.timings['history.replay']).toBeUndefined();
  expect(retained.value.volume).toBe(neighborVolume);
  clearVolumeKernelCache();
  expect(buildVolumePatch(JSON.parse(JSON.stringify(state.patches[p.key]))).volume).toBeCloseTo(
    baseline,
    5
  );
});

it('fills both upward decks of a thin-roof cave with valid skin geometry or refuses atomically', () => {
  const p = sector();
  p.cuts = [
    { id: 'upper-room', center: { x: 4, y: -1.5, z: 4 }, radius: 1.4 },
    { id: 'lower-room', center: { x: 4, y: -4.4, z: 4 }, radius: 1.4 },
  ];
  let state = { ...newExcavation(), patches: { [p.key]: p } };
  for (const y of [-3, -5.9]) {
    const before = JSON.stringify(state),
      request = target(state.patches[p.key], 4, y);
    request.fill.id = 'deck-' + y;
    try {
      const result = prepareExcavationFill(state, [request]);
      expect(isExcavation(result.state)).toBe(true);
      expect(result.addedVolume).toBeGreaterThan(0.01);
      const volume = buildVolumePatch(result.state.patches[p.key]).volume;
      clearVolumeKernelCache();
      expect(
        buildVolumePatch(JSON.parse(JSON.stringify(result.state.patches[p.key]))).volume
      ).toBeCloseTo(volume, 5);
      expect(JSON.stringify(state)).toBe(before);
      state = result.state;
    } catch (error) {
      // An unsupported/self-intersecting sweep is a refusal, never a hull bridge
      // or partly committed layer. Assertion failures must remain failures.
      if (!(error instanceof Error) || !/geometry|supported|detailed|shape/i.test(error.message))
        throw error;
      expect(JSON.stringify(state)).toBe(before);
    }
  }
});

it('refuses backfill over cross-chart settled history without changing either record', () => {
  const p = sector();
  p.cuts = [cut()];
  p.settlements = [
    {
      id: 'old-fall',
      afterCut: 1,
      origin: p.origin,
      positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1],
      indices: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3],
      drop: 0.2,
    },
  ];
  const foreign = { ...sector(), key: 'foreign', frame: 'north' as const, cuts: [cut()] };
  const state = { ...newExcavation(), patches: { [p.key]: p, [foreign.key]: foreign } },
    before = JSON.stringify(state);
  const request = target(p);
  request.voids = [
    { patch: foreign, origin: foreign.origin, angle: 0, targetHeights: foreign.heights },
  ];
  expect(() => prepareExcavationFill(state, [request])).toThrow(/Backfill unavailable/);
  expect(JSON.stringify(state)).toBe(before);
});

it.each([false, true])('keeps soil-workface gravity safe with registered air=%s', (registered) => {
  const p = sector();
  for (const [i, dx, dz] of [
    [0, -2, 0],
    [1, 2, 0],
    [2, 0, -2],
    [3, 0, 2],
  ])
    p.cuts.push({
      id: 'trench-' + i,
      center: { x: 4 + dx, y: -1, z: 4 + dz },
      radius: 1.5,
      axis: { x: 0, y: 2, z: 0 },
    });
  const foreign = { ...sector(), key: 'old-foreign', frame: 'north' as const, cuts: [p.cuts[0]] };
  const view = { patch: foreign, origin: foreign.origin, angle: 0, targetHeights: foreign.heights };
  const initial = { ...newExcavation(), patches: { [p.key]: p, [foreign.key]: foreign } };
  const request = target(p, 4, -3.1);
  request.fill.brush.center.z = 6;
  request.voids = registered ? [view] : [];
  const filled = prepareExcavationFill(initial, [request]);
  expect(filled.addedVolume).toBeGreaterThan(0.01);
  const before = JSON.stringify(filled.state),
    undercut = { id: 'release-island', center: { x: 4, y: -2.5, z: 4 }, radius: 1.5 };
  if (registered) {
    expect(() =>
      applyExcavation(filled.state, [filled.state.patches[p.key]], undercut, true, [], () => [view])
    ).toThrow(/Ground support blocks this cut/);
  } else {
    const raw = previewVolumeCut(filled.state.patches[p.key], undercut);
    const result = applyExcavation(filled.state, [filled.state.patches[p.key]], undercut, true);
    expect(result.state.patches[p.key].settlements?.length).toBeGreaterThan(0);
    expect(buildVolumePatch(result.state.patches[p.key]).volume).toBeCloseTo(raw.volume, 3);
    expect(result.removedVolume).toBeCloseTo(raw.removedVolume, 6);
  }
  expect(JSON.stringify(filled.state)).toBe(before);
});

it('includes an adjacent registered soil sector when an unfilled seed severs their shared roof', () => {
  const left = sector(),
    right = sector(8);
  for (const [i, dx, dz] of [
    [0, -2, 0],
    [1, 2, 0],
    [2, 0, -2],
    [3, 0, 2],
  ]) {
    const trench = {
      id: 'shared-trench-' + i,
      center: { x: 8 + dx, y: -1, z: 4 + dz },
      radius: 1.5,
      axis: { x: 0, y: 2, z: 0 },
    };
    left.cuts.push(trench);
    right.cuts.push(trench);
  }
  right.cuts.push({ id: 'old-right-undercut', center: { x: 8, y: -2.5, z: 4 }, radius: 1.5 });
  const foreign = {
    ...sector(8),
    key: 'registered-north-trench',
    frame: 'north' as const,
    cuts: [right.cuts[2]],
  };
  const view = { patch: foreign, origin: foreign.origin, angle: 0, targetHeights: foreign.heights };
  const initial = {
    ...newExcavation(),
    patches: { [left.key]: left, [right.key]: right, [foreign.key]: foreign },
  };
  const request = target(right, 10, -3.1);
  request.voids = [view];
  const filled = prepareExcavationFill(initial, [request]);
  expect(filled.addedVolume).toBeGreaterThan(0.01);
  expect(filled.state.patches[left.key].fills).toBeUndefined();
  const before = JSON.stringify(filled.state);
  expect(() =>
    applyExcavation(
      filled.state,
      [filled.state.patches[left.key]],
      { id: 'new-left-undercut', center: { x: 8, y: -2.5, z: 4 }, radius: 1.5 },
      true,
      [],
      (q) => (q.key === right.key ? [view] : [])
    )
  ).toThrow(/Ground support blocks this cut/);
  expect(JSON.stringify(filled.state)).toBe(before);
});

it('does not persist or bill sub-display saturated backfill, even on repeated cold attempts', () => {
  const p = sector();
  const tiny = { id: 'tiny-crown', center: { x: 4, y: -0.02, z: 4 }, radius: 0.1 };
  const first = applyExcavation(newExcavation(), [p], tiny, true);
  expect(first.removedVolume).toBeGreaterThan(0);
  expect(first.removedVolume).toBeLessThan(0.005);
  const state = first.state,
    before = JSON.stringify(state);
  for (let i = 0; i < 8; i++) {
    clearVolumeKernelCache();
    const request = target(state.patches[p.key], 4, -0.02);
    request.fill.id = 'saturated-' + i;
    const work = captureTerrainWork(() => prepareExcavationFill(state, [request]));
    expect(work.timings['fill.support']).toBeUndefined();
    const result = work.value;
    expect(result.addedVolume).toBe(0);
    expect(result.state).toBe(state);
    expect(backfillPayment(state.manualRemainder, result.addedVolume)).toEqual({
      regolith: 0,
      remainder: state.manualRemainder,
    });
    expect(JSON.stringify(state)).toBe(before);
  }
});

it('persists bounded reconstruction metadata and rejects corrupted metadata before kernel replay', () => {
  const p = sector(),
    first = applyExcavation(newExcavation(), [p], cut(), true);
  const filled = prepareExcavationFill(first.state, [target(first.state.patches[p.key])]);
  const material = filled.state.patches[p.key].fills![0].material!;
  expect(material.tolerance).toBeGreaterThanOrEqual(0);
  expect(material.tolerance).toBeLessThanOrEqual(0.001);
  const volume = buildVolumePatch(filled.state.patches[p.key]).volume;
  clearVolumeKernelCache();
  expect(
    buildVolumePatch(JSON.parse(JSON.stringify(filled.state.patches[p.key]))).volume
  ).toBeCloseTo(volume, 6);
  for (const bad of [
    { tolerance: Number.NaN },
    { tolerance: 1 },
    { mergeFromVert: [0], mergeToVert: [] },
    { mergeFromVert: [0], mergeToVert: [100000] },
  ]) {
    const copy = JSON.parse(JSON.stringify(filled.state));
    Object.assign(copy.patches[p.key].fills[0].material, bad);
    expect(isExcavation(copy)).toBe(false);
    expect(() => buildVolumePatch(copy.patches[p.key])).toThrow(/saved soil geometry/);
  }
});

it('keeps small sector corners when their combined stroke is meaningful', () => {
  const patches = [
    [0, 0],
    [8, 0],
    [0, 8],
    [8, 8],
  ].map(([x, z]) => {
    const p = sector(x);
    p.origin.z = z;
    p.chunkZ = z / 8;
    p.key = `${x}:${z}`;
    return p;
  });
  const first = applyExcavation(
    newExcavation(),
    patches,
    { id: 'tiny-shared-crown', center: { x: 8, y: -0.02, z: 8 }, radius: 0.17 },
    true
  );
  expect(first.removedVolume).toBeGreaterThan(0.005);
  expect(first.removedVolume).toBeLessThan(0.02);
  const targets = patches.map((p) => {
    const request = target(first.state.patches[p.key], 8, -0.02);
    request.fill.brush.center.z = 8;
    return request;
  });
  const result = prepareExcavationFill(first.state, targets);
  expect(result.addedVolume).toBeGreaterThan(0.005);
  expect(Object.values(result.state.patches).every((p) => p.fills?.length === 1)).toBe(true);
});

it('refuses fragmented support before constructing its many shells, without truncation or payment', () => {
  const p = sector(),
    first = applyExcavation(newExcavation(), [p], cut(), true);
  const positions: number[] = [],
    indices: number[] = [];
  //65 small, grounded soil columns have disconnected upward decks. Their
  //vertical sides must not become a bridge or one expensive union per island.
  for (let i = 0; i < 65; i++) {
    const x = 3.15 + (i % 9) * 0.2,
      z = 3.25 + Math.floor(i / 9) * 0.2,
      n = positions.length / 3;
    positions.push(
      x,
      7.8,
      z,
      x + 0.06,
      7.8,
      z,
      x,
      7.8,
      z + 0.06,
      x + 0.06,
      7.8,
      z + 0.06,
      x,
      6.9,
      z,
      x + 0.06,
      6.9,
      z,
      x,
      6.9,
      z + 0.06,
      x + 0.06,
      6.9,
      z + 0.06
    );
    indices.push(...[0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6].map((v) => v + n));
    for (const [a, b] of [
      [0, 1],
      [1, 3],
      [3, 2],
      [2, 0],
    ])
      indices.push(n + a, n + b, n + a + 4, n + b, n + b + 4, n + a + 4);
  }
  const old = first.state.patches[p.key];
  const patch: SavedVolumePatch = {
    ...old,
    fills: [
      {
        id: 'grounded-fragments',
        afterCut: old.cuts.length,
        afterFall: 0,
        brush: { id: 'old-soil', center: { x: 4, y: -2.6, z: 4 }, radius: 1.65 },
        verticalScale: 0.35 / 1.65,
        material: { origin: { ...p.origin }, positions, indices },
      },
    ],
  };
  const state = { ...first.state, patches: { [p.key]: patch } };
  expect(isExcavation(state)).toBe(true);
  const before = JSON.stringify(state);
  const work = captureTerrainWork(() => {
    try {
      prepareExcavationFill(state, [target(patch, 4, -2.25)]);
    } catch (error) {
      return error;
    }
  });
  expect(work.value).toBeInstanceOf(Error);
  expect(String(work.value)).toMatch(/Soil support is too detailed/);
  expect(work.timings['fill.support.shell']).toBeUndefined();
  expect(JSON.stringify(state)).toBe(before);
});

it('accepts a first meaningful Raise on the retained fractional four-sector rough cavity', () => {
  const { state, request } = JSON.parse(
    readFileSync('src/tests/fixtures/terrain/fresh-boundary-fill.json', 'utf8')
  );
  expect(isExcavation(state)).toBe(true);
  const before = JSON.stringify(state);
  const patches = Object.values(state.patches) as SavedVolumePatch[];
  const originalVolume = patches.reduce((sum, patch) => sum + buildVolumePatch(patch).volume, 0);
  const targets: FillTarget[] = patches.map((patch) => ({
    patch,
    billable: true,
    voids: [],
    fill: {
      id: request.id,
      afterCut: patch.cuts.length,
      afterFall: patch.settlements?.length ?? 0,
      brush: { id: request.id, center: request.center, radius: request.radius },
      verticalScale: request.verticalScale,
    },
  }));
  const result = prepareExcavationFill(state, targets);
  expect(result.addedVolume).toBeGreaterThanOrEqual(0.005);
  expect(JSON.stringify(state)).toBe(before);
  const payment = backfillPayment(state.manualRemainder, result.addedVolume);
  expect(payment.regolith * 4 + state.manualRemainder - payment.remainder).toBeCloseTo(
    result.addedVolume,
    7
  );
  const committed = {
    ...result.state,
    manualRemainder: payment.remainder,
    filledVolume: result.addedVolume,
  };
  expect(isExcavation(committed)).toBe(true);
  for (const patch of patches) {
    expect(committed.patches[patch.key].cuts).toEqual(patch.cuts);
    expect(committed.patches[patch.key].heights).toEqual(patch.heights);
  }
  clearVolumeKernelCache();
  const restored = JSON.parse(JSON.stringify(committed));
  const restoredVolume = (Object.values(restored.patches) as SavedVolumePatch[]).reduce(
    (sum, patch) => sum + buildVolumePatch(patch).volume,
    0
  );
  expect(restoredVolume - originalVolume).toBeCloseTo(result.addedVolume, 4);
});

it('rotates the soil footprint with a non-grid chart yaw and cold-reloads its literal soil', () => {
  const p = sector();
  const first = applyExcavation(
    newExcavation(),
    [p],
    {
      id: 'flat-bearing-floor',
      center: { x: 4, y: -1, z: 4 },
      radius: 3,
      axis: { x: 0, y: 2, z: 0 },
      quarryColumn: true,
    },
    false
  );
  const old = first.state.patches[p.key];
  const ordinary = target(old, 4, -2.8);
  const angle = 0.37; // Deliberately not a cardinal or ordinary grid angle.
  const a = prepareExcavationFill(first.state, [ordinary]);
  const b = prepareExcavationFill(first.state, [
    { ...ordinary, fill: { ...ordinary.fill, id: 'turned-fill', yaw: angle } },
  ]);
  expect(a.addedVolume).toBeGreaterThan(0.005);
  expect(b.addedVolume).toBeCloseTo(a.addedVolume, 4);
  const plain = a.state.patches[p.key].fills!.at(-1)!.material!;
  const turned = b.state.patches[p.key].fills!.at(-1)!.material!;
  const footprint = (positions: number[], yaw: number) => {
    const xs: number[] = [],
      zs: number[] = [];
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i] - 4,
        z = positions[i + 2] - 4;
      xs.push(Math.cos(yaw) * x + Math.sin(yaw) * z + 4);
      zs.push(-Math.sin(yaw) * x + Math.cos(yaw) * z + 4);
    }
    return [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  };
  const expected = footprint(plain.positions, angle),
    actual = footprint(turned.positions, 0);
  actual.forEach((v, i) => expect(v).toBeCloseTo(expected[i], 4));
  const payment = backfillPayment(first.state.manualRemainder, b.addedVolume);
  expect(payment.regolith * 4 + first.state.manualRemainder - payment.remainder).toBeCloseTo(
    b.addedVolume,
    7
  );
  const before = buildVolumePatch(b.state.patches[p.key]);
  clearVolumeKernelCache();
  const restored = JSON.parse(JSON.stringify(b.state.patches[p.key]));
  expect(restored.cuts).toEqual(old.cuts);
  expect(buildVolumePatch(restored).volume).toBeCloseTo(before.volume, 6);
  expect(footprint(restored.fills.at(-1).material.positions, 0)).toEqual(actual);
});

it('still refuses a tiny truly detached soil piece alongside a larger terrain body', () => {
  const p = sector(),
    first = applyExcavation(newExcavation(), [p], cut(), true),
    old = first.state.patches[p.key];
  // An 8 mL cube, half a metre above the cavity floor, has ZERO bearing.
  // Such a crumb may accompany a meaningful multi-sector stroke; small size
  // does not exempt it from the same physical support rule.
  const x = 3.99,
    y = 7.49,
    z = 3.99,
    w = 0.02;
  const positions = [
    x,
    y + w,
    z,
    x + w,
    y + w,
    z,
    x,
    y + w,
    z + w,
    x + w,
    y + w,
    z + w,
    x,
    y,
    z,
    x + w,
    y,
    z,
    x,
    y,
    z + w,
    x + w,
    y,
    z + w,
  ];
  const indices = [0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6];
  for (const [a, b] of [
    [0, 1],
    [1, 3],
    [3, 2],
    [2, 0],
  ])
    indices.push(a, b, a + 4, b, b + 4, a + 4);
  const fill = target(old).fill;
  const after = {
    ...old,
    fills: [{ ...fill, material: { origin: { ...p.origin }, positions, indices } }],
  };
  expect(isExcavation({ ...first.state, patches: { [p.key]: after } })).toBe(true);
  expect(() =>
    measureFilledChange([{ before: old, after, beforeVoids: [], afterVoids: [] }])
  ).toThrow(/Backfill needs supported ground/);
});

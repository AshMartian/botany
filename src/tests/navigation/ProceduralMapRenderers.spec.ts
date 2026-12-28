import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NullEngine, Scene } from '@babylonjs/core';
import {
  MapDwellRefinement,
  cachedMapRefinementPixels,
  SurveyOverview,
} from '@/models/navigation/SurveyOverview';
import { createPlanetMarkerBatch, resolvePlanetSitePick } from '@/models/navigation/PlanetRenderer';
import type { LiveMapTile } from '@/models/navigation/LiveMapTileAdapter';

const adapter = vi.hoisted(() => ({
  overview: vi.fn(),
  request: vi.fn(),
  subscribe: vi.fn(() => () => undefined),
  diagnostics: vi.fn(() => ({})),
}));
vi.mock('@/models/navigation/LiveMapTileAdapter', () => ({ getLiveMapTileAdapter: () => adapter }));
beforeEach(() => {
  vi.useFakeTimers();
  adapter.overview.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('refines real requested source sizes only after 250ms/750ms of stable view', () => {
  const apply = vi.fn(),
    schedule = new MapDwellRefinement(apply);
  schedule.move('A');
  expect(apply.mock.calls.map((call) => call.slice(0, 2))).toEqual([['coarse', 64]]);
  vi.advanceTimersByTime(249);
  expect(apply).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  expect(apply.mock.lastCall?.slice(0, 2)).toEqual(['native', 128]);
  vi.advanceTimersByTime(500);
  expect(apply.mock.lastCall?.slice(0, 2)).toEqual(['fine', 256]);
  schedule.cancel();
});
it('cancels obsolete high resolution stages and restarts dwell without coordinate changes', () => {
  const apply = vi.fn(),
    schedule = new MapDwellRefinement(apply);
  schedule.move('A');
  vi.advanceTimersByTime(200);
  schedule.move('B');
  vi.advanceTimersByTime(50);
  expect(apply.mock.calls.map((call) => call[0])).toEqual(['coarse', 'coarse']);
  vi.advanceTimersByTime(200);
  expect(apply.mock.lastCall?.[0]).toBe('native');
  schedule.cancel();
  const count = apply.mock.calls.length;
  vi.advanceTimersByTime(1000);
  expect(apply).toHaveBeenCalledTimes(count);
});
it('uses cached fine art immediately and caps touch refinement at128 without artificial delay', () => {
  const desktop = vi.fn(),
    touch = vi.fn();
  const full = new MapDwellRefinement(desktop),
    low = new MapDwellRefinement(touch, 128);
  full.move('cached', 256);
  expect(desktop.mock.calls.map((call) => call[0])).toEqual(['fine']);
  low.move('touch');
  vi.advanceTimersByTime(1000);
  expect(touch.mock.calls.map((call) => call.slice(0, 2))).toEqual([
    ['coarse', 64],
    ['native', 128],
  ]);
  full.cancel();
  low.cancel();
});
it('declares cached readiness only when every required visible tile exists at that resolution', () => {
  const requests = [
    { chart: 'raster' as const, x: 1, z: 2, lod: 0 },
    { chart: 'raster' as const, x: 2, z: 2, lod: 0 },
  ];
  const peek = vi.fn((request) =>
    request.pixels === 128 || request.x === 1 ? ({} as LiveMapTile) : undefined
  );
  expect(cachedMapRefinementPixels({ peek }, requests, 256)).toBe(128);
  expect(cachedMapRefinementPixels({ peek }, [], 256)).toBe(0);
});
it('batches1000 globe sites into one mesh/material and resolves exact thin-instance destinations', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const sites = Array.from({ length: 1000 }, (_, i) => ({
    id: `base-${i}`,
    position: { x: i * 17, z: 4000 },
  }));
  const batch = createPlanetMarkerBatch(scene, 'bases', '#8ce8ff', sites);
  expect(scene.meshes).toHaveLength(1);
  expect(scene.materials).toHaveLength(1);
  expect(batch.mesh.thinInstanceCount).toBe(1000);
  expect(resolvePlanetSitePick({ pickedMesh: batch.mesh, thinInstanceIndex: 987 })).toEqual({
    siteId: 'base-987',
    point: sites[987].position,
  });
  expect(resolvePlanetSitePick({ pickedMesh: batch.mesh, thinInstanceIndex: -1 })).toBeNull();
  batch.mesh.dispose(false, true);
  expect(scene.meshes).toHaveLength(0);
  expect(scene.materials).toHaveLength(0);
  scene.dispose();
  engine.dispose();
});
it('keeps prior overview art and labels an explicitly rejected update stale', async () => {
  const context = {
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: vi.fn(),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    context as unknown as CanvasRenderingContext2D
  );
  adapter.overview.mockResolvedValueOnce({
    width: 16,
    height: 8,
    revision: 1,
    rgba: new Uint8ClampedArray(512),
    heights: new Float32Array(128),
    coverage: { native: 0, overview: 128, missing: 0 },
    waterMode: 'none',
  });
  const overview = new SurveyOverview(vi.fn());
  await overview.load();
  expect(overview.getDiagnostics().stale).toBe(false);
  adapter.overview.mockRejectedValueOnce(new Error('Map input budget exceeded'));
  await overview.load({ paint: false });
  expect(overview.getDiagnostics()).toMatchObject({
    revision: 1,
    stale: true,
    error: 'Map input budget exceeded',
  });
  const draw = vi.fn();
  overview.draw({ drawImage: draw, globalAlpha: 1 } as unknown as CanvasRenderingContext2D, {
    center: { x: 9000, z: 4608 },
    span: 18432,
    latitudeScale: 1,
    width: 400,
    height: 200,
    water: false,
    level: 0,
    patches: false,
  });
  expect(draw).toHaveBeenCalled();
  overview.dispose();
});

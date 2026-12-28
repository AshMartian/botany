import { afterEach, expect, it, vi } from 'vitest';
import PlanetRenderer from '@/models/navigation/PlanetRenderer';
import { MapDwellRefinement } from '@/models/navigation/SurveyOverview';
afterEach(() => vi.useRealTimers());
const layer = 'true:none';
function patch(x: number, z: number, lod: number, pixels = 256) {
  return {
    x,
    z,
    lod,
    pixels,
    requestedPixels: 0,
    inFlight: false,
    stale: false,
    layerKey: layer,
    controller: new AbortController(),
    revision: 0,
    ready: pixels > 0,
    acceptedAt: 0,
    material: { alpha: 1 },
    texture: { getSize: () => ({ width: pixels || 128, height: pixels || 128 }) },
    mesh: { dispose: vi.fn(), setEnabled: vi.fn(), metadata: {} },
  };
}
function fixture() {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  const map = Object.create(PlanetRenderer.prototype) as any;
  let view = { point: { x: 4608, z: 4608 }, span: 128 };
  const request = vi.fn(() => new Promise(() => undefined));
  Object.assign(map, {
    disposed: false,
    visible: true,
    terrainTiles: new Map(),
    terrainDirty: true,
    lastTerrainStream: -Infinity,
    refinementView: '',
    terrainView: '',
    maxPixels: 256,
    refinementStage: 'fine',
    refinementPixels: 256,
    paintVisible: true,
    planningWater: false,
    tileAdapter: { peek: vi.fn(), request },
    engine: { getRenderWidth: () => 1280, getRenderHeight: () => 800 },
    getGroundView: () => view,
    terrainPatch: (x: number, z: number, lod: number) => patch(x, z, lod, 0),
  });
  map.refinement = new MapDwellRefinement((stage, pixels) => {
    map.refinementStage = stage;
    map.refinementPixels = pixels;
    map.terrainDirty = true;
    map.lastTerrainStream = -Infinity;
  });
  for (let z = 35; z <= 37; z++)
    for (let x = 35; x <= 37; x++) map.terrainTiles.set(`0:${x}:${z}`, patch(x, z, 0));
  return {
    map,
    request,
    move: (x: number, span = 128) => {
      view = { point: { x, z: 4608 }, span };
      map.lastTerrainStream = -Infinity;
    },
  };
}
it('keeps ready globe detail through a small same-cell pan without coarse rebakes', () => {
  const { map, request, move } = fixture();
  map.streamTerrain();
  move(4609);
  map.streamTerrain();
  expect(map.refinementPixels).toBe(256);
  expect(request).not.toHaveBeenCalled();
  expect(map.terrainTiles.size).toBeLessThanOrEqual(9);
  map.refinement.cancel();
});
it('keeps useful pending globe work instead of aborting it during a view change', () => {
  const { map, move } = fixture();
  const pending = map.terrainTiles.get('0:36:36');
  pending.ready = false;
  pending.pixels = 0;
  pending.requestedPixels = 256;
  pending.inFlight = true;
  map.streamTerrain();
  move(4609);
  map.streamTerrain();
  expect(pending.controller.signal.aborted).toBe(false);
  expect(map.terrainTiles.get('0:36:36')).toBe(pending);
  map.refinement.cancel();
});
it('retains visible finer globe patches while a new zoom level is pending under the same nine-texture bound', () => {
  const { map, move } = fixture();
  const fine = map.terrainTiles.get('0:36:36');
  move(4608, 257);
  map.streamTerrain();
  expect(map.terrainTiles.get('0:36:36')).toBe(fine);
  expect(fine.mesh.dispose).not.toHaveBeenCalled();
  expect(map.terrainTiles.size).toBeLessThanOrEqual(9);
  map.refinement.cancel();
});

it('disables retained fine overlays when real terrain changes after a zoom-out', () => {
  const { map, move } = fixture();
  const fine = map.terrainTiles.get('0:36:36');
  move(4608, 257);
  map.streamTerrain();
  expect(map.terrainTiles.get('0:36:36')).toBe(fine);
  map.invalidateTerrain({ x: 4608, z: 4608, width: 128, height: 128 });
  map.streamTerrain();
  expect(fine.mesh.setEnabled).toHaveBeenLastCalledWith(false);
  expect(fine.stale).toBe(true);
  map.refinement.cancel();
});

it.each(['rejected', 'missing'])(
  'does not repeatedly schedule a failed %s fine upgrade',
  async (outcome) => {
    const { map, request } = fixture();
    const tile = map.terrainTiles.get('0:36:36');
    tile.pixels = 128;
    map.terrainDirty = false;
    request.mockImplementation(() =>
      outcome === 'rejected'
        ? Promise.reject(new Error('Unavailable source'))
        : Promise.resolve({ coverage: { native: 0, overview: 0, missing: 128 * 128 } })
    );
    map.requestTerrain(tile);
    for (let i = 0; i < 6; i++) await Promise.resolve();
    expect(tile.inFlight).toBe(false);
    expect(map.terrainDirty).toBe(false);
    expect(request).toHaveBeenCalledOnce();
    map.refinement.cancel();
  }
);

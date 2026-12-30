import { afterEach, expect, it, vi } from 'vitest';
import PlanetRenderer from '@/models/navigation/PlanetRenderer';
import { LiveMapCapacityError } from '@/models/navigation/LiveMapTileAdapter';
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
  const request = vi.fn<(request: any) => Promise<any>>(() => new Promise(() => undefined));
  Object.assign(map, {
    disposed: false,
    visible: true,
    terrainTiles: new Map(),
    terrainDirty: true,
    terrainCapacityVersion: 0,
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

const settle = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};
it('keeps a ready globe image during queue pressure and reaches fine only after real capacity returns', async () => {
  const { map, request } = fixture();
  const tile = map.terrainTiles.get('0:36:36');
  tile.pixels = 128;
  tile.acceptedAt = performance.now() - 180;
  request.mockRejectedValueOnce(new LiveMapCapacityError());
  request.mockResolvedValue({ width: 256 });
  const accept = vi.spyOn(map, 'acceptTerrain').mockImplementation((entry: any, data: any) => {
    entry.pixels = data.width;
    entry.ready = true;
    return true;
  });
  map.streamTerrain();
  await settle();
  expect(tile.inFlight).toBe(false);
  expect(tile.retryOnCapacity).toBe(true);
  expect(tile.ready).toBe(true);
  expect(tile.stale).toBe(false);
  expect(tile.material.alpha).toBe(1);
  expect(tile.mesh.setEnabled).not.toHaveBeenCalledWith(false);
  expect(tile.mesh.dispose).not.toHaveBeenCalled();
  expect(tile.mesh.metadata).toEqual({});
  await vi.advanceTimersByTimeAsync(4000);
  map.streamTerrain();
  expect(request).toHaveBeenCalledOnce();
  map.terrainCapacityAvailable();
  map.streamTerrain();
  await settle();
  expect(request).toHaveBeenCalledTimes(2);
  expect(accept).toHaveBeenCalledOnce();
  expect(tile.pixels).toBe(256);
  expect(tile.retryOnCapacity).toBe(false);
  expect(tile.failedRequest).toBeUndefined();
  expect(map.terrainTiles.size).toBeLessThanOrEqual(9);
  map.terrainCapacityAvailable();
  map.streamTerrain();
  expect(request).toHaveBeenCalledTimes(2);
  map.refinement.cancel();
});
it('does not lose a freed-slot wakeup between queue rejection and globe finalization', async () => {
  const { map, request } = fixture();
  const tile = map.terrainTiles.get('0:36:36');
  tile.pixels = 128;
  request.mockRejectedValueOnce(new LiveMapCapacityError());
  map.streamTerrain();
  // The queue can dequeue its next job before this rejected promise finalizes.
  map.terrainCapacityAvailable();
  await settle();
  expect(tile.inFlight).toBe(false);
  expect(tile.retryOnCapacity).toBe(false);
  expect(tile.failedRequest).toBeUndefined();
  expect(map.terrainDirty).toBe(true);
  map.refinement.cancel();
});
it('does not retry a permanent globe failure when another tile gains queue capacity', async () => {
  const { map, request } = fixture();
  const fatal = map.terrainTiles.get('0:36:36');
  const delayed = map.terrainTiles.get('0:37:36');
  fatal.pixels = delayed.pixels = 128;
  request.mockImplementation((r: any) =>
    r.x === 36
      ? Promise.reject(new Error('Unavailable source'))
      : Promise.reject(new LiveMapCapacityError())
  );
  map.streamTerrain();
  await settle();
  expect(request).toHaveBeenCalledTimes(2);
  expect(fatal.failedRequest).toBe('256:true:none');
  map.terrainCapacityAvailable();
  map.streamTerrain();
  await settle();
  expect(request.mock.calls.filter(([r]: any[]) => r.x === 36)).toHaveLength(1);
  expect(request.mock.calls.filter(([r]: any[]) => r.x === 37)).toHaveLength(2);
  expect(fatal.mesh.metadata.error).toBe('Unavailable source');
  map.refinement.cancel();
});

it('releases the globe capacity listener and ignores later capacity after disposal', () => {
  const { map } = fixture();
  const unsubscribe = vi.fn();
  Object.assign(map, {
    unsubscribeTerrain: vi.fn(),
    unsubscribeCapacity: unsubscribe,
    markerBatches: new Map(),
    markerSignatures: new Map(),
    markerDiameters: new Map(),
  });
  map.engine.stopRenderLoop = vi.fn();
  map.engine.dispose = vi.fn();
  map.terrainTiles.get('0:36:36').retryOnCapacity = true;
  map.dispose();
  map.dispose();
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(map.terrainTiles.size).toBe(0);
  const version = map.terrainCapacityVersion;
  map.terrainCapacityAvailable();
  expect(map.terrainCapacityVersion).toBe(version);
});

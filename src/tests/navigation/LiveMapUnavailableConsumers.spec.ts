import { afterEach, expect, it, vi } from 'vitest';
import MiniMap from '@/models/terrain/MiniMap';
import PlanetRenderer from '@/models/navigation/PlanetRenderer';
import type { LiveMapTile } from '@/models/navigation/LiveMapTypes';

const maskedTile = (): LiveMapTile => ({
  key: 'cut', chart: 'raster', x: 0, z: 0, lod: 0, width: 2, height: 2,
  bounds: { x: 0, z: 0, width: 128, height: 128 }, revision: 2,
  rgba: new Uint8ClampedArray(16).fill(255), heights: new Float32Array(4).fill(NaN),
  unavailable: new Uint8Array(4).fill(1),
  coverage: { native: 0, overview: 0, missing: 4 }, waterMode: 'none',
});
const context = () => ({
  createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  putImageData: vi.fn(), drawImage: vi.fn(),
});
afterEach(() => vi.restoreAllMocks());

it('replaces a minimap roof immediately with a fully unavailable tile and releases both old images', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context() as any);
  const map = Object.create(MiniMap.prototype) as any;
  const previous = { dispose: vi.fn() }, image = { dispose: vi.fn(), alpha: 0.5 };
  const tile = { frame: { addControl: vi.fn() }, previous, image, fine: false };
  Object.assign(map, {
    disposed: false, proceduralTiles: new Map([['0:0', tile]]),
    mapGrid: { children: [tile.frame] }, mapContainer: { metadata: {} },
    canvasImage: () => ({ alpha: 1, dispose: vi.fn() }),
  });
  map.acceptTile(tile, maskedTile(), 0, 0, true);
  expect(previous.dispose).toHaveBeenCalledOnce();
  expect(image.dispose).toHaveBeenCalledOnce();
  expect(tile.previous).toBeUndefined();
  expect(tile.image.alpha).toBe(1);
  expect(map.mapContainer.metadata).toMatchObject({
    surfaceUnavailable: true, terrainCoverage: { native: 0, overview: 0, missing: 4 },
  });
});

it('accepts an unavailable globe patch without fading the previous roof through it', () => {
  const map = Object.create(PlanetRenderer.prototype) as any;
  const patch = {
    controller: new AbortController(), material: { alpha: 0 },
    texture: { getSize: () => ({ width: 2 }), getContext: context, update: vi.fn() },
    mesh: { setEnabled: vi.fn(), metadata: {} }, ready: false,
  };
  Object.assign(map, { disposed: false, visible: true,
    terrainTiles: new Map([['cut', patch]]), lastTerrainStream: Infinity });
  map.acceptTerrain(patch, maskedTile());
  map.streamTerrain();
  expect(patch.ready).toBe(true);
  expect(patch.material.alpha).toBe(1);
  expect(patch.mesh.metadata).toMatchObject({ surfaceUnavailable: true });
  expect(patch.texture.update).toHaveBeenCalledOnce();
});

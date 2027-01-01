import { afterEach, expect, it, vi } from 'vitest';
import { Color4, FreeCamera, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import type { LiveMapTile } from '@/models/navigation/LiveMapTypes';
const source = vi.hoisted(() => ({ overview: vi.fn() }));
vi.mock('@/models/navigation/LiveMapTileAdapter', () => ({
  getLiveMapTileAdapter: () => ({
    overview: source.overview,
    request: vi.fn(),
    subscribe: () => () => {},
    onCapacityAvailable: () => () => {},
  }),
}));
import { createPioneerPlanetScene } from '@/services/PioneerPlanetScene';

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});
const tile = (): LiveMapTile => ({
  key: 'overview',
  chart: 'raster',
  x: 0,
  z: 0,
  lod: 8,
  width: 4,
  height: 2,
  bounds: { x: 0, z: 0, width: 18432, height: 9216 },
  revision: 1,
  rgba: new Uint8ClampedArray(32),
  heights: new Float32Array(8).fill(75),
  coverage: { native: 0, overview: 8, missing: 0 },
  waterMode: 'none',
});

it('prepares preflight heights once without enabling globe/sky or changing camera and fog', async () => {
  source.overview.mockResolvedValue(tile());
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.fogEnabled = true;
  scene.clearColor = new Color4(0.8, 0.5, 0.3, 1);
  const camera = new FreeCamera('preflight', new Vector3(2, 3, 4), scene),
    maxZ = camera.maxZ;
  scene.activeCamera = camera;
  const planet = createPioneerPlanetScene(scene);
  try {
    expect(await Promise.all([planet.prepareOverview(), planet.prepareOverview()])).toEqual([
      true,
      true,
    ]);
    expect(source.overview).toHaveBeenCalledTimes(1);
    expect(planet.coarseHeightAt({ x: 4000, z: 4500 })).toBe(75);
    expect(scene.getMeshByName('Pioneer curved Mars')!.isEnabled()).toBe(false);
    expect(scene.getMeshByName('Pioneer orbital stars')!.isEnabled()).toBe(false);
    expect(scene.fogEnabled).toBe(true);
    expect(scene.clearColor.asArray()).toEqual([0.8, 0.5, 0.3, 1]);
    expect(camera.position.asArray()).toEqual([2, 3, 4]);
    expect(camera.maxZ).toBe(maxZ);
  } finally {
    planet.dispose();
    scene.dispose();
    engine.dispose();
  }
});

it('resolves false on disposal even when the shared source ignores abort, without installing late data', async () => {
  let finish!: (value: LiveMapTile) => void;
  source.overview.mockImplementation(
    () =>
      new Promise<LiveMapTile>((resolve) => {
        finish = resolve;
      })
  );
  const engine = new NullEngine(),
    scene = new Scene(engine),
    planet = createPioneerPlanetScene(scene);
  const ready = planet.prepareOverview();
  planet.dispose();
  expect(await ready).toBe(false);
  finish(tile());
  await Promise.resolve();
  expect(planet.coarseHeightAt({ x: 4000, z: 4500 })).toBeNull();
  expect(await planet.prepareOverview()).toBe(false);
  scene.dispose();
  engine.dispose();
});

it('bounds a stalled preflight request and permits a later retry', async () => {
  vi.useFakeTimers();
  source.overview.mockImplementation(() => new Promise<LiveMapTile>(() => {}));
  const engine = new NullEngine(),
    scene = new Scene(engine),
    planet = createPioneerPlanetScene(scene);
  try {
    const ready = planet.prepareOverview();
    await vi.advanceTimersByTimeAsync(10000);
    expect(await ready).toBe(false);
    source.overview.mockResolvedValue(tile());
    expect(await planet.prepareOverview()).toBe(true);
    expect(planet.coarseHeightAt({ x: 4000, z: 4500 })).toBe(75);
  } finally {
    planet.dispose();
    scene.dispose();
    engine.dispose();
  }
});

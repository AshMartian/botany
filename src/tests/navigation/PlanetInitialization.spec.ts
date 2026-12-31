import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  ArcRotateCamera,
  MeshBuilder,
  NullEngine,
  PointerInfo,
  PointerEventTypes,
  PickingInfo,
  Vector3,
  type Engine,
  type Mesh,
} from '@babylonjs/core';
import { createPinia, setActivePinia } from 'pinia';
import PlanetRenderer from '@/models/navigation/PlanetRenderer';
import { createAtlasEngine } from '@/models/navigation/AtlasEngine';

vi.mock('@/models/navigation/AtlasEngine', () => ({ createAtlasEngine: vi.fn() }));
vi.mock('@/models/performance/ApplyQuality', () => ({ bindQuality: vi.fn() }));
vi.mock('@/services/PerformanceService', () => ({ default: { attach: vi.fn() } }));
vi.mock('@/models/navigation/LiveMapTileAdapter', () => ({
  getLiveMapTileAdapter: () => ({
    subscribe: vi.fn(() => vi.fn()),
    diagnostics: () => ({}),
  }),
}));
let frames: Map<number, FrameRequestCallback>;
let engine: NullEngine;
beforeEach(() => {
  vi.useFakeTimers();
  setActivePinia(createPinia());
  engine = new NullEngine();
  vi.mocked(createAtlasEngine).mockReturnValue(engine as unknown as Engine);
  vi.spyOn(ArcRotateCamera.prototype, 'attachControl').mockImplementation(() => undefined);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {
        return undefined;
      }
      disconnect() {
        return undefined;
      }
    }
  );
  frames = new Map();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = frames.size + 1;
    frames.set(id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
});
afterEach(() => {
  engine.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
function frame() {
  const pending = [...frames.values()];
  frames.clear();
  pending.forEach((callback) => callback(16));
}
function create() {
  return new PlanetRenderer(document.createElement('canvas'), vi.fn(), vi.fn());
}
it('a consumed pinch cannot select or open terrain through a later canvas blur, while a fresh click still works', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    {} as CanvasRenderingContext2D
  );
  vi.spyOn(engine, 'runRenderLoop').mockImplementation(() => undefined);
  const select = vi.fn(),
    detail = vi.fn();
  const map = new PlanetRenderer(document.createElement('canvas'), select, detail);
  frame();
  await vi.advanceTimersByTimeAsync(0);
  expect(await map.ready).toBe(true);
  const scene = engine.scenes[0],
    pick = new PickingInfo();
  pick.pickedMesh = scene.getMeshByName('atlasMars');
  pick.pickedPoint = new Vector3(2.52, 0, 0);
  const send = (type: number) =>
    scene.onPointerObservable.notifyObservers(
      new PointerInfo(type, new MouseEvent('pointerup', { button: 0 }) as PointerEvent, pick)
    );
  send(PointerEventTypes.POINTERDOWN);
  map.cancelOrbitGesture();
  // Babylon may synthesize these from its still-active first finger when a
  // DOM button takes focus. The viewport already consumed the full pinch.
  send(PointerEventTypes.POINTERTAP);
  send(PointerEventTypes.POINTERDOUBLETAP);
  expect(select).not.toHaveBeenCalled();
  expect(detail).not.toHaveBeenCalled();
  send(PointerEventTypes.POINTERDOWN);
  send(PointerEventTypes.POINTERTAP);
  expect(select).toHaveBeenCalledOnce();
  send(PointerEventTypes.POINTERDOUBLETAP);
  expect(detail).toHaveBeenCalledOnce();
  map.dispose();
});
it('defers heavy initialization beyond both the constructor and the animation-frame callback', async () => {
  const finish = vi
    .spyOn(PlanetRenderer.prototype as any, 'finishInitialization')
    .mockImplementation(() => undefined);
  const map = create();
  expect(engine.scenes).toHaveLength(1);
  expect(finish).not.toHaveBeenCalled();
  expect(() => {
    map.setSites([], { x: 0, z: 0 }, []);
    map.setEntrances([]);
    map.setDestination({ x: 0, z: 0 });
    map.setWaterLevel(0, false);
    map.setForest({ forest: { chunks: {} } } as any);
  }).not.toThrow();
  expect(engine.scenes[0].getMeshByName('atlasVegetation')).toBeNull();
  expect(map.projectedPick(0.5, 0.5)).toBeNull();
  frame();
  await Promise.resolve();
  expect(finish).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(0);
  expect(await map.ready).toBe(true);
  expect(finish).toHaveBeenCalledOnce();
  map.setForest({ forest: { chunks: {} } } as any);
  expect(engine.scenes[0].getMeshByName('atlasVegetation')).not.toBeNull();
  map.dispose();
});
it.each(['before-frame', 'after-frame'] as const)(
  'closing %s cancels work, settles ready and disposes the partial scene exactly once',
  async (timing) => {
    const finish = vi.spyOn(PlanetRenderer.prototype as any, 'finishInitialization');
    const map = create();
    const scene = engine.scenes[0];
    const disposeEngine = vi.spyOn(engine, 'dispose');
    const disposeScene = vi.spyOn(scene, 'dispose');
    if (timing === 'after-frame') frame();
    map.dispose();
    map.dispose();
    expect(await map.ready).toBe(false);
    expect(finish).not.toHaveBeenCalled();
    expect(disposeScene).toHaveBeenCalledOnce();
    expect(disposeEngine).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
    // Babylon can queue its own disposal tasks; none may resurrect heavy startup.
    await vi.runAllTimersAsync();
    expect(finish).not.toHaveBeenCalled();
    expect(frames.size).toBe(0);
  }
);
it('rejects startup failure after a real 96-segment sphere allocation and cleans all partial GPU resources', async () => {
  const build = MeshBuilder.CreateSphere;
  let sphere: Mesh | undefined;
  vi.spyOn(MeshBuilder, 'CreateSphere').mockImplementation((name, options, scene) => {
    expect(options?.segments).toBe(96);
    sphere = build(name, options, scene);
    throw new Error('fixture texture-stage failure');
  });
  const map = create();
  const scene = engine.scenes[0];
  const disposeEngine = vi.spyOn(engine, 'dispose');
  frame();
  await vi.advanceTimersByTimeAsync(0);
  await expect(map.ready).rejects.toThrow('fixture texture-stage failure');
  expect(sphere?.isDisposed()).toBe(true);
  expect(scene.isDisposed).toBe(true);
  expect(disposeEngine).toHaveBeenCalledOnce();
  map.dispose();
  expect(disposeEngine).toHaveBeenCalledOnce();
});
it('cleans synchronous resources if scheduling the yield itself fails', () => {
  vi.stubGlobal('requestAnimationFrame', () => {
    throw new Error('frame scheduling failed');
  });
  expect(create).toThrow('frame scheduling failed');
  expect(engine.isDisposed).toBe(true);
});
it('finishes hidden initialization without starting the globe loop, then resumes only when shown', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    {} as CanvasRenderingContext2D
  );
  const run = vi.spyOn(engine, 'runRenderLoop').mockImplementation(() => undefined);
  const map = create();
  map.setVisible(false);
  frame();
  await vi.advanceTimersByTimeAsync(0);
  expect(await map.ready).toBe(true);
  expect(engine.scenes[0].getMeshByName('atlasMars')?.getTotalVertices()).toBeGreaterThan(9000);
  expect(run).not.toHaveBeenCalled();
  map.setVisible(true);
  expect(run).toHaveBeenCalledOnce();
  map.dispose();
  expect(frames.size).toBe(0);
});

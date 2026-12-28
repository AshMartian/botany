import { beforeEach, afterEach, expect, it, vi } from 'vitest';
const calls = vi.hoisted(() => ({
  createEngine: vi.fn(),
  disposeEngine: vi.fn(),
  createScene: vi.fn(),
  disposeScene: vi.fn(),
  model: vi.fn(),
  disconnect: vi.fn(),
}));
vi.mock('@/models/building/BuildingModel', () => ({ createBuildingModel: calls.model }));
vi.mock('@/models/scene/SurfaceMaterials', () => ({
  detailModel: vi.fn(),
  setSurfaceQuality: vi.fn(),
}));
vi.mock('@babylonjs/core', () => ({
  Engine: class {
    constructor() {
      calls.createEngine();
    }
    setSize() {
      return undefined;
    }
    dispose() {
      calls.disposeEngine();
    }
  },
  Scene: class {
    isDisposed = false;
    constructor() {
      calls.createScene();
    }
    detachControl() {
      return undefined;
    }
    dispose() {
      this.isDisposed = true;
      calls.disposeScene();
    }
  },
  Camera: { ORTHOGRAPHIC_CAMERA: 1 },
  FreeCamera: class {},
  HemisphericLight: class {},
  DirectionalLight: class {},
  Vector3: class {
    static Up() {
      return {};
    }
  },
  Color3: class {},
  Color4: class {},
  TransformNode: class {},
  VertexBuffer: { PositionKind: 'position' },
  LoadAssetContainerAsync: vi.fn(),
}));
let frames: Map<number, FrameRequestCallback>;
let observed: Set<Element>;
let mediaListeners: Set<EventListenerOrEventListenerObject>;
let nextFrame: number;
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.useFakeTimers();
  frames = new Map();
  observed = new Set();
  mediaListeners = new Set();
  nextFrame = 0;
  calls.model.mockImplementation(() => new Promise<never>(() => undefined));
  vi.stubGlobal('WebGLRenderingContext', class {});
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((callback: FrameRequestCallback) => {
      frames.set(++nextFrame, callback);
      return nextFrame;
    })
  );
  vi.stubGlobal(
    'cancelAnimationFrame',
    vi.fn((id: number) => frames.delete(id))
  );
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: (_type: string, listener: EventListenerOrEventListenerObject) =>
      mediaListeners.add(listener),
    removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject) =>
      mediaListeners.delete(listener),
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(card: Element) {
        observed.add(card);
      }
      unobserve(card: Element) {
        observed.delete(card);
      }
      disconnect() {
        observed.clear();
        calls.disconnect();
      }
    }
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function frame(time = 16) {
  const pending = [...frames.values()];
  frames.clear();
  pending.forEach((callback) => callback(time));
}
async function exhibit() {
  const { showBlueprint } = await import('@/services/BlueprintTurntable');
  const bp = {
    id: 'lifecycle-test',
    name: 'Lifecycle test',
    description: '',
    resourceCost: {},
    prefabPath: '',
    category: 'colony' as const,
    tier: 1,
    tags: [],
    proceduralPreset: 'storage_depot' as const,
  };
  const card = document.createElement('canvas');
  const remove = showBlueprint(card, bp);
  if (!remove) throw Error('Gallery did not start');
  return { card, remove, showBlueprint, bp };
}
it('reuses the same engine after an idle interval while releasing every card, scene and RAF', async () => {
  const first = await exhibit();
  frame();
  expect(calls.createEngine).toHaveBeenCalledTimes(1);
  expect(calls.model).toHaveBeenCalledTimes(1);
  expect(calls.createScene).toHaveBeenCalledTimes(1);
  first.remove();
  expect(observed.size).toBe(0);
  expect(calls.disposeScene).toHaveBeenCalledTimes(1);
  expect(frames.size).toBe(0);
  await vi.advanceTimersByTimeAsync(5000);
  expect(calls.disposeEngine).not.toHaveBeenCalled();
  expect(calls.model).toHaveBeenCalledTimes(1);
  const card = document.createElement('canvas');
  const remove = first.showBlueprint(card, first.bp);
  expect(observed).toEqual(new Set([card]));
  frame();
  expect(calls.createEngine).toHaveBeenCalledTimes(1);
  expect(calls.createScene).toHaveBeenCalledTimes(2);
  expect(calls.model).toHaveBeenCalledTimes(2);
  remove?.();
  expect(frames.size).toBe(0);
  expect(observed.size).toBe(0);
  expect(calls.disposeScene).toHaveBeenCalledTimes(2);
  expect(calls.disconnect).toHaveBeenCalledTimes(2);
  expect(mediaListeners.size).toBe(1);
});
it('does not retain unrendered cards or schedule idle models after media changes', async () => {
  const first = await exhibit();
  first.remove();
  first.remove();
  expect(observed.size).toBe(0);
  expect(frames.size).toBe(0);
  expect(calls.createScene).not.toHaveBeenCalled();
  for (const listener of mediaListeners) {
    if (typeof listener === 'function') listener(new Event('change'));
    else listener.handleEvent(new Event('change'));
  }
  await vi.advanceTimersByTimeAsync(60_000);
  frame();
  expect(frames.size).toBe(0);
  expect(calls.model).not.toHaveBeenCalled();
  expect(calls.disposeEngine).not.toHaveBeenCalled();
  expect(mediaListeners.size).toBe(1);
});
it('releases only the removed card while remaining exhibits continue, then idles at zero', async () => {
  const first = await exhibit();
  const second = document.createElement('canvas');
  const removeSecond = first.showBlueprint(second, first.bp);
  frame();
  frame();
  expect(calls.createScene).toHaveBeenCalledTimes(2);
  first.remove();
  expect(observed).toEqual(new Set([second]));
  expect(calls.disposeScene).toHaveBeenCalledTimes(1);
  expect(frames.size).toBe(1);
  removeSecond?.();
  expect(observed.size).toBe(0);
  expect(calls.disposeScene).toHaveBeenCalledTimes(2);
  expect(frames.size).toBe(0);
  expect(calls.disposeEngine).not.toHaveBeenCalled();
});

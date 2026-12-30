import { afterEach, expect, it, vi } from 'vitest';
const calls = vi.hoisted(() => ({ resets: 0, aa: false, options: {} as Record<string, unknown> }));
vi.mock('@babylonjs/core', () => ({
  Engine: class {
    adaptToDeviceRatio = true;
    constructor(
      canvas: HTMLCanvasElement & { contextLive: boolean },
      aa: boolean,
      options: { limitDeviceRatio: number },
      adapt: boolean
    ) {
      calls.aa = aa;
      calls.options = options;
      canvas.contextLive = true;
      const scale = adapt
        ? 1 / Math.min(options.limitDeviceRatio, window.devicePixelRatio || 1)
        : 1;
      const rect = canvas.getBoundingClientRect();
      const w = ((canvas.clientWidth || rect.width || canvas.width * scale || 100) / scale) | 0;
      const h = ((canvas.clientHeight || rect.height || canvas.height * scale || 100) / scale) | 0;
      if (w !== canvas.width || h !== canvas.height) {
        canvas.width = w;
        canvas.height = h;
      }
    }
  },
}));
import { createAtlasEngine } from '@/models/navigation/AtlasEngine';
afterEach(() => vi.unstubAllGlobals());
function canvas(width: number, height: number, rectWidth = width, rectHeight = height) {
  let w = 300,
    h = 150;
  const value = {
    clientWidth: width,
    clientHeight: height,
    contextLive: false,
    getBoundingClientRect: () => ({ width: rectWidth, height: rectHeight }),
  };
  Object.defineProperties(value, {
    width: {
      get: () => w,
      set: (n: number) => {
        if (value.contextLive) calls.resets++;
        w = n;
      },
    },
    height: {
      get: () => h,
      set: (n: number) => {
        if (value.contextLive) calls.resets++;
        h = n;
      },
    },
  });
  return value as unknown as HTMLCanvasElement;
}
it.each([1, 2, 3, 0.5])(
  'allocates the selected fresh map buffer before GPU ownership at DPR %s',
  (ratio) => {
    vi.stubGlobal('devicePixelRatio', ratio);
    calls.resets = 0;
    const view = canvas(1024, 768),
      engine = createAtlasEngine(view, 1.5);
    expect(calls.resets).toBe(0);
    expect(view.width).toBe(Math.trunc(1024 * Math.min(1 / 1.5, ratio)));
    expect(view.height).toBe(Math.trunc(768 * Math.min(1 / 1.5, ratio)));
    expect(calls.aa).toBe(true);
    expect(calls.options).toMatchObject({ stencil: true, loseContextOnDispose: true });
    expect(engine.adaptToDeviceRatio).toBe(false);
  }
);
it('uses layout bounds and hidden-canvas fallbacks consistently without post-context resets', () => {
  vi.stubGlobal('devicePixelRatio', 2);
  for (const view of [canvas(0, 0, 800, 600), canvas(0, 0, 0, 0)]) {
    calls.resets = 0;
    createAtlasEngine(view, 1.5);
    expect(calls.resets).toBe(0);
  }
});

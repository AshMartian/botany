import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { readFileSync } from 'node:fs';
import AtlasLandmarks from '@/views/gui/AtlasLandmarks.vue';
import type { MarsAnnotationFrame } from '@/models/navigation/MarsLandmarkProjection';
const profile = vi.hoisted(() => ({ quality: 'balanced' }));
vi.mock('@/stores/performanceStore', () => ({ usePerformanceStore: () => profile }));
vi.mock('@/models/navigation/MarsLandmarks', () => ({
  // Three default labels; extended catalog exercises the actual 24/12 budgets.
  marsLandmarks: Array.from({ length: 32 }, (_, i) => ({ id: i + 1, name: `F${i + 1}`, latitude: 0, longitude: 0, diameterKm: 100, kindCode: 'AA', kind: 'Crater', source: '' })),
}));
vi.mock('@/models/navigation/MarsLandmarkProjection', () => ({
  prepareMarsLandmark: (feature: any) => ({ feature }),
  projectMarsLandmark: ({ feature }: any, f: any, width: number) => {
    if (f.span === 10 && feature.id > 3) return null;
    return { id: feature.id, name: feature.name, x: 60 + ((feature.id - 1) % 6) * (width - 120) / 5, y: 70 + Math.floor((feature.id - 1) / 6) * 65, diameterPixels: 180, horizonAlpha: 1, priority: f.span === 200 && feature.id >= 25 ? 100 : 0 };
  },
}));
let width = 1200, height = 800, now = 0, hidden = false, nextRaf = 1;
const frames = new Map<number, FrameRequestCallback>();
const observers: { observe: ReturnType<typeof vi.fn>; unobserve: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn>; callback: ResizeObserverCallback }[] = [];
const views: { unmount: () => void }[] = [];
let style: HTMLStyleElement;
function frame(step = 16) { now += step; const batch = [...frames.values()]; frames.clear(); batch.forEach(callback => callback(now)); }
function settle() { for (let i = 0; i < 24; i++) frame(); }
function setup(span = 10) {
  const state: { current: MarsAnnotationFrame | null } = { current: { kind: 'surface', center: { x: 0, z: 0 }, span, latitudeScale: 1, opacity: 1 } };
  const readFrame = vi.fn(() => state.current);
  const host = document.createElement('div'); document.body.appendChild(host);
  const view = mount(AtlasLandmarks, { props: { readFrame }, attachTo: host }); views.push(view);
  const canvas = view.element as HTMLCanvasElement & { marsLandmarkDiagnostics?: () => any };
  const diagnostics = () => { if (!canvas.marsLandmarkDiagnostics) throw Error('Missing label diagnostics'); return canvas.marsLandmarkDiagnostics(); };
  const parent = canvas.parentElement; if (!parent) throw Error('Missing mounted canvas parent');
  return { view, canvas, host: parent, state, readFrame, diagnostics };
}
beforeEach(() => {
  width = 1200; height = 800; now = 0; hidden = false; nextRaf = 1; frames.clear(); observers.length = 0; profile.quality = 'balanced';
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.spyOn(window.performance, 'now').mockImplementation(() => now);
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => height);
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => { const id = nextRaf++; frames.set(id, callback); return id; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => frames.delete(id)));
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
  vi.stubGlobal('ResizeObserver', class {
    observe = vi.fn(); unobserve = vi.fn(); disconnect = vi.fn();
    constructor(public callback: ResizeObserverCallback) { observers.push(this); }
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({ globalAlpha: 1, font: '', setTransform: vi.fn(), clearRect: vi.fn(), strokeText: vi.fn(), fillText: vi.fn(), measureText: vi.fn((name: string) => ({ width: name.length * 7 })) }) as any);
  // jsdom omits SFC styles. Install the actual stylesheet for hit-policy checks.
  style = document.createElement('style');
  const source = readFileSync('src/views/gui/AtlasLandmarks.vue', 'utf8');
  style.textContent = source.split('<style scoped>')[1]?.split('</style>')[0] ?? ''; document.head.appendChild(style);
});
afterEach(() => {
  views.splice(0).forEach(view => view.unmount()); style.remove(); document.body.innerHTML = '';
  vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});
it('does not spin during construction and fades labels through intermediate opacity', () => {
  const { diagnostics } = setup(); expect(frames.size).toBe(1);
  frame(); expect(diagnostics().layouts).toBe(1); expect(diagnostics().labels).toHaveLength(3);
  expect(diagnostics().labels.every((x: any) => x.alpha > 0 && x.alpha < x.target)).toBe(true);
  settle(); expect(diagnostics().labels.every((x: any) => x.alpha === x.target)).toBe(true);
});
it('stops painting and laying out a static view while allowing cheap idle reads', async () => {
  const { diagnostics, readFrame } = setup(); settle(); const before = diagnostics(), reads = readFrame.mock.calls.length;
  for (let i = 0; i < 5; i++) { await vi.advanceTimersByTimeAsync(160); frame(); }
  expect(readFrame.mock.calls.length).toBeGreaterThan(reads);
  expect(diagnostics().layouts).toBe(before.layouts); expect(diagnostics().paints).toBe(before.paints);
  expect(frames.size).toBe(0); expect(vi.getTimerCount()).toBe(1);
});
it('caps incoming plus retiring labels across a desktop-to-touch resize', () => {
  const { diagnostics, state, host } = setup(100); settle(); expect(diagnostics().labels).toHaveLength(24);
  state.current = { kind: 'surface', center: { x: 1, z: 0 }, span: 200, latitudeScale: 1, opacity: 1 };
  host.dispatchEvent(new Event('wheel', { bubbles: true })); frame();
  expect(diagnostics().labels.length).toBeLessThanOrEqual(24);
  expect(diagnostics().labels.some((x: any) => x.target === 0)).toBe(true);
  width = 500; height = 480; observers[0].callback([], {} as ResizeObserver);
  for (let i = 0; i < 24; i++) { frame(); expect(diagnostics().cap).toBe(12); expect(diagnostics().labels.length).toBeLessThanOrEqual(12); }
  expect(diagnostics().labels.some((x: any) => x.id >= 25)).toBe(true);
});
it('is pointer transparent, unfocusable and preserves parent gesture propagation', () => {
  const { canvas, host } = setup(); expect(getComputedStyle(canvas).pointerEvents).toBe('none');
  expect(canvas.hasAttribute('tabindex')).toBe(false); expect(canvas.tabIndex).toBe(-1); expect(host.querySelectorAll('button')).toHaveLength(0);
  const heard = vi.fn(); host.addEventListener('wheel', heard);
  const event = new Event('wheel', { bubbles: true, cancelable: true }); canvas.dispatchEvent(event);
  expect(heard).toHaveBeenCalledOnce(); expect(event.defaultPrevented).toBe(false);
});
it.each([[10000, 6000], [2000000, 20], [390, 844]])('bounds canvas storage at resize %s×%s', (w, h) => {
  const { canvas, diagnostics } = setup(); width = w; height = h; observers[0].callback([], {} as ResizeObserver); frame();
  expect(diagnostics().canvasBytes).toBe(canvas.width * canvas.height * 4); expect(diagnostics().canvasBytes).toBeLessThanOrEqual(8_000_000);
  expect(canvas.width).toBeLessThanOrEqual(4096); expect(canvas.height).toBeLessThanOrEqual(4096);
});
it('suspends hidden documents and resumes without a timer backlog', async () => {
  const { diagnostics } = setup(); settle(); const before = diagnostics(); hidden = true; document.dispatchEvent(new Event('visibilitychange'));
  expect(frames.size).toBe(0); expect(vi.getTimerCount()).toBe(0); await vi.advanceTimersByTimeAsync(2000);
  expect(diagnostics().paints).toBe(before.paints); expect(diagnostics().layouts).toBe(before.layouts);
  hidden = false; document.dispatchEvent(new Event('visibilitychange')); expect(frames.size).toBe(1); frame(); expect(diagnostics().paints).toBe(before.paints);
});
it('removes observers, listeners, diagnostics and pending work on unmount', () => {
  const removeDocument = vi.spyOn(document, 'removeEventListener'); const { view, canvas, host } = setup(); const removeHost = vi.spyOn(host, 'removeEventListener');
  frame(); expect(frames.size).toBeGreaterThan(0); view.unmount(); views.splice(views.indexOf(view), 1); expect(frames.size).toBe(0); expect(vi.getTimerCount()).toBe(0);
  expect(canvas.marsLandmarkDiagnostics).toBeUndefined(); expect(observers[0].disconnect).toHaveBeenCalledOnce();
  for (const type of ['wheel', 'pointerdown', 'pointermove', 'pointerup']) expect(removeHost).toHaveBeenCalledWith(type, expect.any(Function), true);
  expect(removeDocument).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
});
it('handles unavailable Canvas2D without scheduling work or unhandled promises', async () => {
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null); const { canvas } = setup();
  expect(frames.size).toBe(0); expect(vi.getTimerCount()).toBe(0); expect(canvas.marsLandmarkDiagnostics).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1000); expect(frames.size).toBe(0);
});

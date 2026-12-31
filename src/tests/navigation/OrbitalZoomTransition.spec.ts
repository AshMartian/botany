import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render } from '@testing-library/vue';
import { Vector3 } from '@babylonjs/core';
import OrbitalMap from '@/views/gui/OrbitalMap.vue';
import { useTerrainStore } from '@/stores/terrainStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { useAppStore } from '@/stores/appStore';
import WorldManager from '@/models/terrain/WorldManager';
const renderer = vi.hoisted(() => ({
  detail: null as null | ((view?: { point: { x: number; z: number }; span: number }) => void),
  setVisible: vi.fn(),
  setGroundView: vi.fn(),
  projectedPick: vi.fn(),
  returnToGlobe: vi.fn(),
  dispose: vi.fn(),
  span: 700,
}));
vi.mock('@/models/navigation/PlanetRenderer', () => ({
  default: class {
    constructor(_canvas: unknown, _select: unknown, detail: typeof renderer.detail) {
      renderer.detail = detail;
    }
    setGroundView(point: { x: number; z: number }, span: number) {
      renderer.span = span;
      renderer.setGroundView(point, span);
    }
    setZoomSpan(span: number) {
      renderer.span = span;
    }
    getMaximumSpan() {
      return 100000;
    }
    getMinimumSpan() {
      return 0.01;
    }
    cancelOrbitGesture() {
      return undefined;
    }
    projectedPick(x: number, y: number) {
      return renderer.projectedPick(x, y);
    }
    freezeView() {
      return undefined;
    }
    focus() {
      return undefined;
    }
    setDestination() {
      return undefined;
    }
    setSites() {
      return undefined;
    }
    setWaterLevel() {
      return undefined;
    }
    getViewCenter() {
      return { x: 800, z: 900 };
    }
    getGroundView() {
      return { point: { x: 800, z: 900 }, span: renderer.span };
    }
    returnToGlobe(point: { x: number; z: number }, span: number) {
      renderer.span = span;
      renderer.returnToGlobe(point, span);
    }
    setVisible(value: boolean) {
      renderer.setVisible(value);
    }
    dispose() {
      renderer.dispose();
    }
  },
}));
let reduced = false;
let holdImages = false;
beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'Date',
      'performance',
    ],
  });
  localStorage.clear();
  setActivePinia(createPinia());
  WorldManager.setGlobalPlayerPosition(new Vector3(30, 0, 30));
  renderer.setVisible.mockClear();
  renderer.setGroundView.mockClear();
  renderer.projectedPick.mockReset();
  renderer.returnToGlobe.mockClear();
  renderer.dispose.mockClear();
  renderer.span = 700;
  reduced = false;
  holdImages = false;
  vi.spyOn(useTerrainStore(), 'loadAtlasPatches').mockResolvedValue();
  vi.spyOn(useTerrainStore(), 'loadPersistedChunk').mockResolvedValue(null);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    new Proxy({}, { get: () => () => undefined, set: () => true }) as CanvasRenderingContext2D
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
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
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), 16)
  );
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  vi.stubGlobal(
    'Image',
    class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 512;
      naturalHeight = 512;
      complete = true;
      set src(value: string) {
        if (value && !holdImages) queueMicrotask(() => this.onload?.());
      }
    }
  );
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('No network in component test')));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('zoom crossfade keeps both canvases alive and preserves the destination and waypoint', async () => {
  await useNavigationStore().setWaypoint({ x: 200, z: 300 });
  const view = render(OrbitalMap);
  expect(view.queryByRole('button', { name: '01 · Planet' })).toBeNull();
  expect(view.queryByRole('button', { name: '02 · Surface survey' })).toBeNull();
  expect(view.getByRole('dialog').getAttribute('data-view')).toBe('planet');
  expect(view.queryByLabelText(/Surface survey/)).toBeNull();
  renderer.detail?.({ point: { x: 800, z: 900 }, span: 700 });
  await vi.advanceTimersByTimeAsync(20);
  expect(view.getByRole('dialog').getAttribute('data-view')).toBe('surface');
  expect(view.getByLabelText(/Mars globe/).style.display).not.toBe('none');
  expect(view.getByLabelText(/Surface survey/)).toBeTruthy();
  expect(view.container.querySelector('.survey-toolbar span')?.textContent).toContain(
    '700 terrain units across'
  );
  expect(renderer.setVisible).not.toHaveBeenCalledWith(false);
  expect(useNavigationStore().waypoint).toEqual({ x: 200, z: 300 });
  expect(view.getByRole('button', { name: 'Waypoint saved ✓' })).toBeTruthy();
  // An outward gesture during the crossfade must not permanently latch survey exit.
  await fireEvent.click(view.getByLabelText('Zoom out on surface'));
  await vi.advanceTimersByTimeAsync(250);
  expect(renderer.setVisible).not.toHaveBeenCalledWith(false);
  await vi.advanceTimersByTimeAsync(200);
  expect(renderer.setVisible).not.toHaveBeenCalledWith(false);
  expect(view.getByLabelText(/Mars globe/).classList.contains('is-backdrop')).toBe(true);
  await vi.advanceTimersByTimeAsync(500);
  expect(renderer.returnToGlobe).toHaveBeenCalledWith({ x: 800, z: 900 }, 1120);
  expect(view.getByRole('dialog').getAttribute('data-view')).toBe('planet');
  expect(view.getByLabelText(/Surface survey/)).toBeTruthy();
  expect(useNavigationStore().waypoint).toEqual({ x: 200, z: 300 });
  view.unmount();
  await vi.advanceTimersByTimeAsync(1000);
  expect(renderer.dispose).toHaveBeenCalledOnce();
});

test('one captured pinch continues across the handoff and retains outward intent during the fade', async () => {
  renderer.span = 1400;
  const view = render(OrbitalMap);
  const viewport = view.container.querySelector('.atlas-viewport') as HTMLElement;
  const capture = vi.fn();
  Object.assign(viewport, { setPointerCapture: capture });
  const pointer = (type: string, id: number, x: number) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, {
      pointerType: 'touch',
      pointerId: id,
      clientX: x,
      clientY: 150,
      button: 0,
    });
    viewport.dispatchEvent(event);
  };
  pointer('pointerdown', 1, 150);
  pointer('pointerdown', 2, 250);
  pointer('pointermove', 2, 350);
  expect(renderer.span).toBe(700);
  expect(capture.mock.calls.map(([id]) => id)).toEqual([1, 2]);
  renderer.detail?.({ point: { x: 800, z: 900 }, span: 700 });
  await vi.advanceTimersByTimeAsync(20);
  expect(view.getByRole('dialog').getAttribute('data-view')).toBe('surface');
  pointer('pointermove', 2, 550);
  await vi.advanceTimersByTimeAsync(20);
  expect(Number(view.container.querySelector('.surface-survey')?.getAttribute('data-span'))).toBe(
    350
  );
  pointer('pointermove', 2, 200);
  await vi.advanceTimersByTimeAsync(600);
  expect(renderer.returnToGlobe).toHaveBeenCalledWith({ x: 800, z: 900 }, 2800);
  const restored = renderer.returnToGlobe.mock.invocationCallOrder.at(-1);
  expect(
    renderer.setGroundView.mock.invocationCallOrder.every(
      (order) => restored !== undefined && order < restored
    )
  ).toBe(true);
  expect(view.getByRole('dialog').getAttribute('data-view')).toBe('planet');
  pointer('pointerup', 1, 150);
  pointer('pointerup', 2, 200);
  view.unmount();
});
test('reduced motion completes detail without waiting for an animation timer', async () => {
  reduced = true;
  const view = render(OrbitalMap);
  renderer.detail?.({ point: { x: 800, z: 900 }, span: 700 });
  await vi.advanceTimersByTimeAsync(20);
  expect(renderer.setVisible).not.toHaveBeenCalledWith(false);
  view.unmount();
});

test('explicit wide survey entry stays open until the user requests outward zoom', async () => {
  const view = render(OrbitalMap);
  renderer.detail?.({ point: { x: 800, z: 900 }, span: 5000 });
  await vi.advanceTimersByTimeAsync(700);
  expect(view.getByRole('dialog').getAttribute('data-view')).toBe('surface');
  await fireEvent.click(view.getByLabelText('Zoom in on surface'));
  await vi.advanceTimersByTimeAsync(700);
  expect(view.getByRole('dialog').getAttribute('data-view')).toBe('surface');
  await fireEvent.click(view.getByLabelText('Zoom out on surface'));
  await vi.advanceTimersByTimeAsync(700);
  expect(view.getByRole('dialog').getAttribute('data-view')).toBe('planet');
  view.unmount();
});

test('a queued outgoing surface paint cannot freeze restored globe controls', async () => {
  const view = render(OrbitalMap);
  renderer.detail?.({ point: { x: 800, z: 900 }, span: 700 });
  await vi.advanceTimersByTimeAsync(700);
  await fireEvent.click(view.getByLabelText('Zoom out on surface'));
  const restored = renderer.returnToGlobe.mock.invocationCallOrder.at(-1);
  expect(restored).toBeDefined();
  await vi.advanceTimersByTimeAsync(20);
  expect(
    renderer.setGroundView.mock.invocationCallOrder.every(
      (order) => restored !== undefined && order < restored
    )
  ).toBe(true);
  expect(view.getByRole('dialog').getAttribute('data-view')).toBe('planet');
  view.unmount();
});

test('closing the atlas cancels a pending automatic transition', async () => {
  useAppStore().setMapOpen(true);
  const view = render(OrbitalMap);
  renderer.detail?.({ point: { x: 800, z: 900 }, span: 700 });
  await fireEvent.click(view.getByRole('button', { name: 'Close atlas' }));
  expect(useAppStore().mapOpen).toBe(false);
  view.unmount();
  const visibilityChanges = renderer.setVisible.mock.calls.length;
  await vi.advanceTimersByTimeAsync(2000);
  expect(renderer.setVisible.mock.calls).toHaveLength(visibilityChanges);
  expect(renderer.dispose).toHaveBeenCalledOnce();
});

test('an available globe stays as the live wide-view backdrop while imagery is unavailable', async () => {
  holdImages = true;
  vi.stubGlobal('fetch', () => new Promise(() => undefined));
  const view = render(OrbitalMap);
  renderer.detail?.({ point: { x: 800, z: 900 }, span: 700 });
  await vi.advanceTimersByTimeAsync(30);
  expect(view.getByRole('dialog').getAttribute('data-view')).toBe('surface');
  expect(view.getByLabelText(/Mars globe/).classList.contains('is-backdrop')).toBe(true);
  expect(renderer.setVisible).not.toHaveBeenCalledWith(false);
  await vi.advanceTimersByTimeAsync(200);
  expect(view.getByRole('dialog').getAttribute('data-view')).toBe('surface');
  await vi.advanceTimersByTimeAsync(600);
  await fireEvent.click(view.getByLabelText('Zoom out on surface'));
  await vi.advanceTimersByTimeAsync(600);
  expect(view.getByRole('dialog').getAttribute('data-view')).toBe('planet');
  renderer.detail?.({ point: { x: 800, z: 900 }, span: 700 });
  await vi.advanceTimersByTimeAsync(20);
  expect(view.getByRole('dialog').getAttribute('data-view')).toBe('surface');
  view.unmount();
});

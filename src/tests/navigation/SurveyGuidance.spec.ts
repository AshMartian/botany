import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/vue';
import { createPinia, setActivePinia } from 'pinia';
import SurfaceSurvey from '@/views/gui/SurfaceSurvey.vue';
import { useTerrainStore } from '@/stores/terrainStore';
import { latitudeScale } from '@/models/navigation/AtlasViewScale';

interface Shape {
  color: string;
  alpha: number;
  vertices: number[][];
  circle?: number[];
}
let shapes: Shape[];
let frames: Map<number, FrameRequestCallback>;
function flush() {
  const pending = [...frames.values()];
  frames.clear();
  pending.forEach((callback) => callback(16));
}
beforeEach(() => {
  setActivePinia(createPinia());
  shapes = [];
  frames = new Map();
  let serial = 0;
  vi.spyOn(useTerrainStore(), 'loadPersistedChunk').mockResolvedValue(null);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
  const state = { globalAlpha: 1, fillStyle: '', strokeStyle: '', lineWidth: 1 };
  const stack: (typeof state)[] = [];
  let vertices: number[][] = [];
  let circle: number[] | undefined;
  const methods = {
    save: () => stack.push({ ...state }),
    restore: () => Object.assign(state, stack.pop()),
    beginPath: () => {
      vertices = [];
      circle = undefined;
    },
    moveTo: (x: number, y: number) => vertices.push([x, y]),
    lineTo: (x: number, y: number) => vertices.push([x, y]),
    arc: (x: number, y: number, radius: number) => {
      circle = [x, y, radius];
    },
    fill: () =>
      shapes.push({
        color: state.fillStyle,
        alpha: state.globalAlpha,
        vertices: vertices.map((p) => [...p]),
        circle: circle && [...circle],
      }),
    measureText: () => ({ width: 10 }),
  };
  const ctx = new Proxy(state, {
    get: (target, key) =>
      Reflect.get(methods, key) ?? Reflect.get(target, key) ?? (() => undefined),
    set: (target, key, value) => Reflect.set(target, key, value),
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.stubGlobal(
    'fetch',
    vi.fn().mockRejectedValue(new Error('No network in guidance projection tests'))
  );
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++serial, callback);
    return serial;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function setup(focus = { x: 800, z: 4608 }, span = 128) {
  return render(SurfaceSurvey, {
    props: {
      focus,
      selected: { x: 1200, z: 5000 },
      sites: [],
      initialSpan: span,
      level: 0,
      water: false,
      patches: false,
      structures: false,
      globeAvailable: true,
      player: focus,
      waypoint: { x: focus.x + 12, z: focus.z + 4 },
    },
  });
}

test('shows the actual body and saved waypoint independently of selection and imagery opacity', () => {
  const view = setup({ x: 800, z: 4608 }, 1000);
  const body = shapes.find((shape) => shape.color === '#ffffff');
  const waypoint = shapes.find((shape) => shape.color === '#ffcf72');
  expect(body?.circle).toEqual([200, 150, 5]);
  expect(body?.alpha).toBe(1);
  expect(waypoint?.vertices[0][0]).toBeCloseTo(204.8);
  expect(waypoint?.vertices[0][1]).toBeCloseTo(144.6);
  expect(waypoint?.alpha).toBe(1);
  view.unmount();
});

test('wraps a surface marker across the longitude seam using the existing tile projection', async () => {
  const view = setup({ x: 18424, z: 4608 });
  shapes.length = 0;
  await view.rerender({ player: { x: 4, z: 4616 }, waypoint: { x: 18408, z: 4608 } });
  flush();
  const body = shapes.find((shape) => shape.color === '#ffffff');
  const waypoint = shapes.find((shape) => shape.color === '#ffcf72');
  expect(body?.circle?.[0]).toBeCloseTo(237.5);
  expect(body?.circle?.[1]).toBeCloseTo(175);
  expect(waypoint?.vertices[0]).toEqual([150, 143]);
  view.unmount();
});

test.each([40, 9176])('retains the surface latitude projection for marker centre z=%s', (z) => {
  const focus = { x: 800, z };
  const view = setup(focus);
  const waypoint = shapes.find((shape) => shape.color === '#ffcf72');
  expect(waypoint?.vertices[0][0]).toBeCloseTo(200 + (12 / 128) * 400 * latitudeScale(focus));
  expect(waypoint?.vertices[0][1]).toBeCloseTo(150 + (4 / 128) * 400 - 7);
  view.unmount();
});

test('removes only the saved marker when hidden and leaves pan/selection state alone', async () => {
  const view = setup();
  const before = view.container.querySelector('.surface-survey')!;
  const center = [
    before.getAttribute('data-center-x'),
    before.getAttribute('data-center-z'),
    before.getAttribute('data-span'),
  ];
  shapes.length = 0;
  await view.rerender({ waypoint: null });
  flush();
  expect(shapes.some((shape) => shape.color === '#ffcf72')).toBe(false);
  expect(shapes.some((shape) => shape.color === '#ffffff')).toBe(true);
  expect([
    before.getAttribute('data-center-x'),
    before.getAttribute('data-center-z'),
    before.getAttribute('data-span'),
  ]).toEqual(center);
  view.unmount();
});

test('keeps hazards and the selected ship target visible with the full key folded away', async () => {
  const view = setup();
  await view.rerender({
    water: true,
    structures: true,
    landingTarget: { x: 810, z: 4610 },
    landingTargetLabel: 'Active target',
  });
  const status = view.getByRole('status').textContent ?? '';
  expect(status).toContain('planning water only');
  expect(status).toContain('Landing · Active target');
  expect(status).not.toContain('Cyan');
  expect(status.trim().split(/\s+/).length).toBeLessThanOrEqual(20);
  const summary = view.getByText('Legend');
  const legend = summary.closest('details')!;
  expect(legend.open).toBe(false);
  await fireEvent.click(summary);
  expect(legend.open).toBe(true);
  expect(legend.textContent).toContain('Cyan structures');
  expect(legend.textContent).toContain('Gold waypoint');
  view.unmount();
});

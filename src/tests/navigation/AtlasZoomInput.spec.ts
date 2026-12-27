import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { AtlasZoomInput, normalizeWheelDelta } from '@/models/navigation/AtlasZoomInput';

let now = 0;
let nextFrame = 0;
let pending: Map<number, FrameRequestCallback>;
beforeEach(() => {
  now = 0;
  nextFrame = 0;
  pending = new Map();
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => pending.delete(id));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function frame(elapsed = 40) {
  now += elapsed;
  const callbacks = [...pending.values()];
  pending.clear();
  callbacks.forEach((callback) => callback(now));
}
function settle() {
  for (let i = 0; i < 100 && pending.size; i++) frame();
  expect(pending.size).toBe(0);
}
function fixture(initial = 1000) {
  let span = initial;
  const apply = vi.fn((value: number) => {
    span = value;
  });
  const control = new AtlasZoomInput({ readSpan: () => span, applySpan: apply });
  return {
    control,
    apply,
    get span() {
      return span;
    },
  };
}

test('normalizes pixel, line and page wheel units with one direction convention', () => {
  expect(normalizeWheelDelta(-2, 0, 800)).toBe(-2);
  expect(normalizeWheelDelta(-2, 1, 800)).toBe(-80);
  expect(normalizeWheelDelta(2, 2, 800)).toBe(1600);
  expect(normalizeWheelDelta(NaN, 0, 800)).toBe(0);
  expect(normalizeWheelDelta(2, 2, NaN)).toBe(0);
});

test('equivalent wheel totals and modes converge to the same footprint', () => {
  const single = fixture(),
    split = fixture(),
    line = fixture(),
    page = fixture();
  single.control.wheel(120, 0, 600);
  for (let i = 0; i < 12; i++) split.control.wheel(10, 0, 600);
  line.control.wheel(3, 1, 600);
  page.control.wheel(0.2, 2, 600);
  expect(pending.size).toBe(4);
  settle();
  for (const value of [single.span, split.span, line.span, page.span])
    expect(value).toBeCloseTo(1000 * Math.exp(120 * 0.0015), 7);
});

test('smooths toward the latest target across a renderer handoff', () => {
  let active: 'globe' | 'surface' = 'globe';
  const spans = { globe: 1000, surface: 0 };
  const control = new AtlasZoomInput({
    readSpan: () => spans[active],
    applySpan: (span) => {
      spans[active] = span;
    },
  });
  control.wheel(Math.log(0.5) / 0.0015);
  frame();
  expect(spans.globe).toBeCloseTo(500 + 500 / Math.E, 7);
  spans.surface = spans.globe;
  active = 'surface';
  control.wheel(Math.log(0.5) / 0.0015);
  frame();
  expect(spans.surface).toBeCloseTo(250 + (spans.globe - 250) / Math.E, 7);
  settle();
  expect(spans.surface).toBeCloseTo(250, 7);
});

test('dense wheel input does not restart the smoothing clock or queue extra frames', () => {
  const view = fixture();
  view.control.wheel(100);
  now = 10;
  view.control.wheel(100);
  expect(pending.size).toBe(1);
  frame(6);
  const target = 1000 * Math.exp(0.3);
  expect(view.span).toBeCloseTo(target + (1000 - target) * Math.exp(-16 / 40), 7);
  view.control.dispose();
});

test('pinch immediately scales the current footprint and cancels unfinished wheel motion', () => {
  const view = fixture();
  view.control.wheel(300);
  frame();
  const before = view.span;
  view.control.pinch(0.5);
  expect(view.span).toBe(before * 0.5);
  expect(pending.size).toBe(0);
  frame();
  expect(view.span).toBe(before * 0.5);
  view.control.wheel(-100);
  settle();
  expect(view.span).toBeCloseTo(before * 0.5 * Math.exp(-0.15), 7);
});

test('clamps zoom targets and rechecks changing limits without overflowing', () => {
  let span = 1000,
    max = 2000;
  const control = new AtlasZoomInput({
    readSpan: () => span,
    applySpan: (value) => {
      span = value;
    },
    limits: () => ({ min: 50, max }),
  });
  control.wheel(1e9);
  settle();
  expect(span).toBe(2000);
  control.wheel(10);
  max = 1100;
  frame();
  expect(span).toBe(1100);
  settle();
  control.pinch(1e-100);
  expect(span).toBe(50);
});

test('cancel, reset and disposal leave no scheduled work or late setters', () => {
  const view = fixture();
  view.control.wheel(100);
  view.control.cancel();
  expect(pending.size).toBe(0);
  view.control.wheel(100);
  view.control.reset();
  expect(pending.size).toBe(0);
  view.control.wheel(100);
  view.control.dispose();
  view.control.wheel(100);
  view.control.pinch(0.5);
  frame();
  expect(pending.size).toBe(0);
  expect(view.apply).not.toHaveBeenCalled();
});

test('invalid gesture values do not change the view or schedule work', () => {
  const view = fixture();
  for (const value of [NaN, Infinity, -Infinity]) view.control.wheel(value);
  for (const value of [NaN, Infinity, -1, 0]) view.control.pinch(value);
  view.control.wheel(0);
  expect(pending.size).toBe(0);
  expect(view.apply).not.toHaveBeenCalled();
});

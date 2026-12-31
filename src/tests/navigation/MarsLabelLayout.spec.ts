import { expect, it } from 'vitest';
import {
  layoutMarsLabels, marsLabelScaleOpacity,
  type MarsLabelCandidate, type MarsLabelOptions, type MarsLabelRect,
} from '@/models/navigation/MarsLabelLayout';

const options: MarsLabelOptions = {
  width: 1280, height: 800,
  measureText: (name, size) => name.length * size * 0.5,
};
const candidate = (id: number, x: number, y: number, diameterPixels = 180): MarsLabelCandidate =>
  ({ id, name: `Feature ${id}`, x, y, diameterPixels });
const overlaps = (a: MarsLabelRect, b: MarsLabelRect) =>
  a.left < b.left + b.width && a.left + a.width > b.left &&
  a.top < b.top + b.height && a.top + a.height > b.top;

it('fades by physical feature footprint, revealing names then releasing close-up terrain', () => {
  expect(marsLabelScaleOpacity(20, 800, 600, 80)).toBe(0);
  const enter = [36, 45, 60, 79.2].map(size => marsLabelScaleOpacity(size, 800, 600, 80));
  expect(enter[0]).toBe(0);
  expect(enter[1]).toBeGreaterThan(enter[0]);
  expect(enter[2]).toBeGreaterThan(enter[1]);
  expect(enter[3]).toBeCloseTo(1);
  expect(marsLabelScaleOpacity(1280, 800, 600)).toBe(1);
  expect(marsLabelScaleOpacity(1920, 800, 600)).toBeCloseTo(0.5);
  expect(marsLabelScaleOpacity(2560, 800, 600)).toBe(0);
  // Zero endpoint slopes make subpixel camera movement gentle near thresholds.
  expect(marsLabelScaleOpacity(36.1, 800, 600, 80)).toBeLessThan(0.0001);
});

it('caps dense layouts and permits only a smaller caller budget', () => {
  const rows = Array.from({ length: 100 }, (_, i) =>
    candidate(i, 80 + (i % 10) * 120, 60 + Math.floor(i / 10) * 70));
  expect(layoutMarsLabels(rows, options)).toHaveLength(24);
  expect(layoutMarsLabels(rows, { ...options, mobile: true })).toHaveLength(12);
  expect(layoutMarsLabels(rows, { ...options, maxLabels: 4 })).toHaveLength(4);
  expect(layoutMarsLabels(rows, { ...options, maxLabels: 100 })).toHaveLength(24);
  expect(layoutMarsLabels(rows, { ...options, maxLabels: 0 })).toEqual([]);
});

it('protects controls and site/waypoint exclusions without moving geographic anchors', () => {
  const exclusion = { left: 280, top: 280, width: 80, height: 40 };
  const rows = [candidate(1, 320, 300), candidate(2, 500, 300), candidate(3, 500, 305)];
  const labels = layoutMarsLabels(rows, { ...options, exclusionRects: [exclusion] });
  expect(labels.map(label => label.id)).toEqual([1, 2]);
  expect(labels.find(label => label.id === 2)).toMatchObject({ x: 500, y: 300, anchorX: 500, anchorY: 300 });
  expect(labels.some(label => overlaps(label, exclusion))).toBe(false);
});

it('keeps complete labels in bounds and fades them before they reach an edge', () => {
  const left = layoutMarsLabels([{ ...candidate(1, 38, 200), name: 'Gale' }], options);
  const centre = layoutMarsLabels([{ ...candidate(1, 640, 200), name: 'Gale' }], options);
  const tooClose = layoutMarsLabels([{ ...candidate(1, 12, 200), name: 'Gale' }], options);
  expect(left).toHaveLength(1);
  expect(left[0].alpha).toBeGreaterThan(0);
  expect(left[0].alpha).toBeLessThan(centre[0].alpha);
  expect(left[0].left).toBeGreaterThan(8);
  expect(tooClose).toEqual([]);
  expect(layoutMarsLabels([{ ...candidate(2, 640, 200), name: 'long'.repeat(100) }], options)).toEqual([]);
});

it('uses deterministic priority/ID ties regardless of input order and does not mutate inputs', () => {
  const rows = Object.freeze([
    Object.freeze(candidate(3, 400, 300)),
    Object.freeze(candidate(2, 400, 300)),
    Object.freeze(candidate(1, 800, 300)),
  ]);
  const first = layoutMarsLabels(rows, options);
  expect(first.map(label => label.id)).toEqual([1, 2]);
  expect(layoutMarsLabels([...rows].reverse(), options)).toEqual(first);
  const important = layoutMarsLabels([
    candidate(1, 400, 300, 200), { ...candidate(2, 400, 300, 120), priority: 2 },
  ], options);
  expect(important.map(label => label.id)).toEqual([2]);
  expect(rows[0]).toEqual(candidate(3, 400, 300));
});

it('prefers opaque local names over a much larger region that is nearly faded out', () => {
  expect(marsLabelScaleOpacity(1280 * 2.95, 1280, 800)).toBeGreaterThan(0.025);
  const labels = layoutMarsLabels([
    candidate(1, 400, 300, 1280 * 2.95), candidate(2, 400, 300, 180),
  ], options);
  expect(labels.map(label => label.id)).toEqual([2]);
});

it('honours horizon fades and omits hidden/nonfinite projections', () => {
  const full = layoutMarsLabels([candidate(1, 400, 300)], options)[0];
  const half = layoutMarsLabels([{ ...candidate(1, 400, 300), horizonAlpha: 0.5 }], options)[0];
  expect(half.alpha).toBeCloseTo(full.alpha / 2);
  expect(layoutMarsLabels([
    { ...candidate(1, 100, 100), horizonAlpha: 0 },
    { ...candidate(2, 200, 200), x: NaN },
    { ...candidate(3, 300, 300), diameterPixels: Infinity },
    { ...candidate(4, 500, 500), name: '' },
  ], options)).toEqual([]);
});

it('deduplicates seam copies by ID and chooses the better visible placement', () => {
  const labels = layoutMarsLabels([
    candidate(1, 30, 300), candidate(1, 640, 300), candidate(2, 900, 300),
  ], options);
  expect(labels.filter(label => label.id === 1)).toHaveLength(1);
  expect(labels.find(label => label.id === 1)).toMatchObject({ x: 640, y: 300 });
});

it('keeps surviving label anchors and fonts stable under a small uniform pan', () => {
  const rows = [candidate(1, 300, 200), candidate(2, 600, 300), candidate(3, 900, 500)];
  const first = layoutMarsLabels(rows, options);
  const moved = layoutMarsLabels(rows.map(row => ({ ...row, x: row.x + 2, y: row.y - 1 })), options);
  expect(moved.map(label => label.id)).toEqual(first.map(label => label.id));
  moved.forEach((label, i) => {
    expect(label.x).toBe(first[i].x + 2);
    expect(label.y).toBe(first[i].y - 1);
    expect(label.fontSize).toBe(first[i].fontSize);
  });
});

it('handles resize/measurement edge cases without creating invalid rectangles', () => {
  expect(layoutMarsLabels([candidate(1, 40, 40)], { ...options, width: 0 })).toEqual([]);
  expect(layoutMarsLabels([candidate(1, 40, 40)], { ...options, width: NaN })).toEqual([]);
  expect(layoutMarsLabels([candidate(1, 400, 300)], { ...options, measureText: () => Infinity })).toEqual([]);
  expect(marsLabelScaleOpacity(NaN, 800, 600)).toBe(0);
  expect(marsLabelScaleOpacity(100, -1, 600)).toBe(0);
  const labels = layoutMarsLabels([candidate(1, 400, 300)], {
    ...options, exclusionRects: [{ left: NaN, top: 0, width: 20, height: 20 }],
  });
  expect(labels).toHaveLength(1);
});


it('keeps the true feature centre when a body/waypoint exclusion requires a bounded vertical label', () => {
  const exclusion = { left: 410, top: 280, width: 180, height: 40 };
  const clear = layoutMarsLabels([candidate(1, 500, 300, 128)], options)[0];
  expect(clear).toMatchObject({ x: 500, y: 300, anchorX: 500, anchorY: 300 });
  const label = layoutMarsLabels([candidate(1, 500, 300, 128)], { ...options, exclusionRects: [exclusion] })[0];
  expect(label).toMatchObject({ x: 500, y: 268, anchorX: 500, anchorY: 300 });
  expect(Math.abs(label.y - label.anchorY)).toBeLessThanOrEqual(32);
  expect(overlaps(label, exclusion)).toBe(false);
});

it('tries the lower vertical position if the upper alternative is protected, otherwise omits the label', () => {
  const centre = { left: 410, top: 280, width: 180, height: 40 };
  const upper = { left: 410, top: 250, width: 180, height: 30 };
  const lower = { left: 410, top: 320, width: 180, height: 30 };
  const label = layoutMarsLabels([candidate(1, 500, 300, 180)], { ...options, exclusionRects: [centre, upper] })[0];
  expect(label).toMatchObject({ y: 336, anchorY: 300 });
  expect(layoutMarsLabels([candidate(1, 500, 300, 180)], { ...options, exclusionRects: [centre, upper, lower] })).toEqual([]);
});

it('does not move an edge-clipped anchor onto the viewport or exceed a small feature footprint', () => {
  const edge = { ...candidate(1, 12, 300, 180), name: 'Gale' };
  expect(layoutMarsLabels([edge], options)).toEqual([]);
  const centre = { left: 410, top: 280, width: 180, height: 40 };
  expect(layoutMarsLabels([candidate(2, 500, 300, 100)], { ...options, exclusionRects: [centre] })).toEqual([]);
});

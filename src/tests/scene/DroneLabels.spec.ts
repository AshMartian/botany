import { expect, it } from 'vitest';
import { connectedLabels, contextualLabels, layoutLabels, followsLeader, nearbyLabel } from '@/services/DroneLabels';

it('keeps crowded pins within the working ground, clear of the toolbar and individually reachable', () => {
  const markers = [
    { x: 70, y: 45 },
    { x: 210, y: 235 },
    { x: 210, y: 235 },
    { x: 375, y: 435 },
  ].map((p, i) => ({ ...p, id: String(i), width: 72, rx: 25, ry: 28 }));
  const labels = layoutLabels(markers, 390, 120, 400, 44);
  const used: { x: number; y: number }[] = [];
  for (const m of markers) {
    const label = labels.get(m.id);
    if (!label) throw Error('Missing marker');
    const { anchor, end } = label;
    expect(anchor).toEqual({ x: m.x, y: m.y });
    expect(end.x).toBeGreaterThanOrEqual(36);
    expect(end.x).toBeLessThanOrEqual(354);
    expect(end.y).toBeGreaterThanOrEqual(142);
    expect(end.y).toBeLessThanOrEqual(378);
    expect(used.some((p) => Math.abs(p.x - end.x) < 72 && Math.abs(p.y - end.y) < 44)).toBe(false);
    expect(Math.abs(m.x - end.x) >= 61 || Math.abs(m.y - end.y) >= 50).toBe(true);
    used.push(end);
  }
});

it('fits six touch controls around a shared machine footprint', () => {
  const center = { x: 268, y: 280, rx: 100, ry: 100 };
  const markers = [118, 84, 92, 72, 72, 108].map((width, i) => ({
    id: String(i),
    x: center.x + i * 4,
    y: center.y - i * 5,
    rx: 15,
    ry: 15,
    width,
  }));
  const labels = layoutLabels(markers, 536, 70, 496, 44, center);
  const used: { x: number; y: number; rx: number; ry: number }[] = [center];
  for (const m of markers) {
    const end = labels.get(m.id)?.end;
    if (!end) throw Error('Missing feature label');
    const rx = m.width / 2;
    expect(end.x).toBeGreaterThanOrEqual(rx);
    expect(end.x).toBeLessThanOrEqual(536 - rx);
    expect(end.y).toBeGreaterThanOrEqual(92);
    expect(end.y).toBeLessThanOrEqual(474);
    for (const other of used) {
      expect(
        Math.abs(end.x - other.x) >= rx + other.rx || Math.abs(end.y - other.y) >= 22 + other.ry
      ).toBe(true);
    }
    used.push({ ...end, rx, ry: 22 });
  }
});

const runs = [
  { id: 'pipe', from: 'pump', to: 'tank' },
  { id: 'feed', from: 'tank', to: 'garden' },
  { id: 'wire', from: 'solar', to: 'pump' },
];
const hoses = new Map([['tank', { links: [{ id: 'pump' }] }]]);
const passages = [{ a: { id: 'pump' }, b: { id: 'habitat' } }];
const vehicles = [{ id: 'truck', sourceId: 'pump', destinationId: 'depot' }];

it('shows the two ends of a run or just the direct connections of a site, in either direction', () => {
  const related = (focus: string) => connectedLabels(focus, runs, hoses, passages, vehicles);
  expect(related('pump')).toEqual(new Set(['pipe', 'tank', 'solar', 'wire', 'habitat', 'truck']));
  expect(related('pipe')).toEqual(new Set(['pump', 'tank']));
  expect(related('habitat')).toEqual(new Set(['pump']));
  expect(related('truck')).toEqual(new Set(['pump', 'depot']));
  expect(related('depot')).toEqual(new Set(['truck']));
  expect(connectedLabels('pump', [], hoses, [], [])).toEqual(new Set(['tank']));
  expect(related('other')).toEqual(new Set());
});

it('distinguishes a slow pointer crossing from leaving the label and keeps touch near the actual model', () => {
  const c = { anchor: { x: 70, y: 100 }, end: { x: 150, y: 160 } };
  expect(followsLeader(c, 110, 130)).toBe(true);
  expect(followsLeader(c, 110, 100)).toBe(false);
  expect(followsLeader(c, 190, 190)).toBe(false);
  const labels = new Map([
    ['pump', c],
    ['tank', { anchor: { x: 104, y: 100 }, end: { x: 60, y: 200 } }],
  ]);
  expect(nearbyLabel(labels, 48, 78)).toBe('pump');
  expect(nearbyLabel(labels, 90, 95)).toBe('tank');
  expect(nearbyLabel(labels, 150, 160)).toBeUndefined();
});

it('keeps the pin outside the Flow button when selecting a moved building', () => {
  const flow = { x: 52, y: 217, rx: 46, ry: 22 };
  const labels = layoutLabels(
    [{ id: 'moved', x: 90, y: 287, rx: 18, ry: 28, width: 87 }],
    390,
    64,
    396,
    44,
    undefined,
    flow
  );
  const end = labels.get('moved')!.end;
  expect(Math.abs(end.y - flow.y) >= 44 || Math.abs(end.x - flow.x) >= 90).toBe(true);
});

it('reroutes leaders around the floodlight grip even when the label itself is clear', () => {
  const dome = { id: 'dome', x: 150, y: 160, width: 90, rx: 30, ry: 46 };
  const defaultLabel = layoutLabels([dome], 400, 0, 320, 44).get(dome.id)!;
  const grip = { x: 150, y: 119 };
  expect(followsLeader(defaultLabel, grip.x, grip.y, 22)).toBe(true);
  const labels = layoutLabels([dome], 400, 0, 320, 44, undefined, undefined, grip);
  expect(followsLeader(labels.get(dome.id)!, grip.x, grip.y, 22)).toBe(false);
  expect(layoutLabels([dome], 400, 0, 320, 44, undefined, undefined, dome).size).toBe(0);
});

it.each([0, 5, 31, 100])('lays out no unrelated callouts at rest for %i buildings', (count) => {
  const neighbours = new Set(Array.from({ length: count }, (_, i) => 'tank' + i));
  expect(contextualLabels(undefined, neighbours, false).size).toBe(0);
  expect(contextualLabels(undefined, neighbours, true, { from: '', to: '' }).size).toBe(0);
});

it('keeps only the edited endpoints and the current candidate while routing', () => {
  const unrelated = new Set(['other', 'wire']);
  expect(contextualLabels('garden', unrelated, true, { from: 'pump', to: 'tank' }))
    .toEqual(new Set(['pump', 'tank', 'garden']));
  expect(contextualLabels('pump', unrelated, false, { from: 'pump' })).toEqual(new Set(['pump']));
  expect(contextualLabels(undefined, unrelated, false, { to: 'tank' })).toEqual(new Set(['tank']));
});

it('keeps the focused run and its ends while bounding names at a crowded hub', () => {
  const focus = (id: string, compact: boolean) =>
    contextualLabels(id, connectedLabels(id, runs, hoses, passages, vehicles), compact);
  expect(focus('pipe', true)).toEqual(new Set(['pipe', 'pump', 'tank']));
  expect(focus('pump', false).size).toBe(5);
  expect(focus('pump', true).size).toBe(3);
  expect(focus('pump', true).has('pump')).toBe(true);
  expect(focus('pump', false).has('garden')).toBe(false);
  expect(focus('isolated', false)).toEqual(new Set(['isolated']));
});

it('spreads port labels below a compact inspector even when all anchors project above it', () => {
  const markers = [85, 77, 101, 93, 77, 109].map((width, i) => ({
    x: 160 + i,
    y: 5,
    rx: 11,
    ry: 11,
    width,
    id: String(i),
  }));
  const labels = layoutLabels(markers, 320, 267, 568, 44, { x: 160, y: 5, rx: 60, ry: 60 });
  expect(labels.size).toBe(markers.length);
  for (const [i, marker] of markers.entries()) {
    const { end } = labels.get(marker.id)!;
    expect(end.y).toBeGreaterThanOrEqual(289);
    for (const other of markers.slice(0, i)) {
      const point = labels.get(other.id)!.end;
      expect(
        Math.abs(end.y - point.y) >= 44 ||
          Math.abs(end.x - point.x) >= (marker.width + other.width) / 2
      ).toBe(true);
    }
  }
});

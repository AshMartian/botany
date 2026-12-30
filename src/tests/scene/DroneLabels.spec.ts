import { expect, it } from 'vitest';
import { layoutLabels } from '@/services/DroneLabels';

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

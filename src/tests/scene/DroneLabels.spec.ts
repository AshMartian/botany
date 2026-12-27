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

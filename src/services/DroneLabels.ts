export interface Pixel {
  x: number;
  y: number;
}
export interface Marker extends Pixel {
  id: string;
  width: number;
  rx: number;
  ry: number;
}
export function layoutLabels(
  markers: Marker[],
  width: number,
  top: number,
  bottom: number,
  height = 30,
  keepClear?: Pixel & { rx: number; ry: number },
  overlay?: Pixel & { rx: number; ry: number }
) {
  const used: Marker[] = [];
  const labels = new Map<
    string,
    { style: { left: string; top: string }; anchor: Pixel; end: Pixel }
  >();
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
  for (const m of markers) {
    const rx = m.width / 2,
      ry = height / 2;
    const dx = m.rx + rx + 13,
      dy = m.ry + ry + 14;
    let score = Infinity,
      best: Marker | undefined;
    // Give nearby feature handles room outside their parent machine.
    // Try all four edges, with spillover slots for crowded sides.
    const perimeter: number[][] = [];
    if (keepClear) {
      const x = keepClear.x - m.x,
        y = keepClear.y - m.y;
      for (const side of [-1, 1]) {
        for (const lane of [0, -1, 1, -2, 2]) {
          perimeter.push([x + side * (keepClear.rx + rx + 12), lane * (height + 6)]);
          perimeter.push([lane * (m.width + 6), y + side * (keepClear.ry + ry + 12)]);
        }
      }
    }
    for (const [a, b] of [
      ...perimeter,
      [0, -dy],
      [0, dy],
      [dx, 0],
      [-dx, 0],
      [dx, -dy],
      [-dx, -dy],
      [dx, dy],
      [-dx, dy],
      [0, -dy - height - 5],
      [0, dy + height + 5],
      [dx * 1.6, 0],
      [-dx * 1.6, 0],
    ]) {
      const x = clamp(m.x + a, rx + 5, width - rx - 5),
        y = clamp(m.y + b, top + ry, bottom - ry);
      const overlaps = (r: Pixel & { rx: number; ry: number }) =>
        Math.max(0, rx + r.rx + 5 - Math.abs(x - r.x)) *
        Math.max(0, ry + r.ry + 4 - Math.abs(y - r.y));
      const cost =
        Math.hypot(x - m.x, y - m.y) +
        used.reduce((n, r) => n + 100 * overlaps(r), 0) +
        (keepClear ? 10 * overlaps(keepClear) : 0) +
        (overlay ? 1000 * overlaps(overlay) : 0) +
        markers.reduce((n, r) => n + overlaps(r), 0);
      if (cost < score) {
        score = cost;
        best = { ...m, x, y, rx, ry };
      }
    }
    if (!best) continue;
    used.push(best);
    const { x, y } = best;
    labels.set(m.id, {
      style: { left: x + 'px', top: y + 'px' },
      anchor: { x: m.x, y: m.y },
      end: { x, y },
    });
  }
  return labels;
}

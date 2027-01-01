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
  overlay?: Pixel & { rx: number; ry: number },
  grip?: Pixel
) {
  const used: (Pixel & { rx: number; ry: number })[] = [];
  const labels = new Map<
    string,
    { style: { left: string; top: string }; anchor: Pixel; end: Pixel }
  >();
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
  for (const m of markers) {
    if (grip && Math.hypot(m.x - grip.x, m.y - grip.y) < 24) continue;
    const rx = m.width / 2,
      ry = height / 2;
    const dx = m.rx + rx + 13,
      dy = m.ry + ry + 14;
    let score = Infinity,
      best: Marker | undefined;
    // Give nearby feature handles room outside their parent machine.
    // Try all four edges, with spillover slots for crowded sides.
    const perimeter: number[][] = [];
    // Try short diagonal leaders between close-packed structures before
    // using spillover slots far from their anchors.
    if (overlay) {
      for (const side of [-1, 1]) {
        for (const lane of [-1, 1]) {
          perimeter.push([side * dx, (lane * dy) / 2], [(side * dx) / 2, lane * dy]);
        }
      }
    }
    if (keepClear) {
      const x = keepClear.x - m.x,
        y = keepClear.y - m.y;
      // When an inspector covers the anchor, start spillover at the nearest
      // visible row. Otherwise every candidate can clamp onto the same row.
      const row = clamp(m.y, top + ry, bottom - ry) - m.y;
      for (const side of [-1, 1]) {
        for (const lane of [0, -1, 1, -2, 2]) {
          perimeter.push([x + side * (keepClear.rx + rx + 12), row + lane * (height + 6)]);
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
      // A clear label can still draw its leader across a hollow scene control.
      if (grip && followsLeader({ anchor: m, end: { x, y } }, grip.x, grip.y, 22)) continue;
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

// Work in IDs before projecting models or tracing paths. A route never expands
// its whole network of compatible ports. A crowded hub leaves the rest of its
// connections in the inspector and each run is still directly selectable.
export function contextualLabels(
  focus: string | undefined,
  neighbours: ReadonlySet<string>,
  compact: boolean,
  route?: { from?: string; to?: string }
) {
  const ids = new Set<string>();
  if (focus) ids.add(focus);
  if (route) {
    if (route.from) ids.add(route.from);
    if (route.to) ids.add(route.to);
  } else if (focus) {
    const limit = compact ? 3 : 5;
    for (const id of neighbours) {
      ids.add(id);
      if (ids.size >= limit) break;
    }
  }
  return ids;
}

// Only direct neighbours belong to the current inspection. A shared power or
// water grid can span the entire colony. Hovering one run shows both ends.
export function connectedLabels(
  focus: string,
  runs: readonly { id: string; from: string; to: string }[],
  hoses: ReadonlyMap<string, { links: readonly { id: string }[] }>,
  passages: readonly { a: { id: string }; b: { id: string } }[],
  haulers: readonly { id: string; sourceId?: string; destinationId?: string }[]
) {
  const linked = new Set<string>();
  function link(a: string, b: string, run?: string) {
    if (focus === run) {
      linked.add(a);
      linked.add(b);
    } else if (focus === a || focus === b) {
      linked.add(focus === a ? b : a);
      if (run) linked.add(run);
    }
  }
  for (const { id, from, to } of runs) link(from, to, id);
  for (const [id, circuit] of hoses) for (const other of circuit.links) link(id, other.id);
  for (const { a, b } of passages) link(a.id, b.id);
  for (const { id, sourceId, destinationId } of haulers) {
    if (sourceId) link(id, sourceId);
    if (destinationId) link(id, destinationId);
  }
  return linked;
}

// A pointer can take several frames to cross a leader, especially at high zoom.
export function followsLeader(
  { anchor, end }: { anchor: Pixel; end: Pixel },
  x: number,
  y: number,
  radius = 16
) {
  const dx = end.x - anchor.x,
    dy = end.y - anchor.y;
  const t = ((x - anchor.x) * dx + (y - anchor.y) * dy) / (dx * dx + dy * dy);
  return t >= 0 && t <= 1 && Math.hypot(x - anchor.x - t * dx, y - anchor.y - t * dy) <= radius;
}

// The fallback surrounds the rendered anchor, never the invisible offset button.
export function nearbyLabel(labels: ReadonlyMap<string, { anchor: Pixel }>, x: number, y: number) {
  let best: string | undefined;
  let nearest = Infinity;
  for (const [id, { anchor }] of labels) {
    const dx = Math.abs(x - anchor.x),
      dy = Math.abs(y - anchor.y);
    if (dx > 22 || dy > 22) continue;
    const distance = dx * dx + dy * dy;
    if (distance < nearest) {
      best = id;
      nearest = distance;
    }
  }
  return best;
}

import { distance, linePoints, projectLeg, quoteLine, type SiteLine } from './SitePlan';
import type { ProductionSite } from '../machines/Production';
import type { Point2 } from '../machines/Spatial';
import { PIPE } from '../machines/Irrigation';

export function junctionBlueprint(kind: SiteLine['kind']) {
  return kind === 'wire' ? 'power_pylon_01' : kind === 'pipe' ? PIPE : undefined;
}

// Use survey legs for payment and bend offsets, even when the skin is curved.
// Snap taps near a corner to the bend itself, avoiding a tiny extra stub.
export function tapPoint(line: SiteLine, sites: readonly ProductionSite[], aim?: Point2) {
  const a = sites.find((s) => s.id === line.from),
    b = sites.find((s) => s.id === line.to);
  if (!a || !b || !junctionBlueprint(line.kind)) return;
  const points = linePoints(line, a.position, b.position);
  const legs = points.slice(1).map((p, i) => distance(points[i], p));
  let remaining = legs.reduce((n, d) => n + d, 0) / 2;
  let index = 0,
    best = Infinity,
    point: Point2 = points[0];
  for (const [i, length] of legs.entries()) {
    const start = points[i],
      end = points[i + 1];
    if (!aim) {
      if (remaining <= length && length > 0) {
        point = {
          x: start.x + ((end.x - start.x) * remaining) / length,
          z: start.z + ((end.z - start.z) * remaining) / length,
        };
        index = i;
        break;
      }
      remaining -= length;
    } else {
      const p = projectLeg(start, end, aim),
        d = distance(p, aim);
      if (d < best) {
        best = d;
        point = p;
        index = i;
      }
    }
  }
  for (const j of [index, index + 1])
    if (j > 0 && j < points.length - 1 && distance(point, points[j]) < 0.55) point = points[j];
  return { point: { x: point.x, z: point.z }, index, points };
}

// Two real spans, sharing only the fitting. Credit every previously paid
// section exactly once and charge only for rounding up the two new ends.
export function junctionQuote(
  line: SiteLine,
  hub: ProductionSite,
  sites: readonly ProductionSite[],
  lines: readonly SiteLine[]
) {
  const cut = tapPoint(line, sites, hub.position);
  if (
    !cut ||
    hub.blueprintId !== junctionBlueprint(line.kind) ||
    distance(cut.point, hub.position) > 0.05 ||
    [line.from, line.to].includes(hub.id)
  )
    return;
  const { points, index } = cut;
  const bends = (part: Point2[], origin: Point2) =>
    part
      .filter((p) => distance(p, hub.position) > 0.05)
      .map((p) => ({ x: p.x - origin.x, z: p.z - origin.z }));
  const first = { ...line, to: hub.id, bends: bends(points.slice(1, index + 1), points[0]) };
  const second = { ...line, from: hub.id, bends: bends(points.slice(index + 1, -1), hub.position) };
  delete second.split;
  const rest = lines.filter((l) => l.id !== line.id);
  const withHub = sites.some((s) => s.id === hub.id) ? sites : [...sites, hub];
  const q1 = quoteLine(first, withHub, rest),
    q2 = quoteLine(second, withHub, rest);
  const extra = q1.sections + q2.sections - line.sections;
  first.sections = q1.sections + Math.max(0, -extra);
  second.sections = q2.sections;
  const cost: Record<string, number> = {};
  if (extra > 0) cost[line.kind === 'pipe' ? 'Iron' : 'Wire'] = extra;
  return { first, second, cost, issue: q1.issue || q2.issue };
}

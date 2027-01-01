import { raisedPipe } from './PipeHeight';
import { runs } from './RunPath';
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
        point = projectLeg(start, end, {
          x: start.x + ((end.x - start.x) * remaining) / length,
          z: start.z + ((end.z - start.z) * remaining) / length,
        });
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
  return { point: raisedPipe(line) ? { ...point } : { x:point.x, z:point.z }, index, points };
}

// Two real spans, sharing only the fitting. Credit every previously paid
// section exactly once and charge only for rounding up the two new ends.
export function junctionQuote(
  line: SiteLine,
  hub: ProductionSite,
  sites: readonly ProductionSite[],
  lines: readonly SiteLine[],
  tolerance = 0.05
) {
  const cut = tapPoint(line, sites, hub.position);
  if (
    !cut ||
    hub.blueprintId !== junctionBlueprint(line.kind) ||
    distance(cut.point, hub.position) > tolerance ||
    (raisedPipe(line) && Math.abs(((cut.point as { y?: number }).y ?? hub.position.y) - hub.position.y - runs.pipe.rise) > tolerance) ||
    [line.from, line.to].includes(hub.id)
  )
    return;
  const { points, index } = cut;
  const bends = (part: (Point2 & { y?: number })[], origin: Point2, base: number) =>
    part
      .filter((p) => distance(p, hub.position) > 0.05)
      .map((p) => ({ x: p.x - origin.x, z: p.z - origin.z, ...(raisedPipe(line) && p.y !== undefined ? { y: p.y - base } : {}) }));
  const offset = distance(cut.point, hub.position) >= 0.5;
  const first = {
    ...line,
    to: hub.id,
    bends: bends([...points.slice(1, index + 1), ...(offset ? [cut.point] : [])], points[0], sites.find((s) => s.id === line.from)!.position.y + runs.pipe.rise),
  };
  const second = {
    ...line,
    from: hub.id,
    bends: bends([...(offset ? [cut.point] : []), ...points.slice(index + 1, -1)], hub.position, hub.position.y + runs.pipe.rise),
  };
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

/** The fitting footprint may cover several runs, all of which must be spliced together. */
export function overlappingPipes(
  point: Point2,
  sites: readonly ProductionSite[],
  lines: readonly SiteLine[],
  radius = 0.64
) {
  return lines.filter((line) => {
    if (line.kind !== 'pipe') return false;
    const tap = tapPoint(line, sites, point);
    const y = (point as { y?: number }).y, hitY = (tap?.point as { y?: number } | undefined)?.y;
    if (raisedPipe(line) && y !== undefined && hitY !== undefined && Math.abs(hitY - y - runs.pipe.rise) > radius) return false;
    return !!tap && distance(tap.point, point) <= radius;
  });
}

/** Quote the complete operation against earlier splits, so fluid and duplicate checks remain effective. */
export function pipeJunctionQuote(
  hub: ProductionSite,
  sites: readonly ProductionSite[],
  lines: readonly SiteLine[],
  expected: readonly SiteLine[],
  radius = 0.64
) {
  const working = [...lines],
    splits: { original: SiteLine; first: SiteLine; second: SiteLine }[] = [];
  const cost: Record<string, number> = {};
  for (const original of expected) {
    const current = working.find((line) => line.id === original.id);
    if (!current) return { splits, cost, issue: 'Pipe changed. Choose the location again.' };
    const quote = junctionQuote(current, hub, sites, working, radius);
    if (!quote || quote.issue)
      return { splits, cost, issue: quote?.issue || 'Move the junction onto the pipe.' };
    quote.second.id = 'preview:' + original.id;
    for (const half of [quote.first, quote.second]) {
      half.progress = 0;
      delete half.status;
      delete half.drive;
      delete half.gasTransit;
      if (half.from !== current.gasAutoTarget && half.to !== current.gasAutoTarget) {
        delete half.gasAutoTarget;
        delete half.gasAutoSeen;
      }
    }
    working.splice(working.indexOf(current), 1, quote.first, quote.second);
    splits.push({ original, first: quote.first, second: quote.second });
    for (const [item, amount] of Object.entries(quote.cost))
      cost[item] = (cost[item] ?? 0) + amount;
  }
  return { splits, cost, issue: '' };
}

/** Find a previously installed fitting that still needs to splice this run. */
export function pendingJunction(
  line: SiteLine,
  sites: readonly ProductionSite[],
  lines: readonly SiteLine[]
) {
  if (line.kind === 'belt') return;
  return sites.find((site) => {
    if (
      site.blueprintId !== junctionBlueprint(line.kind) ||
      site.id === line.from ||
      site.id === line.to
    )
      return false;
    if (line.kind !== 'pipe') {
      const quote = junctionQuote(line, site, sites, lines);
      return !!quote && !quote.issue;
    }
    const cuts = overlappingPipes(site.position, sites, lines).filter(
      (run) => run.from !== site.id && run.to !== site.id
    );
    return (
      cuts.some((run) => run.id === line.id) && !pipeJunctionQuote(site, sites, lines, cuts).issue
    );
  });
}

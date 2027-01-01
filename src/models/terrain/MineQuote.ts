import {
  minePathPoint,
  mineRouteLength,
  minePillar,
  mineEntrance,
  mineCoilStart,
  MINE_RADIUS,
  MINE_WIDTH,
} from './MinePath';
import { cutInterval, type QuarryPlan, QUARRY_WORK_CLEARANCE } from './QuarryPlan';
import { polygonDistance } from '../building/PadPolygon';
import { quarryReserve } from './QuarryReserve';
import { REGOLITH_VOLUME, type ExcavationState } from './ExcavationState';
import { geologyPoint } from './GeologyRegistration';
import type { Point2 } from '../machines/Spatial';
import type { VolumeProtectedColumn, VolumeBrush } from './VolumeTypes';
/** Coarse, non-authoritative whole-mine quote; actual CSG alone grants resources. */
export function mineQuote(
  plan: QuarryPlan,
  context: {
    surface: (p: Point2) => number | undefined;
    excavation?: ExcavationState;
    spent: Record<string, number>;
    capacities?: Record<string, number>;
    aliases?: Record<string, string>;
    resourcePoint: (p: Point2) => Point2;
    supports?: VolumeProtectedColumn[];
  }
) {
  const cuts: VolumeBrush[] = Object.values(context.excavation?.patches ?? {})
    .filter((p) => (p.frame ?? 'raster') === plan.frame)
    .flatMap((p) => p.cuts.map((c) => ({ ...c, center: geologyPoint(c.center, p, plan.frame) })));
  const banks = new Map<string, { volume: number; left: number }>(),
    sampled = new Set<string>();
  let unloaded = false,
    blocked = false,
    volume = 0;
  const blockedAt: Array<{
    x: number;
    z: number;
    native: number;
    floor: number;
    distance: number;
  }> = [];
  const length = mineRouteLength(plan),
    width = plan.mine?.pattern === 'spiral' ? MINE_WIDTH : 14;
  for (let s = mineEntrance(plan) + 1; s < length; s += 2) {
    const a = minePathPoint(plan, s),
      b = minePathPoint(plan, s + 0.1),
      l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    for (let lateral = -width / 2 + 1; lateral < width / 2; lateral += 2) {
      const p = { x: a.x + ((b.z - a.z) / l) * lateral, z: a.z - ((b.x - a.x) / l) * lateral },
        native = context.surface(p);
      if (native === undefined) {
        unloaded = true;
        continue;
      }
      if (minePillar(plan, p, s)) continue;
      const low = a.y,
        high = Math.min(native, a.y + QUARRY_WORK_CLEARANCE);
      if (high <= low) continue;
      if (
        polygonDistance(plan.opening, p.x, p.z) > -0.5 &&
        Math.min(native, plan.surfaceY) - low < QUARRY_WORK_CLEARANCE + 1.25
      ) {
        blocked = true;
        if (blockedAt.length < 4) blockedAt.push({ ...p, native, floor: low, distance: s });
        continue;
      }
      if (
        context.supports?.some(
          (c) => Math.hypot(p.x - c.x, p.z - c.z) < c.radius && low < c.top && high > c.bottom
        )
      )
        continue;
      const air = cuts
        .map((c) => cutInterval(c, p))
        .filter((q): q is [number, number] => !!q)
        .sort((a, b) => a[0] - b[0]);
      for (
        let band = Math.max(0, Math.floor((plan.surfaceY - high) / 10));
        band <= Math.floor((plan.surfaceY - low - 1e-6) / 10);
        band++
      ) {
        const bottom = Math.max(low, plan.surfaceY - (band + 1) * 10),
          top = Math.min(high, plan.surfaceY - band * 10);
        const turn =
          plan.mine?.pattern === 'spiral'
            ? Math.max(0, Math.floor((s - mineCoilStart(plan)) / (2 * Math.PI * MINE_RADIUS)))
            : 0;
        const key = `${Math.round(p.x / 2)}:${Math.round(p.z / 2)}:${band}:${turn}`;
        if (sampled.has(key)) continue;
        sampled.add(key);
        let cursor = bottom,
          solid = 0;
        for (const [x, y] of air) {
          if (y <= cursor || x >= top) continue;
          solid += Math.max(0, Math.min(top, x) - cursor);
          cursor = Math.max(cursor, y);
        }
        solid += Math.max(0, top - cursor);
        const cubic = solid * 4;
        volume += cubic;
        const reserve = quarryReserve(
          context.resourcePoint(p),
          band * 10 + 0.5,
          context.spent,
          context.capacities,
          context.aliases
        );
        const bank = banks.get(reserve.key) ?? { volume: 0, left: reserve.left };
        bank.volume += cubic;
        banks.set(reserve.key, bank);
      }
    }
  }
  return {
    depth: plan.mine!.depth,
    volume,
    regolith: Math.floor(
      [...banks.values()].reduce((n, b) => n + Math.min(b.left, b.volume / REGOLITH_VOLUME), 0)
    ),
    unloaded,
    blocked,
    blockedAt,
  };
}

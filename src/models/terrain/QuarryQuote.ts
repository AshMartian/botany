import { REGOLITH_VOLUME, type ExcavationState } from './ExcavationState';
import { quarryWorkStrokes, cutInterval, QUARRY_GRID, type QuarryPlan } from './QuarryPlan';
import { quarryReserve } from './QuarryReserve';
import { geologyPoint } from './GeologyRegistration';
import { frameHeadingDelta } from './PlanetTopology';
import type { Point2 } from '../machines/Spatial';
import type { VolumePoint, VolumeBrush, VolumeProtectedColumn } from './VolumeTypes';
interface QuoteContext {
  surface: (p: Point2) => number | undefined;
  excavation?: ExcavationState;
  spent?: Record<string, number>;
  capacities?: Record<string, number>;
  aliases?: Record<string, string>;
  resourcePoint?: (p: Point2) => Point2;
  supports?: VolumeProtectedColumn[];
  ore?: { center: VolumePoint; radius: number }[];
}
function remaining(low: number, high: number, intervals: [number, number][]) {
  let cursor = low,
    solid = 0;
  for (const [a, b] of intervals.sort((a, b) => a[0] - b[0])) {
    if (b <= cursor || a >= high) continue;
    solid += Math.max(0, Math.min(high, a) - cursor);
    cursor = Math.max(cursor, b);
  }
  return solid + Math.max(0, high - cursor);
}
/** Lightweight estimate over the same reachable metric lattice as the work plan.
 * Real CSG measurement remains inventory authority; small edge/ore/fall differences are expected. */
export function quarryQuote(plan: QuarryPlan, source: VolumePoint, context: QuoteContext) {
  const cuts: VolumeBrush[] = [];
  for (const patch of Object.values(context.excavation?.patches ?? {})) {
    const angle = patch.registration
      ? frameHeadingDelta(patch.frame ?? 'raster', plan.frame, patch.registration.geographic)
      : 0;
    if ((patch.frame ?? 'raster') !== plan.frame && !patch.registration) continue;
    for (const cut of patch.cuts) {
      const axis = cut.axis;
      cuts.push({
        ...cut,
        center: geologyPoint(cut.center, patch, plan.frame),
        ...(cut.floorSlope
          ? {
              floorSlope: {
                x: Math.cos(angle) * cut.floorSlope.x + Math.sin(angle) * cut.floorSlope.z,
                z: -Math.sin(angle) * cut.floorSlope.x + Math.cos(angle) * cut.floorSlope.z,
              },
            }
          : {}),
        ...(axis
          ? {
              axis: {
                x: Math.cos(angle) * axis.x + Math.sin(angle) * axis.z,
                y: axis.y,
                z: -Math.sin(angle) * axis.x + Math.cos(angle) * axis.z,
              },
            }
          : {}),
      });
    }
  }
  const banks = new Map<string, { volume: number; left: number }>();
  let volume = 0,
    deepest = source.y,
    unloaded = false;
  const preview: { point: Point2; floor: number; ceiling: number }[] = [];
  const strokes = quarryWorkStrokes(plan, source, context.surface);
  if (!strokes)
    return { volume: 0, regolith: 0, depth: 0, belowMachine: 0, unloaded: true, preview };
  const columns = new Map<string, { point: Point2; floor: number; ceiling: number }>();
  for (const stroke of strokes) {
    const key = `${stroke.center.x}:${stroke.center.z}`,
      top = stroke.center.y + stroke.axis.y;
    const old = columns.get(key);
    columns.set(key, {
      point: { x: stroke.center.x, z: stroke.center.z },
      floor: Math.min(old?.floor ?? Infinity, stroke.floorY),
      ceiling: Math.max(old?.ceiling ?? -Infinity, top),
    });
  }
  for (const cell of columns.values()) {
    const p = cell.point,
      native = context.surface(p)!;
    const floor = cell.floor,
      ceiling = Math.min(native, cell.ceiling);
    if (floor >= ceiling - 0.01) continue;
    deepest = Math.min(deepest, floor);
    preview.push({ point: p, floor, ceiling });
    const air: [number, number][] = [];
    for (const cut of cuts) {
      const interval = cutInterval(cut, p);
      if (!interval) continue;
      let pieces = [interval];
      for (const support of cut.protectedColumns ?? []) {
        if (Math.hypot(p.x - support.x, p.z - support.z) >= support.radius) continue;
        pieces = pieces.flatMap(
          ([a, b]) =>
            [
              [a, Math.min(b, support.bottom)],
              [Math.max(a, support.top), b],
            ].filter(([x, y]) => x < y) as [number, number][]
        );
      }
      air.push(...pieces);
    }
    for (const support of context.supports ?? [])
      if (Math.hypot(p.x - support.x, p.z - support.z) < support.radius)
        air.push([support.bottom, support.top]);
    for (const ore of context.ore ?? []) {
      const interval = cutInterval({ id: 'ore', center: ore.center, radius: ore.radius }, p);
      if (interval) air.push(interval);
    }
    for (
      let band = Math.max(0, Math.floor((plan.surfaceY - ceiling) / 10));
      band <= Math.floor((plan.surfaceY - floor - 1e-6) / 10);
      band++
    ) {
      const low = Math.max(floor, plan.surfaceY - (band + 1) * 10),
        high = Math.min(ceiling, plan.surfaceY - band * 10);
      if (low >= high) continue;
      const cubic = remaining(low, high, air) * QUARRY_GRID ** 2;
      const reserve = quarryReserve(
        context.resourcePoint?.(p) ?? p,
        band * 10 + 0.5,
        context.spent ?? {},
        context.capacities,
        context.aliases
      );
      const entry = banks.get(reserve.key) ?? { volume: 0, left: reserve.left };
      entry.volume += cubic;
      banks.set(reserve.key, entry);
      volume += cubic;
    }
  }
  const recoverable = [...banks.values()].reduce(
    (s, b) => s + Math.min(b.volume, b.left * REGOLITH_VOLUME),
    0
  );
  return {
    volume,
    regolith: Math.floor(recoverable / REGOLITH_VOLUME),
    depth: plan.surfaceY - deepest,
    belowMachine: source.y - deepest,
    unloaded,
    preview,
  };
}

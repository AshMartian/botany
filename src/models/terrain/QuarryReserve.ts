import type { Point2 } from '../machines/Spatial';
import { REGOLITH_CELL_CAPACITY, LEGACY_REGOLITH_CELL_CAPACITY } from '../machines/ResourceBudgets';
/** Keep existing surface depletion/aliases; deeper 10 m strata have their own
 * finite 12×12 m budget. Output still requires four measured cubic metres. */
export function quarryReserve(
  point: Point2,
  depth: number,
  spent: Record<string, number>,
  capacities: Record<string, number> = {},
  aliases: Record<string, string> = {}
) {
  const band = Math.max(0, Math.floor((depth - 1e-6) / 10));
  let key = band
    ? `regolith-stratum-v1:${Math.floor(point.x / 12)}:${Math.floor(point.z / 12)}:${band}`
    : `regolith-v1:${Math.floor(point.x / 12)}:${Math.floor(point.z / 12)}`;
  const seen = new Set<string>();
  while (aliases[key] && !seen.has(key)) {
    seen.add(key);
    key = aliases[key];
  }
  const capacity =
    capacities[key] ??
    (!band && Object.hasOwn(spent, key) ? LEGACY_REGOLITH_CELL_CAPACITY : REGOLITH_CELL_CAPACITY);
  return { key, capacity, left: Math.max(0, capacity - (spent[key] ?? 0)) };
}

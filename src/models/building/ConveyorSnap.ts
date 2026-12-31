import type { WorldPoint } from '../machines/Spatial';
import { conveyorLimits, projectConveyor } from './ConveyorGeometry';
import type { SiteLine } from './SitePlan';

export interface SnapDeck {
  line: SiteLine;
  path: WorldPoint[];
}
export interface ConveyorSnap {
  kind: 'join' | 'parallel';
  line: SiteLine;
  point: WorldPoint;
}

/** Resolve only the manipulated point. A crossing along a leg can never join.
 * Release bands are wider than capture bands to prevent flicker at the edge.
 * A directly picked deck supplies its own height instead of the soil behind it.
 */
export function snapConveyor(
  point: WorldPoint,
  decks: readonly SnapDeck[],
  endpoint: boolean,
  lock?: ConveyorSnap,
  picked?: string
): ConveyorSnap | undefined {
  let best: ConveyorSnap | undefined;
  let score = Infinity;
  for (const { line, path } of decks) {
    if (picked && picked !== line.id) continue;
    const hit = projectConveyor(path, point);
    if (!hit || Math.abs(point.y - hit.point.y) > 0.45) continue;
    const { x, z } = hit.point;
    const dx = point.x - x,
      dz = point.z - z;
    const offset = Math.hypot(dx, dz);
    const held = lock?.line.id === line.id ? lock.kind : undefined;
    const join = endpoint && offset <= (held === 'join' ? 0.9 : 0.65);
    if (!join && Math.abs(offset - conveyorLimits.spacing) > (held === 'parallel' ? 0.8 : 0.55))
      continue;
    // Align on the normal of the actual surveyed leg, never along its extension.
    const a = path[hit.leg],
      b = path[hit.leg + 1];
    const nx = a.z - b.z,
      nz = b.x - a.x;
    const side = Math.sign(nx * dx + nz * dz);
    if (!join && !side) continue;
    const shift = (side * conveyorLimits.spacing) / (Math.hypot(nx, nz) || 1);
    const target = join ? hit.point : { x: x + nx * shift, y: point.y, z: z + nz * shift };
    const error = Math.hypot(target.x - point.x, target.z - point.z);
    if (!join && error > (held === 'parallel' ? 0.8 : 0.55)) continue;
    const kind = join ? 'join' : 'parallel';
    if (held === kind && lock) return { kind, line: lock.line, point: target };
    const rank = error + (join ? 0 : 1);
    if (rank < score) {
      best = { kind, line, point: target };
      score = rank;
    }
  }
  return best;
}

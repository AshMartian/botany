import type { WorldPoint } from '../machines/Spatial';
import type { RoadNode } from './RoadNetwork';

export const APRON_LENGTH = 2;

/** Outer lip of a terminal apron. Heading points away from the road, so
 * positive side is the departing lane. Close the mesh at the shoulders
 * even where the grade would be too steep to use as an access drive. */
export function terminalRunoff(
  node: RoadNode,
  heading: { dx: number; dz: number },
  side: number,
  terrain: (x: number, z: number) => number | undefined,
  checkGrade = true
): WorldPoint | undefined {
  const x = node.x + heading.dx * APRON_LENGTH + side * heading.dz,
    z = node.z + heading.dz * APRON_LENGTH - side * heading.dx;
  const ground = terrain(x, z);
  if (ground === undefined || !Number.isFinite(ground)) return;
  const rise = ground + 0.025 - node.y;
  if (checkGrade && Math.abs(rise) > 0.55) return;
  return { x, y: node.y + Math.max(-0.55, Math.min(0.55, rise)), z };
}

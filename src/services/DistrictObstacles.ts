import { conveyorLayouts, explicitConveyor } from '@/models/building/ConveyorGeometry';
import { runs, runClearance } from '@/models/building/RunPath';
import { trimLivingPort } from '@/models/biology/Ports';
import { trimFactoryPort } from '@/models/building/FactoryPorts';
import { linePath, type SiteLine } from '@/models/building/SitePlan';
import type { PlacedBuildingData } from '@/stores/buildingStore';

import { addStructure, type Obstacle } from '@/models/building/StructureObstacles';
export type { Obstacle } from '@/models/building/StructureObstacles';

type Ground = (x: number, z: number) => number | undefined;
// SiteLineMeshes places both wires and pipes directly on the terrain. Allow
// a moving load on a conveyor, including its retaining straps.
const utilities = {
  wire: { width: runs.wire.width, bottom: 0, top: runs.wire.rise + runs.wire.clamp },
  pipe: { width: runs.pipe.width, bottom: 0, top: runs.pipe.rise + runs.pipe.clamp },
  belt: { width: 0.42, bottom: 0.18, top: 0.84 },
};

function utility(
  result: Obstacle[],
  line: SiteLine,
  a: PlacedBuildingData,
  b: PlacedBuildingData,
  ground?: Ground
) {
  const points = linePath(line, a.position, b.position);
  for (const site of [a, b]) {
    if (site === b) points.reverse();
    if (line.kind === 'belt' && site.blueprintId === 'living_dome_01') trimLivingPort(points);
    if (site.factoryLayout === 1) trimFactoryPort(points, site);
    if (points.length < 2) return;
  }
  points.reverse();
  const shape = utilities[line.kind];
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.z - points[i].z));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  let travel = 0;
  for (const [i, length] of lengths.entries()) {
    if (length < 1e-6) continue;
    const start = points[i];
    const dx = points[i + 1].x - start.x,
      dz = points[i + 1].z - start.z;
    const steps = Math.ceil(length * 1.5);
    const height = (t: number) =>
      ground?.(start.x + dx * t, start.z + dz * t) ??
      a.position.y + ((b.position.y - a.position.y) * (travel + length * t)) / total;
    // Use the renderer's terrain samples but coalesce flat stretches. A bend
    // or a slope must not raise the entire wire to the height of a hilltop.
    let from = 0,
      last = height(0),
      low = last,
      high = last;
    const span = (to: number) => {
      const t = (from + to) / 2;
      result.push({
        id: 'utility:' + line.id,
        x: start.x + t * dx,
        z: start.z + t * dz,
        yaw: Math.atan2(dx, dz),
        halfX: shape.width,
        halfZ: (length * (to - from)) / 2 + shape.width,
        bottom: low + shape.bottom,
        top: high + shape.top,
      });
    };
    for (let j = 1; j <= steps; j++) {
      const y = height(j / steps);
      const prev = (j - 1) / steps;
      if (prev > from && Math.max(high, y) - Math.min(low, y) > 0.12) {
        span(prev);
        from = prev;
        low = high = last;
      }
      low = Math.min(low, y);
      high = Math.max(high, y);
      last = y;
    }
    span(1);
    travel += length;
  }
}

export function obstacles(
  sites: readonly PlacedBuildingData[],
  lines: readonly SiteLine[] = [],
  ground?: Ground,
  expanded?: (id: string) => boolean | number
): Obstacle[] {
  const result: Obstacle[] = [];
  for (const site of sites) addStructure(result, site, expanded?.(site.id));
  if (lines.length) {
    const endpoints = new Map(sites.map((s) => [s.id, s]));
    const decks = lines.some(explicitConveyor)
      ? conveyorLayouts(sites, lines, { ground, expanded })
      : undefined;
    for (const line of lines) {
      const deck = decks?.get(line.id);
      if (deck?.feet) {
        const id = 'utility:' + line.id;
        for (let i = 1; i < deck.path.length; i++) {
          const a = deck.path[i - 1],
            b = deck.path[i];
          result.push({
            id,
            x: (a.x + b.x) / 2,
            z: (a.z + b.z) / 2,
            yaw: Math.atan2(b.x - a.x, b.z - a.z),
            halfX: runClearance.belt,
            halfZ: Math.hypot(b.x - a.x, b.z - a.z) / 2 + runClearance.belt,
            bottom: Math.min(a.y, b.y) - 0.19,
            top: Math.max(a.y, b.y) + 0.55,
          });
        }
        for (const p of deck.feet)
          result.push({
            id,
            x: p.x,
            z: p.z,
            yaw: 0,
            halfX: 0.116,
            halfZ: 0.116,
            bottom: p.ground,
            top: p.y,
          });
        continue;
      }
      const a = endpoints.get(line.from),
        b = endpoints.get(line.to);
      if (a && b) utility(result, line, a, b, ground);
    }
  }
  return result;
}

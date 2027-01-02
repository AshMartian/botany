import type { Point2, WorldPoint } from '../machines/Spatial';
import { roundedPath, runs } from './RunPath';

export interface PipeSurvey {
  kind: string;
  bends: Array<Point2 & { y?: number }>;
}
export const raisedPipe = (line: PipeSurvey) =>
  line.kind === 'pipe' && line.bends.some((p) => p.y !== undefined);
export function pipeAnchors(
  line: PipeSurvey,
  start: WorldPoint,
  end: WorldPoint,
  ground?: (x: number, z: number) => number | undefined
): WorldPoint[] {
  const base = start.y + runs.pipe.rise;
  return [
    { ...start, y: base },
    ...line.bends.map((p) => {
      const x = start.x + p.x,
        z = start.z + p.z;
      return {
        x,
        z,
        y: p.y === undefined ? (ground?.(x, z) ?? start.y) + runs.pipe.rise : base + p.y,
      };
    }),
    { ...end, y: end.y + runs.pipe.rise },
  ];
}
export function pipeCurve(points: WorldPoint[]): WorldPoint[] {
  return roundedPath(points, 0.78, 0.18, (p, a, b, c, before, after, t) => ({
    ...p,
    y: (b.y + (a.y - b.y) * before) * (1 - t) + (b.y + (c.y - b.y) * after) * t,
  }));
}
export const spatialDistance = (a: WorldPoint, b: WorldPoint) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

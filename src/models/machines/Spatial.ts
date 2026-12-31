import {
  projectTerrain,
  unprojectTerrain,
  chartAt,
  normalizeGeographic,
  type TerrainChart,
} from '@/models/terrain/PlanetTopology';
/** Serializable coordinates used by resource fields, mobile jobs and render adapters. */
export interface Point2 {
  chart?: TerrainChart;
  x: number;
  z: number;
}
export interface WorldPoint extends Point2 {
  y: number;
}
export interface SpatialSite {
  position: WorldPoint;
  globalPosition?: WorldPoint;
}
export interface ResourceFrame {
  version: 1;
  origin: Point2;
}
export interface SpatialContext {
  engineOrigin: Point2;
  resourceFrame: ResourceFrame;
}
export function worldPosition(site: SpatialSite, engineOrigin: Point2): WorldPoint {
  if (site.globalPosition) return { ...site.globalPosition };
  if (engineOrigin.chart) {
    const origin = projectTerrain(engineOrigin, engineOrigin.chart);
    const p = unprojectTerrain(
      { x: origin.x + site.position.x, z: origin.z + site.position.z },
      engineOrigin.chart
    );
    return { ...p, y: site.position.y };
  }
  return {
    x: site.position.x + engineOrigin.x,
    y: site.position.y,
    z: site.position.z + engineOrigin.z,
  };
}
export function localPosition(point: WorldPoint, engineOrigin: Point2): WorldPoint {
  // Raster coordinates are a metric legacy chart, including its old polar rows.
  // Collapsing their longitude through geographic pole normalization would make
  // distant depots share one point before their registered cap migration.
  if (engineOrigin.chart === 'raster') {
    let x = point.x - engineOrigin.x;
    x -= Math.round(x / 18432) * 18432;
    return { x, y: point.y, z: point.z - engineOrigin.z };
  }
  if (engineOrigin.chart) {
    const p = projectTerrain(point, engineOrigin.chart),
      origin = projectTerrain(engineOrigin, engineOrigin.chart);
    return { x: p.x - origin.x, y: point.y, z: p.z - origin.z };
  }
  return { x: point.x - engineOrigin.x, y: point.y, z: point.z - engineOrigin.z };
}
export function resourcePosition(point: Point2, context: SpatialContext): Point2 {
  if (context.engineOrigin.chart) {
    const world = worldPosition(
        { position: { x: point.x, y: 0, z: point.z } },
        context.engineOrigin
      ),
      chart = chartAt(context.resourceFrame.origin);
    const p = projectTerrain(world, chart),
      origin = projectTerrain(context.resourceFrame.origin, chart);
    if (chart === 'raster') p.x += Math.round((origin.x - p.x) / 18432) * 18432;
    return { x: p.x - origin.x, z: p.z - origin.z };
  }
  return {
    x: point.x + context.engineOrigin.x - context.resourceFrame.origin.x,
    z: point.z + context.engineOrigin.z - context.resourceFrame.origin.z,
  };
}
/** Inverse resource chart transform for native survey geometry; no ledger writes. */
export function resourceToLocal(point: Point2, context: SpatialContext): Point2 {
  if (context.engineOrigin.chart) {
    const chart = chartAt(context.resourceFrame.origin),
      origin = projectTerrain(context.resourceFrame.origin, chart),
      geographic = unprojectTerrain({ x: origin.x + point.x, z: origin.z + point.z }, chart),
      local = localPosition({ ...geographic, y: 0 }, context.engineOrigin);
    return { x: local.x, z: local.z };
  }
  return {
    x: point.x + context.resourceFrame.origin.x - context.engineOrigin.x,
    z: point.z + context.resourceFrame.origin.z - context.engineOrigin.z,
  };
}
export function worldDistance(a: Point2, b: Point2, origin: Point2): number {
  if (!origin.chart) return Math.hypot(a.x - b.x, a.z - b.z);
  const p = localPosition({ x: a.x, y: 0, z: a.z }, origin),
    q = localPosition({ x: b.x, y: 0, z: b.z }, origin);
  let dx = p.x - q.x;
  if (origin.chart === 'raster') dx -= Math.round(dx / 18432) * 18432;
  return Math.hypot(dx, p.z - q.z);
}
/** Static/offscreen networks use one native regional metric for each pair.
 * Player-local queries continue to use worldDistance in the active chart. */
export function regionalDistance(a: Point2, b: Point2, origin: Point2): number {
  if (!origin.chart) return worldDistance(a, b, origin);
  const first = normalizeGeographic(a),
    second = normalizeGeographic(b);
  const chart = chartAt({ x: first.x, z: (first.z + second.z) / 2 });
  const delta = localPosition({ ...second, y: 0 }, { ...first, chart });
  return Math.hypot(delta.x, delta.z);
}
export function finitePoint(point: unknown): point is Point2 {
  const p = point as Point2;
  return !!p && Number.isFinite(p.x) && Number.isFinite(p.z);
}

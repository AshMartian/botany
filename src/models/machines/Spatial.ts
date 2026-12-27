/** Serializable coordinates used by resource fields, mobile jobs and render adapters. */
export interface Point2 {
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
  return site.globalPosition
    ? { ...site.globalPosition }
    : {
        x: site.position.x + engineOrigin.x,
        y: site.position.y,
        z: site.position.z + engineOrigin.z,
      };
}
export function localPosition(point: WorldPoint, engineOrigin: Point2): WorldPoint {
  return { x: point.x - engineOrigin.x, y: point.y, z: point.z - engineOrigin.z };
}
export function resourcePosition(point: Point2, context: SpatialContext): Point2 {
  return {
    x: point.x + context.engineOrigin.x - context.resourceFrame.origin.x,
    z: point.z + context.engineOrigin.z - context.resourceFrame.origin.z,
  };
}
export function finitePoint(point: unknown): point is Point2 {
  const p = point as Point2;
  return !!p && Number.isFinite(p.x) && Number.isFinite(p.z);
}

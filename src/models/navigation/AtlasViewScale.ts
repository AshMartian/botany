import { clampPoint, type MapPoint } from './AtlasCoordinates';
import WorldManager from '@/models/terrain/WorldManager';

export interface AtlasView {
  point: MapPoint;
  span: number;
}
export const GLOBE_RADIUS = 2.5;
export const ATLAS_POLE_LIMIT = 1e-6;
/** Keep both renderers on the same nonsingular center, including polar landing sites. */
export function atlasViewCenter(point: MapPoint): MapPoint {
  const p = clampPoint(point);
  const inset = (ATLAS_POLE_LIMIT * WorldManager.WORLD_HEIGHT) / Math.PI;
  return { x: p.x, z: Math.max(inset, Math.min(WorldManager.WORLD_HEIGHT - inset, p.z)) };
}
const UNITS_PER_RADIAN = WorldManager.WORLD_WIDTH / (Math.PI * 2);
const UNITS_PER_GLOBE_UNIT = UNITS_PER_RADIAN / GLOBE_RADIUS;
function halfWidthTangent(verticalFov: number, aspect: number): number {
  if (
    !Number.isFinite(verticalFov) ||
    verticalFov <= 0 ||
    verticalFov >= Math.PI ||
    !Number.isFinite(aspect) ||
    aspect <= 0
  )
    throw new Error('Invalid atlas camera projection');
  return Math.tan(verticalFov / 2) * aspect;
}
/** True sphere-edge footprint plus the tangent width matching pixel scale at the view center. */
export function globeFootprint(
  radius: number,
  verticalFov: number,
  aspect: number
): { span: number; edgeSpan: number; limbClamped: boolean } {
  if (!Number.isFinite(radius) || radius <= GLOBE_RADIUS)
    throw new Error('Atlas camera must be above the globe');
  const tangent = halfWidthTangent(verticalFov, aspect);
  const theta = Math.atan(tangent);
  const sine = Math.sin(theta),
    cosine = Math.cos(theta);
  const discriminant = GLOBE_RADIUS ** 2 - radius ** 2 * sine ** 2;
  const limbClamped = discriminant < 0;
  let edgeAngle: number;
  if (limbClamped) edgeAngle = Math.acos(GLOBE_RADIUS / radius);
  else {
    const distance = radius * cosine - Math.sqrt(discriminant);
    edgeAngle = Math.atan2(distance * sine, radius - distance * cosine);
  }
  return {
    span: 2 * (radius - GLOBE_RADIUS) * tangent * UNITS_PER_GLOBE_UNIT,
    edgeSpan: 2 * edgeAngle * UNITS_PER_RADIAN,
    limbClamped,
  };
}
/** Inverse of the tangent footprint; use the actual outgoing survey span on return. */
export function globeRadiusForSpan(span: number, verticalFov: number, aspect: number): number {
  if (!Number.isFinite(span) || span <= 0) throw new Error('Atlas span must be positive');
  return GLOBE_RADIUS + span / (2 * halfWidthTangent(verticalFov, aspect) * UNITS_PER_GLOBE_UNIT);
}
export function latitudeScale(point: MapPoint): number {
  return Math.max(
    ATLAS_POLE_LIMIT,
    Math.sin(
      (Math.max(0, Math.min(WorldManager.WORLD_HEIGHT, point.z)) / WorldManager.WORLD_HEIGHT) *
        Math.PI
    )
  );
}

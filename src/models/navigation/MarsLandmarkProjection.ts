import { PLANET_HEIGHT, PLANET_WIDTH } from '../terrain/PlanetTopology';
import { landmarkPoint, type MarsLandmark } from './MarsLandmarks';

// Spherical presentation scale, not a terrain-height or sea-level datum.
// NASA/NSSDC Mars Fact Sheet: volumetric mean radius 3389.5 km.
export const MARS_MEAN_RADIUS_KM = 3389.5;
export const MARS_CIRCUMFERENCE_KM = Math.PI * 2 * MARS_MEAN_RADIUS_KM;
export interface LabelVector {
  x: number;
  y: number;
  z: number;
}
export interface GlobeAnnotationFrame {
  matrix: ArrayLike<number>;
  camera: LabelVector;
  radius: number;
  relief?: { width: number; height: number; heights: ArrayLike<number> } | null;
}
export type MarsAnnotationFrame =
  | { kind: 'globe'; globe: GlobeAnnotationFrame; opacity: number }
  | {
      kind: 'surface';
      center: { x: number; z: number };
      span: number;
      latitudeScale: number;
      opacity: number;
    };
export interface PreparedMarsLandmark {
  feature: MarsLandmark;
  point: { x: number; z: number };
  normal: LabelVector;
}
export function prepareMarsLandmark(feature: MarsLandmark): PreparedMarsLandmark {
  const point = landmarkPoint(feature);
  const lon = (point.x / PLANET_WIDTH) * Math.PI * 2,
    lat = (feature.latitude * Math.PI) / 180;
  return {
    feature,
    point,
    normal: {
      x: Math.cos(lat) * Math.cos(lon),
      y: Math.sin(lat),
      z: -Math.cos(lat) * Math.sin(lon),
    },
  };
}
export function projectGlobePoint(
  normal: LabelVector,
  frame: GlobeAnnotationFrame,
  width: number,
  height: number,
  point?: { x: number; z: number }
) {
  const { matrix: m, camera: c } = frame;
  let r = frame.radius;
  if (point && frame.relief) {
    const grid = frame.relief;
    const col = Math.min(grid.width - 1, Math.floor((point.x / PLANET_WIDTH) * grid.width));
    const row = Math.min(grid.height - 1, Math.floor((point.z / PLANET_HEIGHT) * grid.height));
    const h = grid.heights[row * grid.width + col];
    if (Number.isFinite(h)) r += Math.max(0, Math.min(1, h / 512)) * 0.12;
  }
  const facing = normal.x * c.x + normal.y * c.y + normal.z * c.z - r;
  if (facing <= 0) return null;
  const x = normal.x * r,
    y = normal.y * r,
    z = normal.z * r;
  const w = x * m[3] + y * m[7] + z * m[11] + m[15];
  if (!(w > 1e-9)) return null;
  const nx = (x * m[0] + y * m[4] + z * m[8] + m[12]) / w;
  const ny = (x * m[1] + y * m[5] + z * m[9] + m[13]) / w;
  const horizon = Math.max(
    0,
    Math.min(1, facing / Math.max(1e-9, Math.hypot(c.x, c.y, c.z) - r) / 0.16)
  );
  return {
    x: ((nx + 1) * width) / 2,
    y: ((1 - ny) * height) / 2,
    w,
    horizonAlpha: horizon * horizon * (3 - 2 * horizon),
  };
}
export function projectMarsLandmark(
  prepared: PreparedMarsLandmark,
  frame: MarsAnnotationFrame,
  width: number,
  height: number
) {
  const { feature, point, normal } = prepared;
  if (!(width > 0 && height > 0 && frame.opacity > 0)) return null;
  if (frame.kind === 'globe') {
    const p = projectGlobePoint(normal, frame.globe, width, height, point);
    if (!p) return null;
    // Perspective scale of a local diameter. It controls label hierarchy only;
    // the centre is projected through the actual camera's view/projection matrix.
    const diameter = (feature.diameterKm / MARS_MEAN_RADIUS_KM) * frame.globe.radius;
    const m = frame.globe.matrix;
    const verticalScale = Math.hypot(m[1], m[5], m[9]);
    const diameterPixels = (((diameter * verticalScale) / p.w) * height) / 2;
    return {
      id: feature.id,
      name: feature.name,
      x: p.x,
      y: p.y,
      diameterPixels,
      horizonAlpha: p.horizonAlpha * frame.opacity,
    };
  }
  if (!(frame.span > 0 && frame.latitudeScale > 0)) return null;
  const dx =
    ((((point.x - frame.center.x + PLANET_WIDTH / 2) % PLANET_WIDTH) + PLANET_WIDTH) %
      PLANET_WIDTH) -
    PLANET_WIDTH / 2;
  return {
    id: feature.id,
    name: feature.name,
    x: width / 2 + ((dx * frame.latitudeScale) / frame.span) * width,
    y: height / 2 + ((point.z - frame.center.z) / frame.span) * width,
    diameterPixels:
      (((feature.diameterKm / MARS_CIRCUMFERENCE_KM) * PLANET_WIDTH) / frame.span) * width,
    horizonAlpha: frame.opacity,
  };
}

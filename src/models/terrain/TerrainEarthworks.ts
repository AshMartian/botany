import { foundationDistance, type FoundationFootprint } from '../building/FoundationFootprint';
export interface FlattenFootprint {
  footprint: FoundationFootprint;
  yaw: number;
}
export interface FlattenVertexDelta {
  x: number;
  z: number;
  vertexIndex: number;
  delta: number;
}

export interface EarthworksPlan {
  targetHeight: number;
  fillVolume: number;
  cutVolume: number;
  netVolume: number;
  regolithNeeded: number;
  regolithYield: number;
  vertexDeltas: FlattenVertexDelta[];
}

export interface ComputeFlattenPlanParams {
  positions: ArrayLike<number>;
  resolution: number;
  chunkSize: number;
  centerLocalX: number;
  centerLocalZ: number;
  targetHeight: number;
  innerRadius: number;
  blendRadius: number;
  unitsPerRegolith?: number;
  minDeltaThreshold?: number;
  footprint?: FlattenFootprint;
}

export const DEFAULT_UNITS_PER_REGOLITH = 4.0;
export const DEFAULT_MIN_DELTA_THRESHOLD = 0.02;

/**
 * Converts accumulated fill/cut volumes into net volume and integer Regolith cost or yield.
 */
export function computeRegolithBalance(
  fillVolume: number,
  cutVolume: number,
  unitsPerRegolith = DEFAULT_UNITS_PER_REGOLITH
): { netVolume: number; regolithNeeded: number; regolithYield: number } {
  const safeUnits = Math.max(0.001, unitsPerRegolith);
  const netVolume = fillVolume - cutVolume;
  let regolithNeeded = 0;
  let regolithYield = 0;

  if (netVolume > 0.5) {
    regolithNeeded = Math.ceil(netVolume / safeUnits);
  } else if (netVolume < -0.5) {
    regolithYield = Math.floor(Math.abs(netVolume) / safeUnits);
  }

  return { netVolume, regolithNeeded, regolithYield };
}

/**
 * Computes per-vertex height deltas, cut/fill volumes, and Regolith cost/yield
 * for flattening a circular building pad with a smoothstep blend skirt.
 */
export function computeFlattenPlan(params: ComputeFlattenPlanParams): EarthworksPlan {
  const {
    positions,
    resolution,
    chunkSize,
    centerLocalX,
    centerLocalZ,
    targetHeight,
    innerRadius,
    blendRadius,
    unitsPerRegolith = DEFAULT_UNITS_PER_REGOLITH,
    minDeltaThreshold = DEFAULT_MIN_DELTA_THRESHOLD,
  } = params;

  if (resolution <= 1 || chunkSize <= 0 || blendRadius <= 0) {
    return {
      targetHeight,
      fillVolume: 0,
      cutVolume: 0,
      netVolume: 0,
      regolithNeeded: 0,
      regolithYield: 0,
      vertexDeltas: [],
    };
  }

  const spacing = chunkSize / (resolution - 1);
  const minX = Math.max(0, Math.floor((centerLocalX - blendRadius) / spacing));
  const maxX = Math.min(resolution - 1, Math.ceil((centerLocalX + blendRadius) / spacing));
  const minZ = Math.max(0, Math.floor((centerLocalZ - blendRadius) / spacing));
  const maxZ = Math.min(resolution - 1, Math.ceil((centerLocalZ + blendRadius) / spacing));

  const blendSpan = Math.max(0.001, blendRadius - innerRadius);
  const vertexDeltas: FlattenVertexDelta[] = [];
  let fillVolume = 0;
  let cutVolume = 0;

  for (let z = minZ; z <= maxZ; z++) {
    const dz = z * spacing - centerLocalZ;
    for (let x = minX; x <= maxX; x++) {
      const dx = x * spacing - centerLocalX;
      const shapeDistance = params.footprint
        ? foundationDistance(params.footprint.footprint, dx, dz, params.footprint.yaw)
        : undefined;
      const dist = shapeDistance === undefined ? Math.hypot(dx, dz) : innerRadius + shapeDistance;
      if (dist > blendRadius) continue;

      let weight: number;
      if (dist <= innerRadius) {
        weight = 1;
      } else {
        const t = Math.max(0, Math.min(1, 1 - (dist - innerRadius) / blendSpan));
        weight = t * t * (3 - 2 * t);
      }

      const vertexIndex = z * resolution + x;
      const posIndex = vertexIndex * 3 + 1;
      if (posIndex < 0 || posIndex >= positions.length) continue;

      const currentY = positions[posIndex];
      const delta = (targetHeight - currentY) * weight;
      if (Math.abs(delta) < minDeltaThreshold) continue;

      if (delta > 0) {
        fillVolume += delta;
      } else {
        cutVolume += -delta;
      }

      vertexDeltas.push({ x, z, vertexIndex, delta });
    }
  }

  const { netVolume, regolithNeeded, regolithYield } = computeRegolithBalance(
    fillVolume,
    cutVolume,
    unitsPerRegolith
  );

  return {
    targetHeight,
    fillVolume,
    cutVolume,
    netVolume,
    regolithNeeded,
    regolithYield,
    vertexDeltas,
  };
}

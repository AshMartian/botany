import {
  foundationDistance,
  foundationRadius,
  type FoundationFootprint,
} from '../building/FoundationFootprint';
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
  blocked?: 'loading' | 'foundation' | 'excavation';
  fillVolume: number;
  cutVolume: number;
  netVolume: number;
  regolithNeeded: number;
  regolithYield: number;
  vertexDeltas: FlattenVertexDelta[];
}

export function flatteningBlockMessage(blocked: EarthworksPlan['blocked']): string {
  if (blocked === 'loading') return 'Ground loading · wait for the floor border.';
  if (blocked === 'foundation')
    return 'Leave clear ground around the structure before leveling its border.';
  if (blocked === 'excavation')
    return 'Existing excavation reaches the floor border. Move the structure.';
  return '';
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
  /** Flat support beyond the physical outline, in metres. */
  supportMargin?: number;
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
    supportMargin = 0,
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
  const flatRadius = innerRadius + supportMargin;
  const outerRadius = blendRadius + supportMargin;
  const boundsRadius = Math.max(
    outerRadius,
    params.footprint
      ? foundationRadius(params.footprint.footprint) +
          supportMargin +
          Math.max(0, blendRadius - innerRadius)
      : 0
  );
  const minX = Math.max(0, Math.floor((centerLocalX - boundsRadius) / spacing));
  const maxX = Math.min(resolution - 1, Math.ceil((centerLocalX + boundsRadius) / spacing));
  const minZ = Math.max(0, Math.floor((centerLocalZ - boundsRadius) / spacing));
  const maxZ = Math.min(resolution - 1, Math.ceil((centerLocalZ + boundsRadius) / spacing));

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
      if (dist > outerRadius) continue;

      let weight: number;
      if (dist <= flatRadius) {
        weight = 1;
      } else {
        const t = Math.max(0, Math.min(1, 1 - (dist - flatRadius) / blendSpan));
        weight = t * t * (3 - 2 * t);
      }

      const vertexIndex = z * resolution + x;
      const posIndex = vertexIndex * 3 + 1;
      if (posIndex < 0 || posIndex >= positions.length) continue;

      const currentY = positions[posIndex];
      const delta = (targetHeight - currentY) * weight;
      if (delta === 0 || (weight < 1 && Math.abs(delta) < minDeltaThreshold)) continue;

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

/** A shovel pit at the cursor should be filled to its lip, not turn the
 * whole site into a crater. Ignore a slope, a cliff or a partially loaded rim. */
export function shallowPitGrade(
  center: { x: number; y: number; z: number },
  radius: number,
  sample: (x: number, z: number) => number | undefined
): number {
  const rim: number[] = [];
  const reach = Math.min(3, Math.max(1.5, radius));
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4;
    const y = sample(center.x + reach * Math.sin(angle), center.z + reach * Math.cos(angle));
    if (y === undefined || !Number.isFinite(y)) return center.y;
    rim.push(y);
  }
  rim.sort((a, b) => a - b);
  const grade = (rim[3] + rim[4]) / 2;
  return rim[1] >= center.y + 0.2 && rim[6] - rim[1] <= 0.6 && grade - center.y <= 2.5
    ? grade
    : center.y;
}

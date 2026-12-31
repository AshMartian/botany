export interface HeightSampleResult {
  y: number;
  chunkId: string;
}

export interface RayMarchParams {
  origin: { x: number; y: number; z: number };
  direction: { x: number; y: number; z: number };
  maxDistance: number;
  stepSize?: number;
  refineSteps?: number;
  sampleHeight: (x: number, z: number) => HeightSampleResult | null;
}

export interface RayMarchHit {
  x: number;
  y: number;
  z: number;
  distance: number;
  chunkId: string;
}

/**
 * O(1) bilinear height interpolation over a terrain chunk's main grid vertices
 * (`0 .. resolution * resolution - 1`), ignoring any appended perimeter skirt vertices.
 * Set stride to 1 for a compact heights array. Mesh positions use XYZ triples.
 * Returns `null` if `(localX, localZ)` lies outside `[0, chunkSize]` or inputs are invalid.
 */
export function sampleGridHeightBilinear(
  positions: ArrayLike<number>,
  resolution: number,
  chunkSize: number,
  localX: number,
  localZ: number,
  stride: 1 | 3 = 3
): number | null {
  if (
    resolution < 2 ||
    chunkSize <= 0 ||
    !Number.isFinite(localX) ||
    !Number.isFinite(localZ) ||
    localX < 0 ||
    localX > chunkSize ||
    localZ < 0 ||
    localZ > chunkSize
  ) {
    return null;
  }

  const requiredLength = resolution * resolution * stride;
  if (positions.length < requiredLength) {
    return null;
  }

  const maxIndex = resolution - 1;
  const gx = (localX / chunkSize) * maxIndex;
  const gz = (localZ / chunkSize) * maxIndex;

  const x0 = Math.min(Math.floor(gx), resolution - 2);
  const z0 = Math.min(Math.floor(gz), resolution - 2);
  const x1 = x0 + 1;
  const z1 = z0 + 1;

  const fx = gx - x0;
  const fz = gz - z0;

  const row0 = z0 * resolution;
  const row1 = z1 * resolution;

  const offset = stride === 3 ? 1 : 0;
  const h00 = positions[(row0 + x0) * stride + offset];
  const h10 = positions[(row0 + x1) * stride + offset];
  const h01 = positions[(row1 + x0) * stride + offset];
  const h11 = positions[(row1 + x1) * stride + offset];

  const h0 = h00 + (h10 - h00) * fx;
  const h1 = h01 + (h11 - h01) * fx;
  const height = h0 + (h1 - h0) * fz;

  return Number.isFinite(height) ? height : null;
}

export function sampleGridHeightTriangle(
  positions: ArrayLike<number>,
  resolution: number,
  chunkSize: number,
  localX: number,
  localZ: number
): number | null {
  return sampleGridHeight(positions, resolution, chunkSize, localX, localZ, true);
}

function sampleGridHeight(
  positions: ArrayLike<number>,
  resolution: number,
  chunkSize: number,
  localX: number,
  localZ: number,
  triangles: boolean
): number | null {
  if (
    resolution < 2 ||
    chunkSize <= 0 ||
    !Number.isFinite(localX) ||
    !Number.isFinite(localZ) ||
    localX < 0 ||
    localX > chunkSize ||
    localZ < 0 ||
    localZ > chunkSize
  ) {
    return null;
  }

  const requiredLength = resolution * resolution * 3;
  if (positions.length < requiredLength) {
    return null;
  }

  const maxIndex = resolution - 1;
  const gx = (localX / chunkSize) * maxIndex;
  const gz = (localZ / chunkSize) * maxIndex;

  const x0 = Math.min(Math.floor(gx), resolution - 2);
  const z0 = Math.min(Math.floor(gz), resolution - 2);
  const x1 = x0 + 1;
  const z1 = z0 + 1;

  const fx = gx - x0;
  const fz = gz - z0;

  const row0 = z0 * resolution;
  const row1 = z1 * resolution;

  const h00 = positions[(row0 + x0) * 3 + 1];
  const h10 = positions[(row0 + x1) * 3 + 1];
  const h01 = positions[(row1 + x0) * 3 + 1];
  const h11 = positions[(row1 + x1) * 3 + 1];

  // HeightmapParser emits (00,10,11), then (00,11,01). A bilinear
  // saddle is not the visible mesh plane between those vertices.
  let height: number;
  if (triangles) {
    height =
      fx >= fz
        ? h00 + (h10 - h00) * fx + (h11 - h10) * fz
        : h00 + (h11 - h01) * fx + (h01 - h00) * fz;
  } else {
    const h0 = h00 + (h10 - h00) * fx;
    const h1 = h01 + (h11 - h01) * fx;
    height = h0 + (h1 - h0) * fz;
  }

  return Number.isFinite(height) ? height : null;
}

/**
 * Marches along a ray in fixed `stepSize` increments until `rayY <= groundY`,
 * then performs `refineSteps` binary-search iterations to pinpoint the heightfield
 * intersection with zero triangle iteration.
 */
export function rayMarchHeightfield(params: RayMarchParams): RayMarchHit | null {
  const { origin, direction, maxDistance, sampleHeight } = params;
  const stepSize = params.stepSize ?? 0.8;
  const refineSteps = params.refineSteps ?? 6;

  if (
    !Number.isFinite(maxDistance) ||
    maxDistance <= 0 ||
    !Number.isFinite(stepSize) ||
    stepSize <= 0
  ) {
    return null;
  }

  const dirLen = Math.hypot(direction.x, direction.y, direction.z);
  if (!Number.isFinite(dirLen) || dirLen <= 1e-8) {
    return null;
  }

  const dx = direction.x / dirLen;
  const dy = direction.y / dirLen;
  const dz = direction.z / dirLen;

  // Check ray origin directly in case it starts at or below the heightfield
  const originSample = sampleHeight(origin.x, origin.z);
  if (originSample !== null && origin.y <= originSample.y) {
    return {
      x: origin.x,
      y: originSample.y,
      z: origin.z,
      distance: 0,
      chunkId: originSample.chunkId,
    };
  }

  let prevT = 0;
  let t = Math.min(stepSize, maxDistance);

  for (;;) {
    const px = origin.x + dx * t;
    const py = origin.y + dy * t;
    const pz = origin.z + dz * t;

    const sample = sampleHeight(px, pz);
    if (sample !== null && py <= sample.y) {
      let lo = prevT;
      let hi = t;
      let bestSample = sample;

      for (let i = 0; i < refineSteps; i++) {
        const mid = (lo + hi) * 0.5;
        const mx = origin.x + dx * mid;
        const my = origin.y + dy * mid;
        const mz = origin.z + dz * mid;
        const midSample = sampleHeight(mx, mz);

        if (midSample !== null && my <= midSample.y) {
          hi = mid;
          bestSample = midSample;
        } else {
          lo = mid;
        }
      }

      const hitT = (lo + hi) * 0.5;
      const hitX = origin.x + dx * hitT;
      const hitZ = origin.z + dz * hitT;
      const finalSample = sampleHeight(hitX, hitZ) ?? bestSample;

      return {
        x: hitX,
        y: finalSample.y,
        z: hitZ,
        distance: hitT,
        chunkId: finalSample.chunkId,
      };
    }

    if (t >= maxDistance) {
      return null;
    }

    prevT = t;
    t = Math.min(t + stepSize, maxDistance);
  }
}

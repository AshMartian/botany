import { generateRegolithAsync, REGOLITH_SIZE } from './Regolith';
import { filteredDustMantle, type PolarPoint } from './PolarBiome';

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Exact biome block used by the existing3D shader; factoring does not alter its formula. */
export const TERRAIN_BIOME_GLSL = `          float tb_rockyW = smoothstep(0.22, 0.55, tb_slope);
          float tb_steepW = smoothstep(0.08, 0.28, tb_slope) * (1.0 - tb_rockyW);
          float tb_snowW = smoothstep(0.72, 0.94, tb_normHeight) * (1.0 - tb_rockyW);
          float tb_grit = smoothstep(0.045, 0.30, tb_drift + (tb_grain.b - 0.5) * 0.28
            + (tb_normHeight - 0.42) * 0.25 + tb_slope);
          float tb_bumpyW = (0.1 + 0.82 * tb_grit) * max(0.0, 1.0 - tb_snowW - tb_rockyW - tb_steepW);
          float tb_flatW = max(0.0, 1.0 - (tb_snowW + tb_rockyW + tb_steepW + tb_bumpyW));`;
export function terrainBiomeWeights(
  height: number,
  slope: number,
  drift: number,
  grain: number,
  out: Float64Array = new Float64Array(5)
): Float64Array {
  const h = clamp(height / 512) + drift * 0.09;
  const rocky = smooth(0.22, 0.55, slope),
    steep = smooth(0.08, 0.28, slope) * (1 - rocky),
    snow = smooth(0.72, 0.94, h) * (1 - rocky);
  const grit = smooth(0.045, 0.3, drift + (grain - 0.5) * 0.28 + (h - 0.42) * 0.25 + slope);
  const bumpy = (0.1 + 0.82 * grit) * Math.max(0, 1 - snow - rocky - steep),
    flat = Math.max(0, 1 - snow - rocky - steep - bumpy);
  const total = Math.max(snow + rocky + steep + bumpy + flat, 0.0001);
  out[0] = flat / total;
  out[1] = bumpy / total;
  out[2] = steep / total;
  out[3] = rocky / total;
  out[4] = snow / total;
  return out;
}

/** Golden final1×1 mip of the unchanged mars-regolith-v1 packed B channel. */
export const TERRAIN_REGOLITH_MEAN = 142 / 255;
export const TERRAIN_STYLE_CACHE_MAX_BYTES = 87381;
export const TERRAIN_STYLE_SCRATCH_MAX_BYTES = REGOLITH_SIZE * REGOLITH_SIZE * 9;
let levels: Uint8Array[] | null = null,
  pending: Promise<void> | null = null,
  scratchBytes = 0,
  generating = false;
let generations = 0;
export function terrainStyleDiagnostics() {
  return {
    styleCacheBytes: levels?.reduce((n, a) => n + a.byteLength, 0) ?? 0,
    styleCacheMaxBytes: TERRAIN_STYLE_CACHE_MAX_BYTES,
    styleScratchBytes: scratchBytes,
    styleScratchMaxBytes: TERRAIN_STYLE_SCRATCH_MAX_BYTES,
    styleGenerating: generating,
    styleGenerations: generations,
    styleGrainMeanByte: levels?.[8][0] ?? 142,
  };
}
export async function prepareTerrainStyle(
  yieldControl: () => Promise<void>,
  cancelled: () => boolean = () => false
): Promise<void> {
  if (cancelled()) throw new DOMException('Map work cancelled', 'AbortError');
  const joined = !!pending;
  if (!levels && !pending) {
    generating = true;
    pending = (async () => {
      scratchBytes = TERRAIN_STYLE_SCRATCH_MAX_BYTES;
      generations++;
      await yieldControl();
      const packed = await generateRegolithAsync(yieldControl, cancelled);
      const result: Uint8Array[] = [new Uint8Array(REGOLITH_SIZE * REGOLITH_SIZE)];
      for (let row = 0; row < REGOLITH_SIZE; row++) {
        for (let col = 0; col < REGOLITH_SIZE; col++) {
          const i = row * REGOLITH_SIZE + col;
          result[0][i] = packed[i * 4 + 2];
        }
        if ((row & 15) === 15) {
          if (cancelled()) throw new DOMException('Map work cancelled', 'AbortError');
          await yieldControl();
        }
      }
      for (let size = REGOLITH_SIZE; size > 1; size /= 2) {
        const source = result[result.length - 1],
          n = size / 2,
          next = new Uint8Array(n * n);
        for (let z = 0; z < n; z++)
          for (let x = 0; x < n; x++) {
            const i = z * 2 * size + x * 2;
            next[z * n + x] = Math.round(
              (source[i] + source[i + 1] + source[i + size] + source[i + size + 1]) / 4
            );
          }
        result.push(next);
        if (cancelled()) throw new DOMException('Map work cancelled', 'AbortError');
        await yieldControl();
      }
      levels = result;
    })().finally(() => {
      scratchBytes = 0;
      generating = false;
      pending = null;
    });
  }
  if (pending) {
    try {
      await pending;
    } catch (error) {
      // A cancelled first consumer must not cancel another independent live consumer.
      if (joined && (error as Error).name === 'AbortError' && !cancelled())
        return prepareTerrainStyle(yieldControl, cancelled);
      throw error;
    }
  }
  if (cancelled()) throw new DOMException('Map work cancelled', 'AbortError');
}
function sampleMip(index: number, u: number, v: number): number {
  const data = levels?.[index];
  if (!data) return 0.5;
  const n = REGOLITH_SIZE / 2 ** index;
  const x = u * n - 0.5,
    z = v * n - 0.5,
    ix = Math.floor(x),
    iz = Math.floor(z),
    fx = x - ix,
    fz = z - iz;
  const x0 = ((ix % n) + n) % n,
    x1 = (x0 + 1) % n,
    z0 = ((iz % n) + n) % n,
    z1 = (z0 + 1) % n;
  return (
    ((data[z0 * n + x0] * (1 - fx) + data[z0 * n + x1] * fx) * (1 - fz) +
      (data[z1 * n + x0] * (1 - fx) + data[z1 * n + x1] * fx) * fz) /
    255
  );
}
/** One resident seeded texture; repeat/warp coordinates match tbRegolith's8m top-surface period. */
export function sampleRegolithGrain(point: PolarPoint, footprint: number, drift = 0): number {
  if (footprint >= 8 || !levels) return TERRAIN_REGOLITH_MEAN;
  const lod = Math.max(0, Math.min(8, Math.log2(Math.max(1, (footprint * REGOLITH_SIZE) / 8))));
  const u = (((point.x / 8 - 0.23 * drift) % 1) + 1) % 1,
    v = (((point.z / 8 + 0.36 * drift) % 1) + 1) % 1;
  const low = Math.floor(lod),
    fraction = lod - low;
  return sampleMip(low, u, v) * (1 - fraction) + sampleMip(Math.min(8, low + 1), u, v) * fraction;
}
export function sampleTerrainStyle(
  point: PolarPoint,
  footprint: number,
  out: Float64Array = new Float64Array(2)
): Float64Array {
  const drift = filteredDustMantle(point, footprint) - 0.5;
  out[0] = drift;
  out[1] = sampleRegolithGrain(point, footprint, drift);
  return out;
}

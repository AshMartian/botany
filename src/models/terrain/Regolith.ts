import alea from 'alea';
import { periodicNoise } from './WeatheredRock';

export const REGOLITH_SIZE = 256;

/**
 * Seamless packed texture. RG encodes surface gradients, B the grain colour and
 * A dielectric roughness. The same relief drives all three, once per scene.
 */
function* regolithSteps(seed: string): Generator<void, Uint8Array> {
  const rng = alea(seed);
  const n = REGOLITH_SIZE;
  const heights = new Float32Array(n * n);
  const data = new Uint8Array(n * n * 4);
  const wrap = (x: number, y: number) => (y & (n - 1)) * n + (x & (n - 1));
  // Isotropic grit also covers vertical surfaces. Only the shelter mask
  // in the terrain shader adds directional ripples on level dry sand.
  const drift = periodicNoise(alea(seed + '/drift'), 9);
  const grain = periodicNoise(alea(seed + '/grain'), 35);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = x / n,
        v = y / n;
      heights[y * n + x] = (rng() - 0.5) * 0.23 + 0.19 * drift(u, v) + 0.18 * grain(u, v);
    }
    if ((y & 3) === 3) yield;
  }
  // Wind-scoured gravel and darker contact rings, in pixel units.
  for (let i = 0; i < 1400; i++) {
    const cx = Math.floor(rng() * n),
      cy = Math.floor(rng() * n);
    const rx = 1.1 + 3.5 * rng() ** 4,
      ry = rx * (0.45 + rng() * 0.9);
    const reach = Math.ceil(Math.max(rx, ry) * 1.3);
    for (let y = -reach; y <= reach; y++)
      for (let x = -reach; x <= reach; x++) {
        const d = (x / rx) ** 2 + (y / ry) ** 2;
        if (d < 1.6) heights[wrap(cx + x, cy + y)] += d < 1 ? (1 - d) * rx * 0.38 : -0.15;
      }
    if ((i & 31) === 31) yield;
  }
  const byte = (v: number) => Math.round(Math.max(0, Math.min(255, v)));
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      data[4 * i] = byte(127.5 + (heights[wrap(x - 1, y)] - heights[wrap(x + 1, y)]) * 91);
      data[4 * i + 1] = byte(127.5 + (heights[wrap(x, y - 1)] - heights[wrap(x, y + 1)]) * 91);
      data[4 * i + 2] = byte(128 + heights[i] * 125);
      data[4 * i + 3] = byte(232 - heights[i] * 63 + (rng() - 0.5) * 24);
    }
    if ((y & 7) === 7) yield;
  }
  return data;
}

/** Synchronous scene initialization retains exactly the original seeded bytes. */
export function generateRegolith(seed = 'mars-regolith-v1'): Uint8Array {
  const steps = regolithSteps(seed);
  let next = steps.next();
  while (!next.done) next = steps.next();
  return next.value;
}

/** Same bake in bounded batches for a worker or the cancellable main-thread map fallback. */
export async function generateRegolithAsync(
  yieldControl: () => Promise<void>,
  cancelled: () => boolean = () => false,
  seed = 'mars-regolith-v1'
): Promise<Uint8Array> {
  const steps = regolithSteps(seed);
  try {
    for (;;) {
      if (cancelled()) throw new DOMException('Map work cancelled', 'AbortError');
      const next = steps.next();
      if (next.done) return next.value;
      await yieldControl();
    }
  } finally {
    steps.return(new Uint8Array());
  }
}

/**
 * Approximate ambient occlusion by the concavity of the two local cross
 * sections. A planar incline has zero occlusion. At an edge, use only the
 * shared axis, so both chunks agree without sampling skirts or neighbours.
 * Stored in spare splat B on mesh creation or edits, never in the save.
 */
export function bakeCavity(
  splat: Uint8Array,
  size: number,
  positions: Float32Array,
  resolution: number
): void {
  const scale = (resolution - 1) / (size - 1);
  for (let row = 0; row < size; row++) {
    const z = Math.round(row * scale);
    for (let col = 0; col < size; col++) {
      const x = Math.round(col * scale);
      const i = 3 * (z * resolution + x) + 1;
      const center = positions[i] * 2;
      const width = 6 * resolution;
      const dx = x >= 2 && x < resolution - 2 ? positions[i - 6] + positions[i + 6] - center : 0;
      const dz =
        z >= 2 && z < resolution - 2 ? positions[i - width] + positions[i + width] - center : 0;
      const rise = Math.max(0, dx) + Math.max(0, dz);
      splat[(row * size + col) * 4 + 2] = Math.round((255 * rise) / (rise + 2));
    }
  }
}

/** A cleared apron around each pad. Alpha is local shading, never saved.
 * Rebuild on placement/removal and sample both edges of the chunk grid.
 */
export function bakeAprons(
  splat: Uint8Array,
  size: number,
  span: number,
  sites: readonly { x: number; z: number; radius: number }[]
) {
  const step = span / (size - 1);
  for (let index = 3; index < splat.length; index += 4) splat[index] = 255;
  for (const { x, z, radius } of sites) {
    const reach = radius + 3.5;
    const x1 = Math.min(size - 1, Math.floor((x + reach) / step));
    const z1 = Math.min(size - 1, Math.floor((z + reach) / step));
    const x0 = Math.max(0, Math.ceil((x - reach) / step));
    for (let row = Math.max(0, Math.ceil((z - reach) / step)); row <= z1; row++) {
      for (let col = x0; col <= x1; col++) {
        // Footprint-relative drift, continuous across tile boundaries. The
        // lee side of each foundation collects more dust than the windward edge.
        const dx = col * step - x,
          dz = row * step - z;
        const edge = Math.hypot(dx, dz) - radius;
        const drift =
          (0.55 * Math.sin(dx * 1.6 + dz * 0.47) +
            0.39 * Math.sin(dz * 2.2 - dx * 0.51) +
            0.66 * Math.tanh(0.53 * dx + 0.22 * dz)) *
          Math.max(0, 1 - Math.abs(edge) / 3);
        const i = 4 * (row * size + col) + 3;
        splat[i] = Math.min(splat[i], Math.round((Math.max(0, edge + 3 - drift) * 255) / 6.5));
      }
    }
  }
}

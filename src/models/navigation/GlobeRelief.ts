import { fromGlobe } from './AtlasCoordinates';
import WorldManager from '@/models/terrain/WorldManager';

/** Bounded exaggerated relief, sampled from the same geographic elevation as the atlas. */
export function globeReliefPositions(
  base: ArrayLike<number>,
  heights: ArrayLike<number>,
  width: number,
  height: number,
  radius: number,
  amount = 0.12
): Float32Array {
  const out = Float32Array.from(base);
  if (width < 2 || height < 2 || heights.length < width * height) return out;
  for (let i = 0; i < out.length; i += 3) {
    const p = fromGlobe({ x: base[i], y: base[i + 1], z: base[i + 2] });
    const x = Math.min(width - 1, Math.floor((p.x / WorldManager.WORLD_WIDTH) * width));
    const z = Math.min(height - 1, Math.floor((p.z / WorldManager.WORLD_HEIGHT) * height));
    const h = heights[z * width + x];
    const displacement = Number.isFinite(h) ? Math.max(0, Math.min(1, h / 512)) * amount : 0;
    const scale = (radius + displacement) / Math.hypot(base[i], base[i + 1], base[i + 2]);
    out[i] = base[i] * scale;
    out[i + 1] = base[i + 1] * scale;
    out[i + 2] = base[i + 2] * scale;
  }
  return out;
}

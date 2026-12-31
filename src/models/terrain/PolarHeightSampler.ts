import { PLANET_WIDTH, PLANET_HEIGHT, normalizeGeographic } from './PlanetTopology';
import { createNoise3D } from 'simplex-noise';
import alea from 'alea';
const noise = createNoise3D(alea('mars-cap-height-v1'));
export interface HeightRaster {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}
const poleMeans = new WeakMap<HeightRaster, [number, number]>();
const smooth = (t: number) => {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
};
/** Decode the shipped packed high/low-byte overview. Coordinates address pixel centres. */
export function samplePolarHeight(
  point: { x: number; z: number },
  raster: HeightRaster | null
): number {
  const p = normalizeGeographic(point);
  const theta = (p.z / PLANET_HEIGHT) * Math.PI,
    lambda = (p.x / PLANET_WIDTH) * Math.PI * 2;
  const sin = p.z === 0 || p.z === PLANET_HEIGHT ? 0 : Math.sin(theta);
  const detail =
    noise(sin * Math.cos(lambda) * 90, Math.cos(theta) * 90, -sin * Math.sin(lambda) * 90) * 0.002;
  if (!raster)
    return (
      0.5 +
      noise(sin * Math.cos(lambda) * 7, Math.cos(theta) * 7, -sin * Math.sin(lambda) * 7) * 0.025 +
      detail
    );
  const { width, height, data } = raster;
  const pixel = (x: number, y: number) => {
    x = ((x % width) + width) % width;
    y = Math.max(0, Math.min(height - 1, y));
    const i = (y * width + x) * 4;
    return (data[i] * 256 + data[i + 1]) / 65535;
  };
  const gx = (p.x / PLANET_WIDTH) * width - 0.5,
    gy = (p.z / PLANET_HEIGHT) * height - 0.5;
  const x = Math.floor(gx),
    y = Math.floor(gy),
    fx = gx - x,
    fy = gy - y;
  const h =
    (pixel(x, y) * (1 - fx) + pixel(x + 1, y) * fx) * (1 - fy) +
    (pixel(x, y + 1) * (1 - fx) + pixel(x + 1, y + 1) * fx) * fy;
  const poleDistance = Math.min(p.z, PLANET_HEIGHT - p.z);
  // The recovered raster's exact polar registration is unknown. Close the last
  // two overview rows to one mean height; never preserve a longitude-wide ledge.
  const blend = smooth(poleDistance / ((PLANET_HEIGHT / height) * 2));
  let pole = 0;
  if (blend < 1) {
    let means = poleMeans.get(raster);
    if (!means) {
      means = [0, 0];
      for (let col = 0; col < width; col++) {
        means[0] += pixel(col, 0) / width;
        means[1] += pixel(col, height - 1) / width;
      }
      poleMeans.set(raster, means);
    }
    pole = means[p.z < PLANET_HEIGHT / 2 ? 0 : 1];
  }
  return pole * (1 - blend) + h * blend + detail;
}
let pending: Promise<HeightRaster | null> | null = null;
export function loadPolarHeightRaster(): Promise<HeightRaster | null> {
  if (!pending)
    pending = new Promise((resolve) => {
      const image = new Image();
      const timer = setTimeout(() => {
        image.onload = null;
        image.onerror = null;
        resolve(null);
      }, 5000);
      image.onload = () => {
        clearTimeout(timer);
        try {
          const canvas = document.createElement('canvas');
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
          ctx.drawImage(image, 0, 0);
          resolve({
            width: canvas.width,
            height: canvas.height,
            data: ctx.getImageData(0, 0, canvas.width, canvas.height).data,
          });
        } catch {
          resolve(null);
        }
      };
      image.onerror = () => {
        clearTimeout(timer);
        resolve(null);
      };
      image.src = '/resources/images/mars/mars-height-overview.png';
    });
  return pending;
}

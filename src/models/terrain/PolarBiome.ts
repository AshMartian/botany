import WorldManager from './WorldManager';
import { createNoise2D, createNoise3D } from 'simplex-noise';
import alea from 'alea';

export type PolarResource = 'water_ice' | 'frozen_co2';
export interface PolarPoint {
  x: number;
  z: number;
}
export interface PolarBiome {
  waterIce: number;
  co2Ice: number;
  dust: number;
}
export const POLAR_MASK_SIZE = 65;
export const POLAR_CELL_SIZE = 16;
export const POLAR_CLIMATE = 'Northern summer · Southern winter';
const driftNoise = createNoise2D(alea('mars-dust-v1'));
const noise = createNoise3D(alea('mars-polar-v1'));
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const wrap = (x: number, size: number) => ((x % size) + size) % size;

/** Geographic raster addresses, independent of engine origin; crossing a pole reflects longitude. */
export function normalizePolarPoint(point: PolarPoint): PolarPoint {
  const width = WorldManager.WORLD_WIDTH,
    height = WorldManager.WORLD_HEIGHT;
  if (!Number.isFinite(point.x) || !Number.isFinite(point.z)) return { x: 0, z: height / 2 };
  let x = point.x,
    z = wrap(point.z, 2 * height);
  if (z > height) {
    z = 2 * height - z;
    x += width / 2;
  }
  return { x: z === 0 || z === height ? 0 : wrap(x, width), z };
}

/** Procedural composition, not a measured geological map. Climate is fixed; no stock regenerates. */
export function samplePolarBiome(point: PolarPoint): PolarBiome {
  const p = normalizePolarPoint(point);
  const phi = Math.PI / 2 - (p.z / WorldManager.WORLD_HEIGHT) * Math.PI;
  const lambda = (p.x / WorldManager.WORLD_WIDTH) * 2 * Math.PI;
  const radius = p.z === 0 || p.z === WorldManager.WORLD_HEIGHT ? 0 : Math.cos(phi);
  const x = radius * Math.cos(lambda),
    y = Math.sin(phi),
    z = -radius * Math.sin(lambda);
  const macro = noise(x * 7, y * 7, z * 7);
  const detail = noise(x * 27, y * 27, z * 27);
  const latitude = (Math.abs(phi) * 180) / Math.PI;
  const dust = clamp(0.1 + macro * 0.06 + detail * 0.035 + (phi < 0 ? 0.03 : 0));
  const waterIce = smooth(69 + macro * 4, 84 + macro * 2, latitude) * (1 - dust * 0.35);
  const co2Ice =
    phi < 0 ? smooth(67 + macro * 5, 86 + macro * 2, latitude) * (0.96 - dust * 0.2) : 0;
  return { waterIce, co2Ice, dust };
}
function polarCellAt(point: PolarPoint) {
  const p = normalizePolarPoint(point);
  const row = Math.min(
    WorldManager.WORLD_HEIGHT / POLAR_CELL_SIZE - 1,
    Math.floor(p.z / POLAR_CELL_SIZE)
  );
  // A pole's first/last resource band has one canonical stock, not one for every longitude.
  const col =
    row === 0 || row === WorldManager.WORLD_HEIGHT / POLAR_CELL_SIZE - 1
      ? 0
      : Math.floor(p.x / POLAR_CELL_SIZE);
  return { col, row };
}
export function polarDepositAt(
  point: PolarPoint,
  kind: PolarResource,
  spent: Record<string, number> = {}
) {
  const { col, row } = polarCellAt(point);
  const key = `polar-v1:${kind}:${col}:${row}`;
  const biome = samplePolarBiome({ x: col * POLAR_CELL_SIZE + 8, z: row * POLAR_CELL_SIZE + 8 });
  const fraction = kind === 'water_ice' ? biome.waterIce : biome.co2Ice;
  const capacity = fraction < 0.15 ? 0 : Math.floor(fraction * (kind === 'water_ice' ? 120 : 40));
  const used = spent[key];
  const consumed = Number.isFinite(used) && used >= 0 ? used : 0;
  return { key, kind, capacity, left: Math.max(0, capacity - consumed) };
}
export function polarSurfaceAt(point: PolarPoint, spent: Record<string, number> = {}) {
  const biome = samplePolarBiome(point);
  const water = polarDepositAt(point, 'water_ice', spent),
    co2 = polarDepositAt(point, 'frozen_co2', spent);
  const waterIce = biome.waterIce * (water.capacity ? water.left / water.capacity : 0);
  const co2Ice = biome.co2Ice * (co2.capacity ? co2.left / co2.capacity : 0);
  const kind: PolarResource | null =
    co2.left > 0 && biome.co2Ice > 0.22
      ? 'frozen_co2'
      : water.left > 0 && biome.waterIce > 0.2
        ? 'water_ice'
        : null;
  return { ...biome, waterIce, co2Ice, exposedWater: waterIce * (1 - co2Ice), kind, water, co2 };
}
export function buildPolarMask(
  origin: PolarPoint,
  size: number,
  spent: Record<string, number> = {}
) {
  const data = new Uint8Array(POLAR_MASK_SIZE * POLAR_MASK_SIZE * 4);
  // Even maximum noise cannot move the 67°-5° ice line below 60°.
  // Avoid all spherical/cell queries on temperate patches.
  const margin = WorldManager.WORLD_HEIGHT / 6;
  const temperate = origin.z >= margin && origin.z + size <= WorldManager.WORLD_HEIGHT - margin;
  // Cache both remaining fractions per cell. The inventory's canonical keys
  // are still produced by polarDepositAt, only once for each exposed cell.
  const deposits = new Map<number, [number, number]>();
  for (let row = 0; row < POLAR_MASK_SIZE; row++)
    for (let col = 0; col < POLAR_MASK_SIZE; col++) {
      const point = {
        x: origin.x + (col / (POLAR_MASK_SIZE - 1)) * size,
        z: origin.z + (row / (POLAR_MASK_SIZE - 1)) * size,
      };
      const i = (row * POLAR_MASK_SIZE + col) * 4;
      // Spare alpha is a world-anchored mantle of dust, independent of floating origin.
      const x = point.x === WorldManager.WORLD_WIDTH ? 0 : point.x;
      const drift = driftNoise(x / 39, point.z / 27) * 0.7 + driftNoise(x / 9, point.z / 7) * 0.3;
      data[i + 3] = Math.round(255 * clamp(0.5 + 0.5 * drift));
      if (temperate) continue;
      const biome = samplePolarBiome(point);
      if (!biome.waterIce && !biome.co2Ice) continue;
      const cell = polarCellAt(point);
      const id = cell.row * (WorldManager.WORLD_WIDTH / POLAR_CELL_SIZE) + cell.col;
      let fraction = deposits.get(id);
      if (!fraction) {
        const water = polarDepositAt(point, 'water_ice', spent);
        const co2 = polarDepositAt(point, 'frozen_co2', spent);
        fraction = [
          water.capacity ? water.left / water.capacity : 0,
          co2.capacity ? co2.left / co2.capacity : 0,
        ];
        deposits.set(id, fraction);
      }
      data[i] = Math.round(255 * biome.waterIce * fraction[0]);
      data[i + 1] = Math.round(255 * biome.co2Ice * fraction[1]);
      data[i + 2] = Math.round(255 * biome.dust);
    }
  return data;
}

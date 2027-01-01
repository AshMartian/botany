import type { LiveMapTile } from '@/models/navigation/LiveMapTypes';
import { PLANET_WIDTH, PLANET_HEIGHT } from '@/models/terrain/PlanetTopology';

/** Native game heights only: no Atlas GlobeRelief exaggeration or invented Mars datum. */
export function sampleFlightGlobeHeight(tile: LiveMapTile, x: number, z: number): number | null {
  const bounds = tile.bounds;
  const global = bounds.width === PLANET_WIDTH && bounds.height === PLANET_HEIGHT;
  if (global) x = ((x % PLANET_WIDTH) + PLANET_WIDTH) % PLANET_WIDTH;
  if (
    !global &&
    (x < bounds.x || x > bounds.x + bounds.width || z < bounds.z || z > bounds.z + bounds.height)
  )
    return null;
  const px = ((x - bounds.x) / bounds.width) * tile.width - 0.5;
  const pz = ((z - bounds.z) / bounds.height) * tile.height - 0.5;
  const x0 = Math.floor(px),
    z0 = Math.floor(pz),
    fx = px - x0,
    fz = pz - z0;
  const at = (ix: number, iz: number) => {
    ix = global
      ? ((ix % tile.width) + tile.width) % tile.width
      : Math.max(0, Math.min(tile.width - 1, ix));
    iz = Math.max(0, Math.min(tile.height - 1, iz));
    const index = iz * tile.width + ix;
    return tile.unavailable?.[index] ? NaN : tile.heights[index];
  };
  const a = at(x0, z0),
    b = at(x0 + 1, z0),
    c = at(x0, z0 + 1),
    d = at(x0 + 1, z0 + 1);
  if (![a, b, c, d].every(Number.isFinite)) return null;
  return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz;
}

export function flightGlobeBuffers(
  tile: LiveMapTile | null,
  baseRadius: number,
  columns = 192,
  rows = 96
) {
  const bounds = tile?.bounds ?? { x: 0, z: 0, width: PLANET_WIDTH, height: PLANET_HEIGHT };
  const positions = new Float32Array((columns + 1) * (rows + 1) * 3);
  const uvs = new Float32Array((columns + 1) * (rows + 1) * 2);
  const available = new Uint8Array((columns + 1) * (rows + 1));
  const indices: number[] = [];
  for (let row = 0; row <= rows; row++) {
    const z = bounds.z + (row / rows) * bounds.height;
    const v = (z / PLANET_HEIGHT) * Math.PI,
      sin = Math.sin(v),
      cos = Math.cos(v);
    for (let col = 0; col <= columns; col++) {
      const x = bounds.x + (col / columns) * bounds.width;
      const u = (x / PLANET_WIDTH) * Math.PI * 2,
        index = row * (columns + 1) + col;
      // All longitudes share one geometric vertex at each pole.
      const sampleX = bounds.width === PLANET_WIDTH && (row === 0 || row === rows) ? 0 : x;
      const height = tile ? sampleFlightGlobeHeight(tile, sampleX, z) : 0;
      const radius = baseRadius + (height ?? 0);
      positions.set(
        [radius * sin * Math.cos(u), radius * cos, -radius * sin * Math.sin(u)],
        index * 3
      );
      uvs.set([col / columns, row / rows], index * 2);
      available[index] = height === null ? 0 : 1;
    }
  }
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < columns; col++) {
      const a = row * (columns + 1) + col,
        b = a + 1,
        c = a + columns + 1,
        d = c + 1;
      // Babylon's left-handed front-face winding must face out of the planet.
      // The opposite order exposes the unlit far interior through the near side.
      if (available[a] && available[c] && available[b]) indices.push(a, b, c);
      if (available[b] && available[c] && available[d]) indices.push(b, d, c);
    }
  return { positions, uvs, indices };
}

/** Bounded nine-patch view. Coarse globe remains present while replacement detail loads. */
export function flightGlobeRequests(
  point: { x: number; z: number },
  altitude: number,
  radius: number
) {
  const span = Math.max(
    128,
    (((Math.max(0, altitude) / radius) * PLANET_WIDTH) / (2 * Math.PI)) * 2
  );
  const lod = Math.max(0, Math.min(4, Math.floor(Math.log2(span / 128))));
  const size = 128 * 2 ** lod,
    columns = PLANET_WIDTH / size;
  const cx = Math.floor(point.x / size),
    cz = Math.floor(point.z / size);
  const requests = [];
  for (let dz = -1; dz <= 1; dz++)
    for (let dx = -1; dx <= 1; dx++) {
      const x = (((cx + dx) % columns) + columns) % columns,
        z = cz + dz;
      if (z < 0 || z * size >= PLANET_HEIGHT) continue;
      requests.push({ chart: 'raster' as const, lod, x, z, pixels: 64 as const, paint: true });
    }
  return requests.sort((a, b) => {
    const distance = (r: typeof a) => {
      const dx = Math.abs((r.x + 0.5) * size - point.x);
      return Math.min(dx, PLANET_WIDTH - dx) ** 2 + ((r.z + 0.5) * size - point.z) ** 2;
    };
    return distance(a) - distance(b);
  });
}

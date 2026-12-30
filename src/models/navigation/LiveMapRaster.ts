import { buildExcavationSurface, type ExcavationSurface } from './LiveMapExcavationSurface';
import { mapRasterRows } from './MapRasterRows';
import { nativeSurfaceAvailable } from './LiveMapSurfaceCoverage';
import {
  prepareTerrainStyle,
  sampleTerrainStyle,
  terrainBiomeWeights,
} from '@/models/terrain/TerrainSurfaceStyle';
import {
  chartAt,
  normalizeGeographic,
  projectTerrain,
  unprojectTerrain,
  PLANET_WIDTH,
  PLANET_HEIGHT,
  type TerrainChart,
} from '@/models/terrain/PlanetTopology';
import { liveMapHeightSampler, sampleGridHeightTriangle } from './LiveMapHeightSampler';
import {
  buildTerrainMeshBuffers,
  parseRaw16BitHeightmap,
  computeSubtleSurfaceNoise,
} from '@/models/terrain/HeightmapParser';
import { samplePolarHeight, type HeightRaster } from '@/models/terrain/PolarHeightSampler';
import { polarSurfaceAt } from '@/models/terrain/PolarBiome';
import type { LiveMapEditPatch, LiveMapJob, LiveMapOverview, LiveMapTile } from './LiveMapTypes';

export function liveMapAbort(): DOMException {
  return new DOMException('Map work cancelled', 'AbortError');
}
const clamp = (n: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, n));
const address = (chart: TerrainChart, x: number, z: number) =>
  `${chart}:${chart === 'raster' ? ((x % 144) + 144) % 144 : x}:${z}`;

const MATERIAL_MEANS = [
  [169, 116, 85],
  [154, 99, 73],
  [130, 82, 63],
  [108, 83, 73],
  [202, 190, 171],
];
const DUG_COLOR = [109, 77, 54],
  MOSS_COLOR = [71, 129, 75],
  FINES_COLOR = [183.6, 121.38, 82.365];
const styleScratch = new Float64Array(2),
  weightScratch = new Float64Array(5);
/** Shared3D biome/grain/dust field, represented as lighting-independent mean material albedo. */
export function liveMapPalette(
  height: number,
  slope: number,
  moss = 0,
  dug = 0,
  point = { x: 0, z: 0 },
  footprint = 1
): [number, number, number] {
  const style = sampleTerrainStyle(point, footprint, styleScratch),
    drift = style[0],
    grain = style[1];
  const weights = terrainBiomeWeights(height, slope, drift, grain, weightScratch);
  const color: [number, number, number] = [0, 0, 0],
    dugPaint = clamp(dug),
    mossPaint = clamp(moss);
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < 5; i++) color[c] += MATERIAL_MEANS[i][c] * weights[i];
    const fines = FINES_COLOR[c] * (0.96 - 0.22 * drift),
      blend = weights[0] * (0.25 - 0.4 * drift);
    color[c] = color[c] * (1 - blend) + fines * blend;
    color[c] = color[c] * (1 - dugPaint) + DUG_COLOR[c] * dugPaint;
    color[c] = color[c] * (1 - mossPaint) + MOSS_COLOR[c] * mossPaint;
    color[c] *= 1 + drift * 0.26 + (grain - 0.5) * 0.34;
  }
  return color;
}
export function liveMapSurfacePalette(
  height: number,
  slope: number,
  point: { x: number; z: number },
  moss = 0,
  dug = 0,
  spent: Readonly<Record<string, number>> = {},
  footprint = 1
): [number, number, number] {
  const color = liveMapPalette(height, slope, moss, dug, point, footprint);
  if (point.z > PLANET_HEIGHT / 6 && point.z < (PLANET_HEIGHT * 5) / 6) return color;
  const polar = polarSurfaceAt(point, spent),
    paint = 1 - Math.max(clamp(moss), clamp(dug));
  const water = polar.waterIce * (1 - polar.co2Ice) * paint,
    co2 = polar.co2Ice * paint,
    coverage = water + co2;
  if (coverage <= 0) return color;
  for (let c = 0; c < 3; c++) {
    const ice = ([195, 220, 226][c] * water + [229, 232, 220][c] * co2) / coverage;
    const dusty = ice * (1 - polar.dust * 0.55) + [153, 110, 77][c] * polar.dust * 0.55;
    color[c] = color[c] * (1 - coverage) + dusty * coverage;
  }
  return color;
}

function rasterOf(overview: LiveMapOverview | null): HeightRaster | null {
  if (!overview) return null;
  if (overview.rgba) return { width: overview.width, height: overview.height, data: overview.rgba };
  if (!overview.values) return null;
  const data = new Uint8ClampedArray(overview.width * overview.height * 4);
  for (let i = 0; i < overview.values.length; i++) {
    data[i * 4] = overview.values[i] >>> 8;
    data[i * 4 + 1] = overview.values[i] & 255;
    data[i * 4 + 3] = 255;
  }
  return { width: overview.width, height: overview.height, data };
}

/** Pure renderer. Every eight rows yields, including fallback; no world/scene/store writes. */
export async function renderLiveMap(
  job: LiveMapJob,
  overview: LiveMapOverview | null,
  yieldControl: () => Promise<void> = () => new Promise((resolve) => setTimeout(resolve, 0)),
  cancelled: () => boolean = () => false,
  paintCapture?: { moss: Float32Array; dug: Float32Array }
): Promise<LiveMapTile> {
  // Fully averaged coarse grain is golden-tested; only resolvable native detail needs the async mip bake.
  if (Math.max(job.bounds.width / job.width, job.bounds.height / job.height) < 8)
    await prepareTerrainStyle(yieldControl, cancelled);
  const rgba = new Uint8ClampedArray(job.width * job.height * 4),
    heights = new Float32Array(job.width * job.height);
  heights.fill(NaN);
  const sampleHeight = liveMapHeightSampler(job.interpolation);
  const coverage = { native: 0, overview: 0, missing: 0 },
    raster = rasterOf(overview);
  const patches = new Map<string, LiveMapEditPatch>(),
    vertices = new Map<string, Map<number, number>>(),
    splats = new Map<string, Map<number, { r: number; g: number }>>();
  for (const patch of job.edits) {
    const key = address(patch.chart, patch.x, patch.z);
    patches.set(key, patch);
    vertices.set(key, new Map(patch.vertices.map((v) => [v.z * patch.resolution + v.x, v.height])));
    splats.set(key, new Map(patch.splats.map((s) => [s.idx, s])));
  }
  const native = new Map<string, { positions: Float32Array; resolution: number }>();
  const surfaces = new Map<string, { mask: Uint8Array; resolution: number }>();
  const excavation = new Map<string, ExcavationSurface>();
  for (const tile of job.native) {
    if (tile.excavationTriangles) {
      try {
        excavation.set(
          address(tile.chart, tile.x, tile.z),
          await buildExcavationSurface(tile.excavationTriangles, yieldControl, cancelled)
        );
      } catch (error) {
        if ((error as Error).name === 'AbortError')
          throw error; /* Unverified geometry stays unavailable. */
      }
    }
    if (tile.surfaceMask)
      surfaces.set(address(tile.chart, tile.x, tile.z), {
        mask: tile.surfaceMask,
        resolution: tile.resolution,
      });
    let positions = tile.positions,
      resolution = tile.resolution;
    if (!positions && tile.baseGrid)
      positions = buildTerrainMeshBuffers({
        heightmapData: tile.baseGrid,
        chunkX: tile.x,
        chunkY: tile.z,
        chunkSize: 128,
        resolution,
        heightScale: 512,
        skirtDepth: 0,
      }).positions;
    if (!positions && tile.source === 'cap' && raster) {
      const data = new Float32Array(resolution * resolution);
      for (let z = 0; z < resolution; z++) {
        for (let x = 0; x < resolution; x++) {
          const p = unprojectTerrain(
            {
              x: tile.x * 128 + (x * 128) / (resolution - 1),
              z: tile.z * 128 + (z * 128) / (resolution - 1),
            },
            tile.chart
          );
          data[(resolution - 1 - z) * resolution + x] = samplePolarHeight(p, raster);
        }
        if ((z & 7) === 7) {
          if (cancelled()) throw liveMapAbort();
          await yieldControl();
        }
      }
      positions = buildTerrainMeshBuffers({
        heightmapData: data,
        chunkX: tile.x,
        chunkY: tile.z,
        chunkSize: 128,
        resolution,
        heightScale: 512,
        skirtDepth: 0,
      }).positions;
    }
    if (!positions && tile.raw) {
      const decoded = parseRaw16BitHeightmap(tile.raw);
      resolution = decoded.resolution;
      positions = buildTerrainMeshBuffers({
        heightmapData: decoded.data,
        chunkX: tile.x,
        chunkY: tile.z,
        chunkSize: 128,
        resolution,
        heightScale: 512,
        skirtDepth: 0,
      }).positions;
    } else if (positions) positions = positions.slice();
    if (!positions || resolution < 2 || positions.length < resolution * resolution * 3) continue;
    const key = address(tile.chart, tile.x, tile.z),
      edits = patches.get(key);
    // A live snapshot already contains edits and seam reconciliation. Never replace it with older persistence.
    if (tile.source !== 'live' && edits?.resolution === resolution) {
      for (const v of edits.vertices)
        if (v.x >= 0 && v.z >= 0 && v.x < resolution && v.z < resolution)
          positions[(v.z * resolution + v.x) * 3 + 1] = v.height;
    }
    native.set(key, { positions, resolution });
    if (cancelled()) throw liveMapAbort();
    await yieldControl();
  }
  const base = (chart: TerrainChart, x: number, z: number): number | null => {
    if (!raster) return null;
    const geographic =
      chart === 'raster' ? normalizeGeographic({ x, z }) : unprojectTerrain({ x, z }, chart);
    if (chart !== 'raster')
      return samplePolarHeight(geographic, raster) * 512 + computeSubtleSurfaceNoise(x, z) * 5;
    const gx = (geographic.x / PLANET_WIDTH) * raster.width - 0.5,
      gz = (geographic.z / PLANET_HEIGHT) * raster.height - 0.5;
    const x0 = Math.floor(gx),
      z0 = Math.floor(gz),
      fx = gx - x0,
      fz = gz - z0;
    const at = (px: number, pz: number) => {
      px = ((px % raster.width) + raster.width) % raster.width;
      pz = clamp(pz, 0, raster.height - 1);
      const i = (pz * raster.width + px) * 4;
      return ((raster.data[i] * 256 + raster.data[i + 1]) / 65535) * 512;
    };
    return (
      (at(x0, z0) * (1 - fx) + at(x0 + 1, z0) * fx) * (1 - fz) +
      (at(x0, z0 + 1) * (1 - fx) + at(x0 + 1, z0 + 1) * fx) * fz
    );
  };
  const sample = (
    outputX: number,
    outputZ: number
  ): {
    height: number | null;
    detailed: boolean;
    moss: number;
    dug: number;
    unavailable?: boolean;
  } => {
    const geographic = job.geographic
      ? normalizeGeographic({ x: outputX, z: outputZ })
      : unprojectTerrain({ x: outputX, z: outputZ }, job.chart);
    const chart = job.geographic
        ? job.nativeCaps === false
          ? 'raster'
          : chartAt(geographic)
        : job.chart,
      p = job.geographic ? projectTerrain(geographic, chart) : { x: outputX, z: outputZ };
    const tx = Math.floor(p.x / 128),
      tz = Math.floor(p.z / 128),
      key = address(chart, tx, tz);
    const localX = p.x - tx * 128,
      localZ = p.z - tz * 128,
      tile = native.get(key),
      patch = patches.get(key);
    const surface = surfaces.get(key);
    const replaced =
      !!surface && !nativeSurfaceAvailable(surface.mask, surface.resolution, localX, localZ);
    const exposed = replaced ? excavation.get(key)?.sample(localX, localZ) : null;
    if (replaced && !Number.isFinite(exposed))
      return { height: null, detailed: false, moss: 0, dug: 0, unavailable: true };
    const originalHeight = tile
      ? sampleHeight(tile.positions, tile.resolution, 128, localX, localZ)
      : base(chart, p.x, p.z);
    let height = replaced ? exposed! : originalHeight;
    const nativeRoof =
      replaced && tile
        ? sampleGridHeightTriangle(tile.positions, tile.resolution, 128, localX, localZ)
        : originalHeight;
    const excavated = replaced && (nativeRoof === null || height! < nativeRoof - 0.002);
    // Coarse overview reconstruction preserves each saved vertex in its original chart. Its unsaved base remains explicitly approximate.
    if (
      !tile &&
      !replaced &&
      patch &&
      (patch.vertices.length || patch.baseGrid) &&
      (height !== null || patch.baseGrid)
    ) {
      const res = patch.resolution,
        gx = (localX / 128) * (res - 1),
        gz = (localZ / 128) * (res - 1),
        ix = Math.min(res - 2, Math.floor(gx)),
        iz = Math.min(res - 2, Math.floor(gz));
      const fx = gx - ix,
        fz = gz - iz,
        saved = vertices.get(key)!;
      const at = (cx: number, cz: number) => {
        const px = tx * 128 + (cx * 128) / (res - 1),
          pz = tz * 128 + (cz * 128) / (res - 1);
        return (
          saved.get(cz * res + cx) ??
          (patch.baseGrid
            ? patch.baseGrid[(res - 1 - cz) * res + cx] * 512 +
              computeSubtleSurfaceNoise(px, pz) * 5
            : base(chart, px, pz)!)
        );
      };
      const h00 = at(ix, iz),
        h11 = at(ix + 1, iz + 1);
      height =
        job.interpolation === 'bilinear'
          ? (h00 * (1 - fx) + at(ix + 1, iz) * fx) * (1 - fz) +
            (at(ix, iz + 1) * (1 - fx) + h11 * fx) * fz
          : fx >= fz
            ? h00 + (at(ix + 1, iz) - h00) * fx + (h11 - at(ix + 1, iz)) * fz
            : h00 + (h11 - at(ix, iz + 1)) * fx + (at(ix, iz + 1) - h00) * fz;
    }
    const paint = splats.get(key);
    // Same half-texel-correct mapping and bilinear channel filtering as tbSplatMap in3D.
    const u = clamp(localX / 128) * 63,
      v = clamp(localZ / 128) * 63,
      ix = Math.floor(u),
      iz = Math.floor(v),
      fx = u - ix,
      fz = v - iz;
    const a = paint?.get(iz * 64 + ix),
      b = paint?.get(iz * 64 + Math.min(63, ix + 1)),
      c = paint?.get(Math.min(63, iz + 1) * 64 + ix),
      d = paint?.get(Math.min(63, iz + 1) * 64 + Math.min(63, ix + 1));
    const wa = (1 - fx) * (1 - fz),
      wb = fx * (1 - fz),
      wc = (1 - fx) * fz,
      wd = fx * fz;
    return {
      height,
      detailed: replaced || !!tile || !!patch?.baseGrid,
      moss:
        !excavated && job.paint
          ? ((a?.r ?? 0) * wa + (b?.r ?? 0) * wb + (c?.r ?? 0) * wc + (d?.r ?? 0) * wd) / 255
          : 0,
      dug: excavated
        ? 1
        : job.paint
          ? ((a?.g ?? 0) * wa + (b?.g ?? 0) * wb + (c?.g ?? 0) * wc + (d?.g ?? 0) * wd) / 255
          : 0,
    };
  };
  const dx = job.bounds.width / job.width,
    dz = job.bounds.height / job.height;
  let unavailable: Uint8Array | undefined;
  await mapRasterRows(
    job.bounds,
    job.width,
    job.height,
    (x, z) => sample(x, z),
    (col, row, height, moss, dug, detailed, left, right, top, bottom) => {
      const x = job.bounds.x + (col + 0.5) * dx,
        z = job.bounds.z + (row + 0.5) * dz,
        i = row * job.width + col;
      heights[i] = height;
      coverage[detailed ? 'native' : 'overview']++;
      if (paintCapture) {
        paintCapture.moss[i] = moss;
        paintCapture.dug[i] = dug;
      }
      const sx = (right - left) / (2 * dx),
        sz = (bottom - top) / (2 * dz),
        length = Math.hypot(sx, sz, 1);
      const slope = 1 - 1 / length,
        light = 0.64 + 0.36 * clamp((-0.5 * sx - 0.6 * sz + 0.65) / length);
      const geographic = job.geographic
        ? normalizeGeographic({ x, z })
        : unprojectTerrain({ x, z }, job.chart);
      const color = liveMapSurfacePalette(
        height,
        slope,
        geographic,
        moss,
        dug,
        job.polarSpent,
        Math.max(dx, dz)
      );
      const preview = job.seaLevel !== undefined && height <= job.seaLevel;
      for (let c = 0; c < 3; c++)
        rgba[i * 4 + c] = preview
          ? color[c] * light * 0.35 + [35, 148, 207][c] * 0.65
          : color[c] * light;
      rgba[i * 4 + 3] = 255;
    },
    yieldControl,
    cancelled,
    (col, row) => {
      unavailable ??= new Uint8Array(job.width * job.height);
      const i = row * job.width + col;
      unavailable[i] = 1;
      // Opaque unknown surface, never an old roof or a fabricated cave floor.
      rgba.set([28, 36, 44, 255], i * 4);
    }
  );
  coverage.missing = job.width * job.height - coverage.native - coverage.overview;
  if (cancelled()) throw liveMapAbort();
  return {
    key: job.key,
    chart: job.chart,
    x: job.x,
    z: job.z,
    lod: job.lod,
    width: job.width,
    height: job.height,
    bounds: { ...job.bounds },
    revision: job.revision,
    rgba,
    heights,
    unavailable,
    coverage,
    waterMode: job.seaLevel === undefined ? 'none' : 'sea-preview',
  };
}

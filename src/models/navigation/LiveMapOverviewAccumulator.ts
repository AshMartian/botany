import {
  chartAt,
  normalizeGeographic,
  projectTerrain,
  unprojectTerrain,
  PLANET_WIDTH,
  PLANET_HEIGHT,
} from '@/models/terrain/PlanetTopology';
import { liveMapAbort, liveMapSurfacePalette, renderLiveMap } from './LiveMapRaster';
import type { LiveMapEditPatch, LiveMapJob, LiveMapOverview, LiveMapTile } from './LiveMapTypes';

export interface LiveMapOverviewAccumulator {
  tile: LiveMapTile;
  job: LiveMapJob;
  moss: Float32Array;
  dug: Float32Array;
  batches: number;
  patches: number;
  provenance: Uint8Array;
}
const yieldDefault = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

export async function beginLiveMapOverview(
  job: LiveMapJob,
  overview: LiveMapOverview | null,
  yieldControl = yieldDefault,
  cancelled = () => false
): Promise<LiveMapOverviewAccumulator> {
  const moss = new Float32Array(job.width * job.height),
    dug = new Float32Array(job.width * job.height);
  const tile = await renderLiveMap(
    { ...job, native: [], edits: [] },
    overview,
    yieldControl,
    cancelled,
    { moss, dug }
  );
  const provenance = new Uint8Array(job.width * job.height).fill(tile.coverage.overview ? 2 : 0);
  return { tile, job, moss, dug, batches: 0, patches: 0, provenance };
}

/** Bounded geographic output rectangles, including longitude copies and all angles at the pole. */
function rectangles(
  patch: LiveMapEditPatch,
  width: number,
  height: number
): { left: number; top: number; right: number; bottom: number }[] {
  let minX = patch.x * 128,
    maxX = minX + 128,
    minZ = patch.z * 128,
    maxZ = minZ + 128;
  if (patch.chart !== 'raster') {
    const cx = patch.x * 128,
      cz = patch.z * 128,
      centre = unprojectTerrain({ x: cx + 64, z: cz + 64 }, patch.chart);
    const xs: number[] = [],
      zs: number[] = [];
    for (const oz of [0, 0.5, 1])
      for (const ox of [0, 0.5, 1]) {
        const p = unprojectTerrain({ x: cx + ox * 128, z: cz + oz * 128 }, patch.chart);
        xs.push(p.x + Math.round((centre.x - p.x) / PLANET_WIDTH) * PLANET_WIDTH);
        zs.push(p.z);
      }
    minX = Math.min(...xs);
    maxX = Math.max(...xs);
    minZ = Math.min(...zs);
    maxZ = Math.max(...zs);
    // Bounds touching the native pole include an undefined longitude, not a tiny seam sliver.
    if (cx <= 0 && cx + 128 >= 0 && cz <= 0 && cz + 128 >= 0) {
      minX = 0;
      maxX = PLANET_WIDTH;
      if (patch.chart === 'north') minZ = 0;
      else maxZ = PLANET_HEIGHT;
    }
  }
  const top = clamp(Math.floor((minZ / PLANET_HEIGHT) * height) - 1, 0, height),
    bottom = clamp(Math.ceil((maxZ / PLANET_HEIGHT) * height) + 1, 0, height);
  const result: { left: number; top: number; right: number; bottom: number }[] = [];
  for (const copy of [-1, 0, 1]) {
    const left = clamp(
        Math.floor(((minX + copy * PLANET_WIDTH) / PLANET_WIDTH) * width) - 1,
        0,
        width
      ),
      right = clamp(Math.ceil(((maxX + copy * PLANET_WIDTH) / PLANET_WIDTH) * width) + 1, 0, width);
    if (right > left && bottom > top) result.push({ left, top, right, bottom });
  }
  return result;
}

/** Apply complete source patches only to their native footprint; prior batches stay intact. */
export async function applyLiveMapOverviewBatch(
  acc: LiveMapOverviewAccumulator,
  patches: readonly LiveMapEditPatch[],
  overview: LiveMapOverview | null,
  yieldControl = yieldDefault,
  cancelled = () => false
): Promise<void> {
  const { tile, job } = acc,
    dx = PLANET_WIDTH / tile.width,
    dz = PLANET_HEIGHT / tile.height;
  for (const patch of patches) {
    if (cancelled()) throw liveMapAbort();
    for (const rect of rectangles(patch, tile.width, tile.height)) {
      const width = rect.right - rect.left,
        height = rect.bottom - rect.top;
      const moss = new Float32Array(width * height),
        dug = new Float32Array(width * height);
      const part = await renderLiveMap(
        {
          ...job,
          width,
          height,
          bounds: { x: rect.left * dx, z: rect.top * dz, width: width * dx, height: height * dz },
          native: [],
          edits: [patch],
        },
        overview,
        yieldControl,
        cancelled,
        { moss, dug }
      );
      for (let row = 0; row < height; row++) {
        if (cancelled()) throw liveMapAbort();
        for (let col = 0; col < width; col++) {
          const x = rect.left + col,
            z = rect.top + row;
          const geographic = normalizeGeographic({ x: (x + 0.5) * dx, z: (z + 0.5) * dz });
          if ((job.nativeCaps === false ? 'raster' : chartAt(geographic)) !== patch.chart) continue;
          const native = projectTerrain(geographic, patch.chart);
          if (Math.floor(native.x / 128) !== patch.x || Math.floor(native.z / 128) !== patch.z)
            continue;
          const i = z * tile.width + x,
            j = row * width + col;
          const old = acc.provenance[i],
            next = Number.isFinite(part.heights[j]) ? (patch.baseGrid ? 1 : 2) : 0;
          if (old !== next) {
            tile.coverage[old === 1 ? 'native' : old === 2 ? 'overview' : 'missing']--;
            tile.coverage[next === 1 ? 'native' : next === 2 ? 'overview' : 'missing']++;
            acc.provenance[i] = next;
          }
          tile.heights[i] = part.heights[j];
          acc.moss[i] = moss[j];
          acc.dug[i] = dug[j];
        }
        if ((row & 7) === 7) await yieldControl();
      }
      // Re-shade this footprint and halo from the shared accumulator, never a batch-local base.
      for (let z = Math.max(0, rect.top - 1); z < Math.min(tile.height, rect.bottom + 1); z++) {
        for (let rawX = rect.left - 1; rawX < rect.right + 1; rawX++) {
          const x = ((rawX % tile.width) + tile.width) % tile.width;
          const i = z * tile.width + x,
            h = tile.heights[i];
          if (!Number.isFinite(h)) {
            tile.rgba.fill(0, i * 4, i * 4 + 4);
            continue;
          }
          const at = (px: number, pz: number) => {
            const n =
              tile.heights[
                clamp(pz, 0, tile.height - 1) * tile.width +
                  (((px % tile.width) + tile.width) % tile.width)
              ];
            return Number.isFinite(n) ? n : h;
          };
          const sx = (at(x + 1, z) - at(x - 1, z)) / (2 * dx),
            sz = (at(x, z + 1) - at(x, z - 1)) / (2 * dz),
            length = Math.hypot(sx, sz, 1);
          const light = 0.64 + 0.36 * clamp((-0.5 * sx - 0.6 * sz + 0.65) / length, 0, 1),
            color = liveMapSurfacePalette(
              h,
              1 - 1 / length,
              { x: (x + 0.5) * dx, z: (z + 0.5) * dz },
              acc.moss[i],
              acc.dug[i],
              job.polarSpent,
              Math.max(dx, dz)
            );
          const preview = job.seaLevel !== undefined && h <= job.seaLevel;
          for (let c = 0; c < 3; c++)
            tile.rgba[i * 4 + c] = preview
              ? color[c] * light * 0.35 + [35, 148, 207][c] * 0.65
              : color[c] * light;
          tile.rgba[i * 4 + 3] = 255;
        }
        if ((z & 7) === 7) await yieldControl();
      }
    }
    acc.patches++;
    await yieldControl();
  }
  if (cancelled()) throw liveMapAbort();
  acc.batches++;
}

import {
  frameHeadingDelta,
  normalizeGeographic,
  projectTerrain,
  unprojectTerrain,
  PLANET_WIDTH,
  type TerrainChart,
} from './PlanetTopology';
import type { VolumePoint } from './VolumeTypes';
import type { SavedVolumePatch, ExcavationState } from './ExcavationState';
import type { OreState } from './UndergroundOre';
import type { OreDeposit } from './UndergroundOre';

/** A metric worksite, geographically pinned without squashing legacy tunnels.
 * Each record retains its original chart, coordinates, top, cuts and identity.
 * Connected sectors share an anchor; another chart is a rigid local presentation.
 */
export interface GeologyRegistration {
  version: 1;
  id: string;
  geographic: { x: number; z: number };
  origin: { x: number; z: number };
  surfaceY: number;
}
export interface GeologyRecord {
  frame?: TerrainChart;
  registration?: GeologyRegistration;
}
export function validGeologyRegistration(value: unknown): value is GeologyRegistration {
  const r = value as GeologyRegistration | undefined;
  return (
    !!r &&
    r.version === 1 &&
    typeof r.id === 'string' &&
    r.id.length > 0 &&
    r.id.length <= 256 &&
    !!r.geographic &&
    !!r.origin &&
    [r.geographic.x, r.geographic.z, r.origin.x, r.origin.z, r.surfaceY].every(
      (n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e9
    ) &&
    r.geographic.x >= 0 &&
    r.geographic.x < PLANET_WIDTH &&
    r.geographic.z >= 0 &&
    r.geographic.z <= 9216
  );
}
function copyRegistration(r: GeologyRegistration): GeologyRegistration {
  return { ...r, geographic: { ...r.geographic }, origin: { ...r.origin } };
}
export function registerPoint(
  id: string,
  point: VolumePoint,
  frame: TerrainChart,
  surfaceY: number
): GeologyRegistration {
  return {
    version: 1,
    id,
    origin: { x: point.x, z: point.z },
    geographic: unprojectTerrain(point, frame),
    surfaceY,
  };
}
export function registrationInChart(
  registration: GeologyRegistration,
  chart: TerrainChart,
  surfaceY = registration.surfaceY
): GeologyRegistration {
  return {
    ...registration,
    geographic: { ...registration.geographic },
    origin: projectTerrain(registration.geographic, chart),
    surfaceY,
  };
}
/** Y datum may be supplied from loaded native support; depth and dimensions stay metric. */
export function geologyPoint(
  point: VolumePoint,
  record: GeologyRecord,
  to: TerrainChart,
  targetSurfaceY?: number
): VolumePoint {
  const from = record.frame ?? 'raster',
    r = record.registration;
  if (!r || from === to) return { ...point };
  const anchor = projectTerrain(r.geographic, to),
    angle = frameHeadingDelta(from, to, r.geographic);
  let dx = point.x - r.origin.x;
  if (from === 'raster') dx -= Math.round(dx / PLANET_WIDTH) * PLANET_WIDTH;
  const dz = point.z - r.origin.z,
    c = Math.cos(angle),
    s = Math.sin(angle);
  return {
    x: anchor.x + c * dx + s * dz,
    y: point.y + (targetSurfaceY === undefined ? 0 : targetSurfaceY - r.surfaceY),
    z: anchor.z - s * dx + c * dz,
  };
}
export function geologyBounds(
  patch: SavedVolumePatch,
  to: TerrainChart
): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const points = [
    [0, 0],
    [patch.width, 0],
    [0, patch.depth],
    [patch.width, patch.depth],
  ].map(([x, z]) =>
    geologyPoint({ x: patch.origin.x + x, y: 0, z: patch.origin.z + z }, patch, to)
  );
  return {
    minX: Math.min(...points.map((p) => p.x)),
    maxX: Math.max(...points.map((p) => p.x)),
    minZ: Math.min(...points.map((p) => p.z)),
    maxZ: Math.max(...points.map((p) => p.z)),
  };
}
function gap(a: SavedVolumePatch, x: number, z: number): number {
  if ((a.frame ?? 'raster') === 'raster')
    x += Math.round((a.origin.x - x) / PLANET_WIDTH) * PLANET_WIDTH;
  return Math.hypot(
    Math.max(a.origin.x - x, x - a.origin.x - a.width, 0),
    Math.max(a.origin.z - z, z - a.origin.z - a.depth, 0)
  );
}
/** Metadata-only, deterministic, idempotent migration on a transaction draft.
 * No frame relabelling, re-keying, geometry rewrite, counters or credits.
 */
export function registerSavedGeology(state: {
  excavation?: ExcavationState;
  ore?: OreState;
}): void {
  const patches = Object.values(state.excavation?.patches ?? {}).sort((a, b) =>
    a.key.localeCompare(b.key)
  );
  const remaining = new Set(patches.filter((p) => !p.registration));
  for (const first of patches) {
    if (!remaining.delete(first)) continue;
    const component = [first];
    for (let i = 0; i < component.length; i++) {
      const a = component[i];
      for (const b of remaining) {
        if ((a.frame ?? 'raster') !== (b.frame ?? 'raster')) continue;
        const x = b.origin.x + b.width / 2,
          z = b.origin.z + b.depth / 2;
        if (gap(a, x, z) > Math.hypot(b.width, b.depth) / 2 + 1e-7) continue;
        remaining.delete(b);
        component.push(b);
      }
    }
    const existing = patches.find(
      (p) =>
        p.registration &&
        (p.frame ?? 'raster') === (first.frame ?? 'raster') &&
        component.some(
          (c) =>
            gap(c, p.origin.x + p.width / 2, p.origin.z + p.depth / 2) <=
            Math.hypot(p.width, p.depth) / 2 + 1e-7
        )
    );
    const middle = first.heights[Math.floor(first.nz / 2) * first.nx + Math.floor(first.nx / 2)];
    const nearOre = Object.values(state.ore?.deposits ?? {})
      .filter(
        (d) =>
          d.registration &&
          (d.frame ?? 'raster') === (first.frame ?? 'raster') &&
          component.some((p) => gap(p, d.center.x, d.center.z) <= 24)
      )
      .sort((a, b) => gap(first, a.center.x, a.center.z) - gap(first, b.center.x, b.center.z))[0];
    const r =
      existing?.registration ??
      nearOre?.registration ??
      registerPoint(
        `geology-v1:${first.frame ?? 'raster'}:${first.chunkX}:${first.chunkZ}:${first.gridX}:${first.gridZ}`,
        { x: first.origin.x + first.width / 2, y: middle, z: first.origin.z + first.depth / 2 },
        first.frame ?? 'raster',
        middle
      );
    for (const p of component) p.registration = copyRegistration(r);
  }
  for (const d of Object.values(state.ore?.deposits ?? {})) {
    if (d.registration) continue;
    const p = patches
      .filter((p) => (p.frame ?? 'raster') === (d.frame ?? 'raster'))
      .sort((a, b) => gap(a, d.center.x, d.center.z) - gap(b, d.center.x, d.center.z))[0];
    const neighbour = Object.values(state.ore?.deposits ?? {}).find(
      (other) =>
        other.registration &&
        (other.frame ?? 'raster') === (d.frame ?? 'raster') &&
        Math.hypot(other.center.x - d.center.x, other.center.z - d.center.z) <= 32 &&
        Math.hypot(
          other.registration.origin.x - d.center.x,
          other.registration.origin.z - d.center.z
        ) <= 64
    );
    d.registration =
      p?.registration && gap(p, d.center.x, d.center.z) <= 24
        ? copyRegistration(p.registration)
        : neighbour?.registration
          ? copyRegistration(neighbour.registration)
          : registerPoint(`geology-v1:${d.id}`, d.center, d.frame ?? 'raster', d.surfaceY);
  }
}
export function geologyGeographic(
  point: VolumePoint,
  record: GeologyRecord
): { x: number; z: number } {
  const r = record.registration;
  if (!r) return unprojectTerrain(point, record.frame ?? 'raster');
  const frame: TerrainChart =
    r.geographic.z <= 1280 ? 'north' : r.geographic.z >= 7936 ? 'south' : 'raster';
  return normalizeGeographic(unprojectTerrain(geologyPoint(point, record, frame), frame));
}

/** A chart switch must not seed a fresh replacement vein over saved geology.
 * Already discovered records, including exhausted ones, are never removed.
 */
export function geologyDiscoveries(
  state: { excavation?: ExcavationState; ore?: OreState },
  candidates: readonly OreDeposit[]
): OreDeposit[] {
  return candidates.filter((candidate) => {
    const frame = candidate.frame ?? 'raster';
    for (const known of Object.values(state.ore?.deposits ?? {})) {
      if ((known.frame ?? 'raster') === frame || !known.registration) continue;
      const p = geologyPoint(known.center, known, frame);
      let dx = p.x - candidate.center.x;
      if (frame === 'raster') dx -= Math.round(dx / PLANET_WIDTH) * PLANET_WIDTH;
      if (Math.hypot(dx, p.z - candidate.center.z) < 24) return false;
    }
    for (const patch of Object.values(state.excavation?.patches ?? {})) {
      if ((patch.frame ?? 'raster') === frame || !patch.registration) continue;
      const b = geologyBounds(patch, frame);
      let x = candidate.center.x;
      if (frame === 'raster')
        x += Math.round(((b.minX + b.maxX) / 2 - x) / PLANET_WIDTH) * PLANET_WIDTH;
      if (
        x + candidate.radius >= b.minX &&
        x - candidate.radius <= b.maxX &&
        candidate.center.z + candidate.radius >= b.minZ &&
        candidate.center.z - candidate.radius <= b.maxZ
      )
        return false;
    }
    return true;
  });
}

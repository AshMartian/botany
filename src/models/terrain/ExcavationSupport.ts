import { frameHeadingDelta, PLANET_WIDTH } from './PlanetTopology';
import { geologyBounds, geologyPoint } from './GeologyRegistration';
import type { ExcavationState, SavedVolumePatch } from './ExcavationState';
import type { VolumeBrush, VolumeProtectedColumn } from './VolumeTypes';

/** Conservative across grades: the cylinder fits inside its axis plus a radius. */
export function brushHitsColumn(cut: VolumeBrush, column: VolumeProtectedColumn): boolean {
  const x = column.x - cut.center.x,
    z = column.z - cut.center.z;
  const axis = cut.axis;
  const along = axis
    ? Math.max(-1, Math.min(1, (x * axis.x + z * axis.z) / (axis.x ** 2 + axis.z ** 2 || 1)))
    : 0;
  const distance = axis ? Math.hypot(x - along * axis.x, z - along * axis.z) : Math.hypot(x, z);
  const horizontalGap = Math.max(0, distance - column.radius);
  const halfRise = Math.abs(axis?.y ?? 0);
  const verticalGap = Math.max(
    column.bottom - cut.center.y - halfRise,
    cut.center.y - column.top - halfRise,
    0
  );
  return horizontalGap ** 2 + verticalGap ** 2 <= cut.radius ** 2;
}

export function* openCuts(
  state: ExcavationState,
  frame: 'raster' | 'north' | 'south',
  area?: { x: number; z: number; radius: number }
) {
  for (const patch of Object.values(state.patches)) {
    if ((patch.frame ?? 'raster') !== frame && !patch.registration) continue;
    if (area && patch.origin) {
      const b = geologyBounds(patch, frame);
      const x =
        area.x -
        (frame === 'raster'
          ? Math.round((area.x - (b.minX + b.maxX) / 2) / PLANET_WIDTH) * PLANET_WIDTH
          : 0);
      if (
        x < b.minX - area.radius ||
        x > b.maxX + area.radius ||
        area.z < b.minZ - area.radius ||
        area.z > b.maxZ + area.radius
      )
        continue;
    }
    const angle = patch.registration
      ? frameHeadingDelta(patch.frame ?? 'raster', frame, patch.registration.geographic)
      : 0;
    for (const savedCut of patch.cuts) {
      if (savedCut.backfilled) continue;
      const axis = savedCut.axis;
      const cut = {
        ...savedCut,
        center: geologyPoint(savedCut.center, patch, frame),
        ...(axis
          ? {
              axis: {
                x: Math.cos(angle) * axis.x + Math.sin(angle) * axis.z,
                y: axis.y,
                z: -Math.sin(angle) * axis.x + Math.cos(angle) * axis.z,
              },
            }
          : {}),
      };
      yield { cut, patch };
    }
  }
}

/** Conservative support check, independent of the mesh/WASM renderer.
 * Saved protected columns are deliberately ignored: declining an uncertain new
 * foundation is safer than assuming its load-bearing ground survived a cut. */
export function intersectsExcavationSupport(
  state: ExcavationState | undefined,
  columns: readonly VolumeProtectedColumn[],
  frame: 'raster' | 'north' | 'south' = 'raster'
): boolean {
  if (!state || columns.length === 0) return false;
  for (const { cut } of openCuts(state, frame))
    if (columns.some((column) => brushHitsColumn(cut, column))) return true;
  return false;
}

/** Keep the entire triangle fan at a cavity's edge immutable. Elsewhere
 * placement may grade native terrain, including shared grid vertices. */
function touchesCut(patch: SavedVolumePatch, x: number, z: number, spacing: number) {
  const column = { x, z, radius: spacing * Math.SQRT2, top: Infinity, bottom: -Infinity };
  return patch.cuts.some((c) => !c.backfilled && brushHitsColumn(c, column));
}

export function gradedSector(patch: SavedVolumePatch, native: number[]) {
  if (patch.settlements?.length || native.length !== patch.heights.length) return patch;
  const spacing = patch.width / (patch.nx - 1);
  let changed = false;
  const heights = patch.heights.map((height, i) => {
    if (
      !Number.isFinite(native[i]) ||
      Math.abs(height - native[i]) < 1e-6 ||
      native[i] <= patch.origin.y ||
      touchesCut(
        patch,
        patch.origin.x + (i % patch.nx) * spacing,
        patch.origin.z + Math.floor(i / patch.nx) * spacing,
        spacing
      )
    )
      return height;
    changed = true;
    return native[i];
  });
  return changed ? { ...patch, heights } : patch;
}

/** Only construction grades have a live native grid to replay. Sculpting,
 * remote surveys, settled bodies and other charts retain sector protection. */
export function isExcavatedSector(
  state: ExcavationState | undefined,
  globalX: number,
  globalZ: number,
  margin = 0,
  frame: 'raster' | 'north' | 'south' = 'raster',
  grading = false
): boolean {
  if (!state) return false;
  const radius = Math.max(0, margin);
  for (const patch of Object.values(state.patches)) {
    if ((patch.frame ?? 'raster') !== frame && !patch.registration) continue;
    if (patch.cuts?.length && patch.cuts.every((c) => c.backfilled)) continue;
    const b = geologyBounds(patch, frame);
    const x =
      frame === 'raster'
        ? globalX - Math.round((globalX - (b.minX + b.maxX) / 2) / PLANET_WIDTH) * PLANET_WIDTH
        : globalX;
    const dx = Math.max(b.minX - x, x - b.maxX, 0);
    const dz = Math.max(b.minZ - globalZ, globalZ - b.maxZ, 0);
    if (dx ** 2 + dz ** 2 > radius ** 2 + 1e-10) continue;
    if (
      grading &&
      patch.resolution &&
      !patch.settlements?.length &&
      (patch.frame ?? 'raster') === frame &&
      !touchesCut(patch, x, globalZ, radius)
    )
      continue;
    return true;
  }
  return false;
}

/** Check whether grading earthworks around (globalX, globalY, globalZ) conflicts
 * with an open shallow cut, unsettled body, or cross-frame survey. */
export function isExcavatedEarthworks(
  state: ExcavationState | undefined,
  globalX: number,
  globalY: number,
  globalZ: number,
  margin = 0,
  frame: 'raster' | 'north' | 'south' = 'raster'
): boolean {
  if (!state) return false;
  const radius = Math.max(0, margin);
  for (const patch of Object.values(state.patches)) {
    if ((patch.frame ?? 'raster') !== frame && !patch.registration) continue;
    if (patch.cuts?.length && patch.cuts.every((c) => c.backfilled)) continue;
    const b = geologyBounds(patch, frame);
    const x =
      frame === 'raster'
        ? globalX - Math.round((globalX - (b.minX + b.maxX) / 2) / PLANET_WIDTH) * PLANET_WIDTH
        : globalX;
    const dx = Math.max(b.minX - x, x - b.maxX, 0);
    const dz = Math.max(b.minZ - globalZ, globalZ - b.maxZ, 0);
    if (dx ** 2 + dz ** 2 > radius ** 2 + 1e-10) continue;
    if (patch.settlements?.length || (patch.frame ?? 'raster') !== frame) return true;
    const column = { x, z: globalZ, radius, top: globalY, bottom: globalY - 40 };
    if (patch.cuts.some((c) => !c.backfilled && brushHitsColumn(c, column))) return true;
  }
  return false;
}

/** A native brush asks about several seam copies and vertices. Project each
 * saved chart once per quote, then retain only bounds near that brush. */
export function excavatedSectorGuard(
  state: ExcavationState | undefined,
  frame: 'raster' | 'north' | 'south',
  near?: {x: number; z: number; radius: number}
) {
  const bounds = Object.values(state?.patches ?? {}).filter(
    p => ((p.frame ?? 'raster') === frame || p.registration) && !(p.cuts?.length && p.cuts.every((c) => c.backfilled))
  ).map(p => geologyBounds(p, frame)).filter(b => !near ||
    Math.max(b.minX-near.x, near.x-b.maxX, 0) ** 2 +
    Math.max(b.minZ-near.z, near.z-b.maxZ, 0) ** 2 <= near.radius ** 2 + 1e-10);
  return (x: number, z: number, margin = 0) => bounds.some(b =>
    Math.max(b.minX-x, x-b.maxX, 0) ** 2 + Math.max(b.minZ-z, z-b.maxZ, 0) ** 2 <=
    Math.max(0, margin) ** 2 + 1e-10);
}

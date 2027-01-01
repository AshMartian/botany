import { frameHeadingDelta } from './PlanetTopology';
import { geologyBounds, geologyPoint } from './GeologyRegistration';
import type { ExcavationState } from './ExcavationState';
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
  frame: 'raster' | 'north' | 'south'
) {
  for (const patch of Object.values(state.patches)) {
    if ((patch.frame ?? 'raster') !== frame && !patch.registration) continue;
    for (const savedCut of patch.cuts) {
      if (savedCut.backfilled) continue;
      const angle = patch.registration
        ? frameHeadingDelta(patch.frame ?? 'raster', frame, patch.registration.geographic)
        : 0;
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
  for (const {cut} of openCuts(state, frame))
    if (columns.some((column) => brushHitsColumn(cut, column))) return true;
  return false;
}

/** A replaced sector has an immutable native-height snapshot. Native earthworks
 * must not alter it or its shared border vertices until volumetric fill/rebase
 * is implemented. A margin tests a circular neighbourhood around the point. */
export function isExcavatedSector(
  state: ExcavationState | undefined,
  globalX: number,
  globalZ: number,
  margin = 0,
  frame: 'raster' | 'north' | 'south' = 'raster'
): boolean {
  if (!state) return false;
  const radius = Math.max(0, margin);
  for (const patch of Object.values(state.patches)) {
    if ((patch.frame ?? 'raster') !== frame && !patch.registration) continue;
    if (patch.cuts?.length && patch.cuts.every(c => c.backfilled)) continue;
    const b = geologyBounds(patch, frame);
    const dx = Math.max(b.minX - globalX, globalX - b.maxX, 0);
    const dz = Math.max(b.minZ - globalZ, globalZ - b.maxZ, 0);
    if (dx ** 2 + dz ** 2 <= radius ** 2 + 1e-10) return true;
  }
  return false;
}

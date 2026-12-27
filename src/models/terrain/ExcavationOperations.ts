import {
  measureVolumeCutRegions,
  previewVolumeCut,
  validateVolumeCutRegions,
} from './VolumeKernel';
import type { VolumeBrush, VolumeCutRegion } from './VolumeTypes';
import {
  isExcavation,
  isSavedVolumePatch,
  isVolumeBrush,
  MAX_EXCAVATION_CUTS,
  MAX_EXCAVATION_PATCHES,
  MAX_EXCAVATION_VOLUME,
  REGOLITH_VOLUME,
  type ExcavationState,
  type SavedVolumePatch,
} from './ExcavationState';

function sectorId(patch: SavedVolumePatch): string {
  return `${patch.frame ?? 'raster'}:${patch.chunkX}:${patch.chunkZ}:${patch.gridX}:${patch.gridZ}`;
}

function matchingSector(a: SavedVolumePatch, b: SavedVolumePatch): boolean {
  return (
    sectorId(a) === sectorId(b) &&
    a.resolution === b.resolution &&
    a.nx === b.nx &&
    a.nz === b.nz &&
    a.width === b.width &&
    a.depth === b.depth &&
    a.origin.x === b.origin.x &&
    a.origin.z === b.origin.z
  );
}

/** Applies a brush atomically. Automated collection receives no manual inventory credit. */
export function applyExcavation(
  state: ExcavationState,
  patches: SavedVolumePatch[],
  brush: VolumeBrush,
  manual: boolean,
  regions: readonly VolumeCutRegion[] = []
): {
  state: ExcavationState;
  removedVolume: number;
  regolithVolume: number;
  regolith: number;
  removedRegions: Record<string, number>;
} {
  if (!isExcavation(state)) throw new Error('Invalid excavation state.');
  if (
    !Array.isArray(patches) ||
    patches.length > MAX_EXCAVATION_PATCHES ||
    !patches.every(isSavedVolumePatch) ||
    !isVolumeBrush(brush) ||
    typeof manual !== 'boolean'
  )
    throw new Error('Invalid excavation operation.');
  validateVolumeCutRegions(regions);
  const nextPatches = { ...state.patches };
  const sectors = new Map(
    Object.values(state.patches).map((patch) => [sectorId(patch), patch.key])
  );
  const supplied = new Map<string, SavedVolumePatch>();
  let removedVolume = 0;
  const removedRegions: Record<string, number> = {};
  for (const candidate of patches) {
    const priorCandidate = supplied.get(candidate.key);
    if (priorCandidate) {
      if (!matchingSector(priorCandidate, candidate))
        throw new Error('Conflicting excavation sector.');
      continue;
    }
    supplied.set(candidate.key, candidate);
    const existing = Object.hasOwn(nextPatches, candidate.key)
      ? nextPatches[candidate.key]
      : undefined;
    if (
      (existing && !matchingSector(existing, candidate)) ||
      (sectors.has(sectorId(candidate)) && sectors.get(sectorId(candidate)) !== candidate.key)
    )
      throw new Error('Conflicting excavation sector.');
    const source = existing ?? candidate;
    const preview = previewVolumeCut(source, brush);
    if (preview.updatedPatch === source) continue;
    if (source.cuts.length >= MAX_EXCAVATION_CUTS)
      throw new Error('Excavation sector reached its cut limit.');
    for (const [id, volume] of Object.entries(measureVolumeCutRegions(source, brush, regions)))
      removedRegions[id] = (removedRegions[id] ?? 0) + volume;
    nextPatches[candidate.key] = { ...source, cuts: preview.updatedPatch.cuts };
    sectors.set(sectorId(candidate), candidate.key);
    removedVolume += preview.removedVolume;
  }
  if (
    Object.keys(nextPatches).length > MAX_EXCAVATION_PATCHES ||
    state.removedVolume + removedVolume > MAX_EXCAVATION_VOLUME
  )
    throw new Error('Excavation save reached its capacity.');
  if (removedVolume === 0)
    return { state, removedVolume: 0, regolithVolume: 0, regolith: 0, removedRegions };
  const regolithVolume = Math.max(
    0,
    removedVolume - Object.values(removedRegions).reduce((sum, volume) => sum + volume, 0)
  );
  const manualVolume = state.manualRemainder + (manual ? regolithVolume : 0);
  const regolith = manual ? Math.floor(manualVolume / REGOLITH_VOLUME) : 0;
  const nextState: ExcavationState = {
    ...state,
    patches: nextPatches,
    removedVolume: state.removedVolume + removedVolume,
    manualRemainder: manual ? manualVolume - regolith * REGOLITH_VOLUME : state.manualRemainder,
  };
  return { state: nextState, removedVolume, regolithVolume, regolith, removedRegions };
}

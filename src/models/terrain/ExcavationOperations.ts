import { gradedSector } from './ExcavationSupport';
import { compactQuarryColumns } from './QuarryColumns';
import {
  measureVolumeCutRegions,
  settleVolumePatches,
  hasDetachedCandidates,
  previewVolumeCutSummary,
  validateVolumeCutRegions,
} from './VolumeKernel';
import type { VolumeBrush, VolumeCutRegion, VolumeVoid } from './VolumeTypes';
import {
  isExcavation,
  isSavedVolumePatch,
  isVolumeBrush,
  withinExcavationCutBudget,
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
  regions: readonly VolumeCutRegion[] = [],
  voidsFor: (patch: SavedVolumePatch) => readonly VolumeVoid[] = () => [],
  partitionRegions = false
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
    brush.backfilled ||
    typeof manual !== 'boolean'
  )
    throw new Error('Invalid excavation operation.');
  validateVolumeCutRegions(regions, partitionRegions);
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
    // A live grid may have been graded since the last cut. Keep all
    // mineral history and the original vertices touching existing cavities.
    const originalSource =
      existing && existing !== candidate && candidate.cuts.length
        ? gradedSector(existing, candidate.heights)
        : (existing ?? candidate);
    const source =
      candidate.origin.y < originalSource.origin.y
        ? { ...originalSource, origin: { ...originalSource.origin, y: candidate.origin.y } }
        : originalSource;
    const voids = voidsFor(source);
    const preview = previewVolumeCutSummary(source, brush, voids);
    if (preview.updatedPatch === source) continue;
    const barrier = Math.max(
      0,
      ...[...(source.settlements ?? []), ...(source.fills ?? [])].map((e) => e.afterCut)
    );
    const cuts = brush.quarryColumn
      ? compactQuarryColumns(preview.updatedPatch.cuts, barrier)
      : preview.updatedPatch.cuts;
    if (!withinExcavationCutBudget(cuts))
      throw new Error('Excavation sector reached its cut limit.');
    for (const [id, volume] of Object.entries(
      measureVolumeCutRegions(source, brush, regions, voids, partitionRegions)
    ))
      removedRegions[id] = (removedRegions[id] ?? 0) + volume;
    nextPatches[candidate.key] = { ...source, cuts };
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
  // Only the connected, same-chart edited neighborhood participates. Missing
  // neighbors are intact native bedrock, never a reason to collapse remote caves.
  const changed = patches.filter(
    (p) => nextPatches[p.key] !== state.patches[p.key] && nextPatches[p.key]
  );
  const stabilized = stabilizeValidatedExcavation(
    { ...state, patches: nextPatches },
    changed.map((p) => p.key),
    brush.id,
    voidsFor
  );
  const nextState: ExcavationState = {
    ...state,
    patches: stabilized.patches,
    removedVolume: state.removedVolume + removedVolume,
    manualRemainder: manual ? manualVolume - regolith * REGOLITH_VOLUME : state.manualRemainder,
  };
  if (!isExcavation(nextState)) throw new Error('Terrain settlement save capacity reached.');
  return { state: nextState, removedVolume, regolithVolume, regolith, removedRegions };
}

/** Non-awarding migration for legacy floating solids. Keeps original cuts,
 * capacities, cursors and fractional balances; only adds conserved fall records. */
export function stabilizeExcavation(
  state: ExcavationState,
  seeds: readonly string[],
  id: string,
  voidsFor: (patch: SavedVolumePatch) => readonly VolumeVoid[] = () => []
): ExcavationState {
  if (!isExcavation(state)) throw new Error('Invalid excavation state.');
  return stabilizeValidatedExcavation(state, seeds, id, voidsFor);
}
function stabilizeValidatedExcavation(
  state: ExcavationState,
  seeds: readonly string[],
  id: string,
  voidsFor: (patch: SavedVolumePatch) => readonly VolumeVoid[] = () => []
): ExcavationState {
  const changed = seeds.map((key) => state.patches[key]).filter((p): p is SavedVolumePatch => !!p);
  const nextPatches = { ...state.patches };
  if (
    changed.some((p) => hasDetachedCandidates(nextPatches[p.key], voidsFor(nextPatches[p.key])))
  ) {
    const group = new Map(changed.map((p) => [p.key, nextPatches[p.key]]));
    const adjacent = (a: SavedVolumePatch, b: SavedVolumePatch) =>
      (a.frame ?? 'raster') === (b.frame ?? 'raster') &&
      a.origin.x <= b.origin.x + b.width + 1e-5 &&
      a.origin.x + a.width >= b.origin.x - 1e-5 &&
      a.origin.z <= b.origin.z + b.depth + 1e-5 &&
      a.origin.z + a.depth >= b.origin.z - 1e-5;
    const queue = [...group.values()];
    for (let i = 0; i < queue.length; i++) {
      for (const p of Object.values(nextPatches)) {
        if (group.has(p.key) || !adjacent(queue[i], p)) continue;
        group.set(p.key, p);
        queue.push(p);
        if (group.size > 128) throw new Error('Support workface exceeds 128 sectors.');
      }
    }
    // Classify support over the complete joined workface first. A split in
    // one sector alone is not a floating body. Refuse only a real drop below.
    const allowFall = ![...group.values()].some((p) => {
      const views = voidsFor(p);
      return views.length && (p.fills?.length || views.some((v) => v.patch.fills?.length));
    });
    for (const p of settleVolumePatches(
      [...group.values()],
      id,
      (p) => voidsFor(p as SavedVolumePatch),
      allowFall
    ))
      nextPatches[p.key] = p as SavedVolumePatch;
  }

  if (Object.keys(nextPatches).every((k) => nextPatches[k] === state.patches[k])) return state;
  const result = { ...state, patches: nextPatches };
  if (!isExcavation(result)) throw new Error('Terrain settlement save capacity reached.');
  return result;
}

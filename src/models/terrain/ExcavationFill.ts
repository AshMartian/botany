import {
  backfillSpaceVolume,
  buildVolumePatch,
  measureFilledChange,
  prepareVolumeFillMaterial,
} from './VolumeKernel';
import {
  isExcavation,
  isSavedVolumePatch,
  MAX_EXCAVATION_FILLS,
  MAX_EXCAVATION_PATCHES,
  REGOLITH_VOLUME,
  type ExcavationState,
  type SavedVolumePatch,
} from './ExcavationState';
import { terrainWork } from './TerrainWork';
import type { TerrainChart } from './PlanetTopology';
import { geologyVoids } from './GeologyView';
import type { VolumeFill, VolumeVoid } from './VolumeTypes';

/** Five litres is below the displayed 0.01 m³ soil increment. This is an
 * acceptance floor for NEW edits, never a rounding rule for saved balances. */
export const MIN_BACKFILL_VOLUME = 0.005;

export interface BackfillRequest {
  id: string;
  center: VolumeFill['brush']['center'];
  radius: number;
  verticalScale: number;
  ceilingY?: number;
}

export interface FillTarget {
  patch: SavedVolumePatch;
  fill: VolumeFill;
  /** Only disjoint sectors in the active chart are billed. Registered copies
   * share the edit so their old air cannot erase this backfill on return. */
  billable: boolean;
  voids: VolumeVoid[];
}

/** Geometry preparation only. Inventory and the fractional material balance
 * are rechecked together in the existing production save transaction. */
export function prepareExcavationFill(state: ExcavationState, targets: readonly FillTarget[]) {
  if (!isExcavation(state) || !targets.length || targets.length > 128)
    throw new Error('Invalid backfill operation.');
  if (
    targets.some(
      (t) =>
        t.voids.length &&
        (t.patch.settlements?.length || t.voids.some((v) => v.patch.settlements?.length))
    )
  )
    throw new Error('Backfill unavailable here · choose another face.');
  const patches = { ...state.patches };
  const seen = new Set<string>();
  let alreadyCommitted = false;
  for (const { patch, fill } of targets) {
    if (!isSavedVolumePatch(patch) || seen.has(patch.key))
      throw new Error('Invalid backfill sector.');
    seen.add(patch.key);
    const source = state.patches[patch.key] ?? patch;
    if (
      source.origin.x !== patch.origin.x ||
      source.origin.z !== patch.origin.z ||
      source.width !== patch.width ||
      source.depth !== patch.depth ||
      source.resolution !== patch.resolution ||
      source.nx !== patch.nx ||
      source.nz !== patch.nz
    )
      throw new Error('Backfill terrain changed · aim again.');
    if (source.fills?.some((f) => f.id === fill.id)) {
      alreadyCommitted = true;
      continue;
    }
    if (fill.afterCut !== source.cuts.length || (source.fills?.length ?? 0) >= MAX_EXCAVATION_FILLS)
      throw new Error('Backfill history capacity reached.');
  }
  if (alreadyCommitted) return { state, addedVolume: 0 };
  let available = 0;
  for (const { patch, fill, voids, billable } of targets) {
    if (!billable) continue;
    available += terrainWork('fill.space', () =>
      backfillSpaceVolume(state.patches[patch.key] ?? patch, fill, voids)
    );
    if (available >= MIN_BACKFILL_VOLUME) break;
  }
  // This is a GLOBAL upper bound. Never discard small sector corners during
  // an otherwise meaningful stroke, which would leave a seam at the join.
  if (available < MIN_BACKFILL_VOLUME) return { state, addedVolume: 0 };
  for (const { patch, fill, voids } of targets) {
    const source = state.patches[patch.key] ?? patch;
    const material = prepareVolumeFillMaterial(source, fill, voids);
    if (!material.indices.length) continue;
    const next = {
      ...source,
      fills: [...(source.fills ?? []), { ...structuredClone(fill), material }],
    };
    if (!isSavedVolumePatch(next)) throw new Error('Invalid backfill shape.');
    patches[patch.key] = next;
  }
  if (Object.keys(patches).length > MAX_EXCAVATION_PATCHES)
    throw new Error('Backfill save capacity reached.');
  const addedVolume = measureFilledChange(
    targets
      .filter((t) => t.billable)
      .map((t) => ({
        before: state.patches[t.patch.key] ?? t.patch,
        after: patches[t.patch.key] ?? t.patch,
        beforeVoids: t.voids,
        afterVoids: t.voids.map((v) => ({ ...v, patch: patches[v.patch.key] ?? v.patch })),
      }))
  );
  if (addedVolume < MIN_BACKFILL_VOLUME) return { state, addedVolume: 0 };
  const next = { ...state, patches };
  if (!isExcavation(next)) throw new Error('Backfill save capacity reached.');
  return { state: next, addedVolume };
}

/** One regolith represents the same four cubic metres as excavation. Unused
 * paid volume stays in the existing fractional balance, never rounded away. */
export function backfillPayment(remainder: number, volume: number) {
  if (
    !Number.isFinite(remainder) ||
    remainder < 0 ||
    remainder >= REGOLITH_VOLUME ||
    !Number.isFinite(volume) ||
    volume < 0
  )
    throw new Error('Invalid backfill amount.');
  if (volume <= 1e-6) return { regolith: 0, remainder };
  const missing = Math.max(0, volume - remainder);
  const regolith = Math.ceil(Math.max(0, missing - 1e-8) / REGOLITH_VOLUME);
  const next = remainder + regolith * REGOLITH_VOLUME - volume;
  if (next < -1e-7 || next >= REGOLITH_VOLUME) throw new Error('Invalid backfill balance.');
  return { regolith, remainder: Math.max(0, next) };
}

/** Restore complete shallow scoops across sector edges, never rewrite gravity or tunnels. */
export function planBackfill(state: ExcavationState, ids: readonly string[], frame: TerrainChart) {
  const wanted = new Set(ids);
  const found = new Set<string>();
  const patches: SavedVolumePatch[] = [];
  const originals: SavedVolumePatch[] = [];
  for (const patch of Object.values(state.patches)) {
    if (!patch.cuts.some((c) => !c.backfilled && wanted.has(c.id))) continue;
    if (
      (patch.frame ?? 'raster') !== frame ||
      patch.settlements?.length ||
      geologyVoids(state, patch, frame).length
    )
      return;
    const low = Math.min(...patch.heights),
      high = Math.max(...patch.heights);
    for (const cut of patch.cuts) {
      if (cut.backfilled || !wanted.has(cut.id)) continue;
      const rise = Math.abs(cut.axis?.y ?? 0) + cut.radius;
      if (
        cut.center.y - rise < high - 3.5 ||
        cut.center.y + rise < low ||
        cut.radius > 2.5 ||
        (cut.axis && !cut.quarryColumn && !cut.id.startsWith('terr-c:')) ||
        Math.hypot(cut.axis?.x ?? 0, cut.axis?.z ?? 0) > 2.5
      )
        return;
      found.add(cut.id);
    }
    originals.push(patch);
    patches.push({
      ...patch,
      cuts: patch.cuts.map((c) => (wanted.has(c.id) ? { ...c, backfilled: true } : c)),
    });
  }
  if (!wanted.size || wanted.size !== found.size) return;
  return { originals, patches };
}

export function quoteBackfill(plan: NonNullable<ReturnType<typeof planBackfill>>) {
  let volume = 0;
  for (const [i, patch] of plan.patches.entries()) {
    volume += buildVolumePatch(patch).volume - buildVolumePatch(plan.originals[i]).volume;
  }
  if (!(volume > 1e-6)) throw Error('No open surface to fill');
  return { cost: Math.ceil(volume / REGOLITH_VOLUME), signature: JSON.stringify(plan.originals) };
}

import { REGOLITH_VOLUME, type ExcavationState, type SavedVolumePatch } from './ExcavationState';
import type { TerrainChart } from './PlanetTopology';
import { buildVolumePatch } from './VolumeKernel';
import { geologyVoids } from './GeologyView';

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

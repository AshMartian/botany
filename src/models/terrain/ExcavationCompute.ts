import { ExcavationRefused } from './ExcavationErrors';
import { prepareView } from './ExcavationView';
import { applyExcavation, stabilizeExcavation } from './ExcavationOperations';
import { buildVolumePatch, measureCutColumns } from './VolumeKernel';
import { terrainWork } from './TerrainWork';
import type { ExcavationJob, ExcavationJobValue } from './ExcavationJob';
import { prepareExcavationFill } from './ExcavationFill';
/** Pure worker entry. No scene, Pinia, storage, player input or resource grants. */
function computeJob<J extends ExcavationJob>(job: J): ExcavationJobValue<J> {
  let value: unknown;
  if (job.kind === 'view') value = prepareView(job, buildVolumePatch);
  else if (job.kind === 'fill')
    value = terrainWork('fill', () => prepareExcavationFill(job.state, job.targets));
  else if (job.kind === 'cut') {
    const result = terrainWork('cut', () =>
      applyExcavation(
        job.state,
        job.patches,
        job.brush,
        job.manual,
        job.regions,
        (p) => job.voids[p.key] ?? [],
        true
      )
    );
    const rootVolumes: Record<string, number> = {};
    if (result.removedVolume > 1e-6 && job.columns?.length) {
      for (const patch of job.patches) {
        const prior = job.state.patches[patch.key] ?? patch;
        if (result.state.patches[patch.key] === prior) continue;
        const losses = terrainWork('roots', () =>
          measureCutColumns(prior, job.brush, job.columns!, job.voids[patch.key] ?? [])
        );
        job.columns.forEach(({ id }, i) => (rootVolumes[id] = (rootVolumes[id] ?? 0) + losses[i]));
      }
    }
    value = { ...result, rootVolumes };
  } else if (job.kind === 'support')
    value = terrainWork('support', () => stabilizeExcavation(job.state, job.seeds, job.id));
  else
    value = terrainWork('mesh', () =>
      Object.fromEntries(
        job.patches.map((p) => [p.key, buildVolumePatch(p, job.voids[p.key] ?? [])])
      )
    );
  return value as ExcavationJobValue<J>;
}

export function computeExcavation<J extends ExcavationJob>(job: J): ExcavationJobValue<J> {
  try {
    return computeJob(job);
  } catch (error) {
    // A trapped WASM instance must not be reused for another geometry request.
    if (error instanceof WebAssembly.RuntimeError) throw error;
    throw error instanceof ExcavationRefused
      ? error
      : new ExcavationRefused(error instanceof Error ? error.message : String(error));
  }
}

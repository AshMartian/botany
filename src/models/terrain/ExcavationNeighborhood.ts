import type { ExcavationState, SavedVolumePatch } from './ExcavationState';
/** Complete same-chart edited component. Missing neighbors remain native bedrock.
 * Callers send only this component to the kernel, never every distant saved cave. */
export function excavationNeighborhood(
  state: ExcavationState,
  seeds: readonly SavedVolumePatch[]
): SavedVolumePatch[] {
  const group = new Map(seeds.map((p) => [p.key, state.patches[p.key] ?? p]));
  if (group.size > 128) throw new Error('Support workface exceeds 128 sectors.');
  const queue = [...group.values()],
    saved = Object.values(state.patches);
  for (let i = 0; i < queue.length; i++)
    for (const p of saved) {
      const a = queue[i];
      if (
        group.has(p.key) ||
        (a.frame ?? 'raster') !== (p.frame ?? 'raster') ||
        a.origin.x > p.origin.x + p.width + 1e-5 ||
        a.origin.x + a.width < p.origin.x - 1e-5 ||
        a.origin.z > p.origin.z + p.depth + 1e-5 ||
        a.origin.z + a.depth < p.origin.z - 1e-5
      )
        continue;
      group.set(p.key, p);
      queue.push(p);
      if (group.size > 128) throw new Error('Support workface exceeds 128 sectors.');
    }
  return queue;
}
export function neighborhoodState(
  state: ExcavationState,
  seeds: readonly SavedVolumePatch[]
): ExcavationState {
  const group = excavationNeighborhood(state, seeds);
  return {
    ...state,
    patches: Object.fromEntries(group.filter((p) => !!state.patches[p.key]).map((p) => [p.key, p])),
    autoOrdinal: {},
    autoRemainder: undefined,
    removedVolume: 0,
    manualRemainder: 0,
    manualReadyAt: 0,
  };
}

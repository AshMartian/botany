/** Synchronous kernel timings. Worker wall time is never reported as render CPU. */
export type TerrainWorkTimings = Record<string, { calls: number; totalMs: number; maxMs: number }>;
let capture: TerrainWorkTimings | undefined;
export function captureTerrainWork<T>(work: () => T): { value: T; timings: TerrainWorkTimings } {
  const previous = capture;
  const timings: TerrainWorkTimings = {};
  capture = timings;
  try {
    return { value: work(), timings };
  } finally {
    capture = previous;
  }
}
export function terrainWork<T>(phase: string, work: () => T): T {
  if (!capture) return work();
  const target = capture,
    start = performance.now();
  try {
    return work();
  } finally {
    const ms = performance.now() - start;
    const entry = (target[phase] ??= { calls: 0, totalMs: 0, maxMs: 0 });
    entry.calls++;
    entry.totalMs += ms;
    entry.maxMs = Math.max(entry.maxMs, ms);
  }
}

export interface SurfaceRetentionQuality {
  lod: number;
  pixels: number;
  inView: boolean;
  valid: boolean;
  pendingPixels?: number;
}
/** Preserve useful resolution per world unit, including work already in flight. */
export function retainedSurfacePixels(
  rows: readonly SurfaceRetentionQuality[],
  requestedLod: number,
  cap: 128 | 256
): 0 | 128 | 256 {
  let equivalent = 0;
  for (const row of rows) {
    if (!row.valid || !row.inView) continue;
    equivalent = Math.max(
      equivalent,
      Math.max(row.pixels, row.pendingPixels ?? 0) * 2 ** (requestedLod - row.lod)
    );
  }
  return equivalent >= cap ? cap : equivalent >= 128 ? 128 : 0;
}
export interface SurfaceRetentionEntry {
  id: string;
  inView: boolean;
  required: boolean;
  density: number;
}
/** Stable LRU ties; visible detail outranks offscreen prefetch and coarse fallback. */
export function surfaceRetentionEvictions(
  rows: readonly SurfaceRetentionEntry[],
  limit: number
): string[] {
  return rows
    .map((row, index) => ({ ...row, index }))
    .sort(
      (a, b) =>
        Number(a.inView) - Number(b.inView) ||
        (a.inView ? a.density - b.density : Number(a.required) - Number(b.required)) ||
        a.index - b.index
    )
    .slice(0, Math.max(0, rows.length - limit))
    .map((row) => row.id);
}

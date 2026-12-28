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
        Number(a.required) - Number(b.required) ||
        (a.inView ? a.density - b.density : 0) ||
        a.index - b.index
    )
    .slice(0, Math.max(0, rows.length - limit))
    .map((row) => row.id);
}

export interface SurfaceCoverageRect {
  x: number;
  z: number;
  width: number;
  height: number;
}
export interface SurfaceCoverageImage {
  bounds: SurfaceCoverageRect;
  density: number;
  valid: boolean;
}
/** Exact rectangle union over the whole viewport, not point samples. At most16 image rows. */
export function surfaceViewportCovered(
  rows: readonly SurfaceCoverageImage[],
  viewport: SurfaceCoverageRect,
  minimumDensity: number,
  worldWidth: number
): boolean {
  if (
    ![viewport.x, viewport.z, viewport.width, viewport.height, minimumDensity, worldWidth].every(
      Number.isFinite
    ) ||
    viewport.width <= 0 ||
    viewport.height <= 0 ||
    minimumDensity <= 0 ||
    worldWidth <= 0 ||
    rows.length > 16
  )
    return false;
  const right = viewport.x + viewport.width,
    bottom = viewport.z + viewport.height,
    mid = viewport.x + viewport.width / 2;
  const rects = rows.flatMap((row) => {
    const b = row.bounds;
    if (
      !row.valid ||
      !Number.isFinite(row.density) ||
      row.density + 1e-9 < minimumDensity ||
      ![b.x, b.z, b.width, b.height].every(Number.isFinite) ||
      b.width <= 0 ||
      b.height <= 0
    )
      return [];
    const shift = Math.round((mid - (b.x + b.width / 2)) / worldWidth) * worldWidth;
    const x = Math.max(viewport.x, b.x + shift),
      z = Math.max(viewport.z, b.z),
      r = Math.min(right, b.x + b.width + shift),
      end = Math.min(bottom, b.z + b.height);
    return r > x && end > z ? [{ x, z, right: r, bottom: end }] : [];
  });
  const xs = [...new Set([viewport.x, right, ...rects.flatMap((r) => [r.x, r.right])])].sort(
    (a, b) => a - b
  );
  for (let i = 1; i < xs.length; i++) {
    const a = xs[i - 1],
      b = xs[i];
    let covered = viewport.z;
    const strips = rects.filter((r) => r.x <= a && r.right >= b).sort((a, b) => a.z - b.z);
    for (const r of strips) {
      if (r.z > covered + 1e-8) return false;
      covered = Math.max(covered, r.bottom);
    }
    if (covered < bottom - 1e-8) return false;
  }
  return true;
}

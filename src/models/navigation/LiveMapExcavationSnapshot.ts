import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { MapFramePoint } from './MapRuntimeFrame';

export const MAX_MAP_EXCAVATION_BYTES = 2 * 1024 * 1024;
/** Detached presentation geometry only. Translation follows the active native chart. */
export async function snapshotExcavationSurface(
  meshes: readonly AbstractMesh[],
  x: number,
  z: number,
  toNative: (point: MapFramePoint) => MapFramePoint,
  signal: AbortSignal
): Promise<Float32Array | undefined> {
  const parts: {
    positions: ArrayLike<number>;
    indices: ArrayLike<number>;
    x: number;
    y: number;
    z: number;
  }[] = [];
  let floats = 0;
  for (const mesh of meshes) {
    if (!mesh.metadata?.volumetricTerrain || mesh.isDisposed()) continue;
    const p = toNative(mesh.position),
      width = mesh.metadata.volumeWidth,
      depth = mesh.metadata.volumeDepth;
    if (
      ![p.x, p.z, width, depth, mesh.position.y].every(Number.isFinite) ||
      p.x + width < x * 128 ||
      p.z + depth < z * 128 ||
      p.x > (x + 1) * 128 ||
      p.z > (z + 1) * 128
    )
      continue;
    const positions = mesh.getVerticesData('position'),
      indices = mesh.getIndices();
    if (!positions || !indices) continue;
    floats += indices.length * 3;
    // Fail closed without allocating an unbounded copy or rebuilding CSG on the UI thread.
    if (floats * 4 > MAX_MAP_EXCAVATION_BYTES) return undefined;
    parts.push({ positions, indices, x: p.x - x * 128, y: mesh.position.y, z: p.z - z * 128 });
  }
  if (!floats) return undefined;
  const triangles = new Float32Array(floats);
  let out = 0,
    count = 0;
  for (const part of parts)
    for (let i = 0; i < part.indices.length; i++) {
      const index = part.indices[i];
      if (signal.aborted) throw new DOMException('Map work cancelled', 'AbortError');
      triangles[out++] = part.positions[index * 3] + part.x;
      triangles[out++] = part.positions[index * 3 + 1] + part.y;
      triangles[out++] = part.positions[index * 3 + 2] + part.z;
      if (++count % 1536 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  return triangles;
}

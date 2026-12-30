import type { ExcavationState, SavedVolumePatch } from './ExcavationState';
import { buildVolumePatch } from './VolumeKernel';
import type { VolumeMeshData } from './VolumeTypes';
import type { ProductionState } from '../machines/Production';

// A production transaction clones its ledger. Share only immutable geometry
// across ticks, never a height decision or a reference to the mutable save.
const geometry = new Map<string, VolumeMeshData>();
function triangles(patch: SavedVolumePatch) {
  const signature = JSON.stringify(patch);
  const mesh = geometry.get(signature) ?? buildVolumePatch(patch);
  geometry.delete(signature);
  geometry.set(signature, mesh);
  if (geometry.size > 64) {
    const first = geometry.keys().next();
    if (!first.done) geometry.delete(first.value);
  }
  return mesh;
}

/** Vertical ray against the same triangulation used to render a cut. Take
 * the highest intersection, so intact ground above a bore remains drivable. */
function surface(mesh: VolumeMeshData, x: number, z: number) {
  const { positions: v, indices: t } = mesh;
  let y = -Infinity;
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3,
      b = t[i + 1] * 3,
      c = t[i + 2] * 3;
    const bx = v[b] - v[a],
      bz = v[b + 2] - v[a + 2],
      cx = v[c] - v[a],
      cz = v[c + 2] - v[a + 2];
    const det = bx * cz - cx * bz;
    if (Math.abs(det) < 1e-10) continue;
    const dx = x - v[a],
      dz = z - v[a + 2];
    const s = (dx * cz - dz * cx) / det,
      r = (dz * bx - dx * bz) / det;
    if (s >= -1e-6 && r >= -1e-6 && s + r <= 1.000001)
      y = Math.max(y, (1 - s - r) * v[a + 1] + s * v[b + 1] + r * v[c + 1]);
  }
  return y;
}

/** One index per tick, refreshed if excavation publishes a new patch set. */
export function excavatedGround(state: ProductionState) {
  let indexed: ExcavationState['patches'] | undefined;
  const bins = new Map<string, SavedVolumePatch[]>();
  const meshes = new WeakMap<SavedVolumePatch, VolumeMeshData>();
  const bin = (v: number) => Math.floor(v / 12);
  return (x: number, z: number, base: number): number | null => {
    const patches = state.excavation?.patches;
    if (!patches) return base;
    if (indexed !== patches) {
      bins.clear();
      indexed = patches;
      for (const patch of Object.values(patches)) {
        if ((patch.frame ?? 'raster') !== 'raster') continue;
        const { origin: o, width, depth } = patch;
        for (let i = bin(o.x); i <= bin(o.x + width); i++)
          for (let j = bin(o.z); j <= bin(o.z + depth); j++) {
            const k = i + ':' + j;
            const bin = bins.get(k);
            if (bin) bin.push(patch);
            else bins.set(k, [patch]);
          }
      }
    }
    const sector = bins.get(bin(x) + ':' + bin(z));
    if (!sector) return base;
    let highest: number | undefined;
    for (const p of sector) {
      const u = x - p.origin.x,
        v = z - p.origin.z;
      if (u < 0 || v < 0 || u > p.width || v > p.depth) continue;
      try {
        const mesh = meshes.get(p) ?? triangles(p);
        meshes.set(p, mesh);
        highest = Math.max(highest ?? -Infinity, p.origin.y + surface(mesh, u, v));
      } catch {
        // Kernel still loading or cut unavailable. Never bridge the missing solid.
        return null;
      }
    }
    return highest === undefined ? base : Number.isFinite(highest) ? highest : null;
  };
}

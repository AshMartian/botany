import {
  Matrix,
  Vector3,
  type AbstractMesh,
  type Collider,
  type Scene,
  type SubMesh,
} from '@babylonjs/core';
import { gridFor } from './TerrainRayPicker';

const installed = new WeakSet<Scene>();
const accepted = () => true;

// Babylon consumes the ranges synchronously. Share the original transformed
// vertices and plane cache: triangle offsets remain absolute in the live index
// buffer, and Babylon invalidates both caches on a mesh/bounds change.
export function collisionSlice(source: SubMesh): SubMesh {
  const view = Object.create(source) as SubMesh;
  view._checkCollision = accepted;
  for (const key of [
    '_lastColliderTransformMatrix',
    '_lastColliderWorldVertices',
    '_trianglePlanes',
  ] as const) {
    Object.defineProperty(view, key, {
      get: () => source[key],
      set: (value) => {
        source[key] = value;
      },
    });
  }
  return view;
}

export function sweptBounds(mesh: AbstractMesh, collider: Collider) {
  const inv = Matrix.Identity(),
    p = Vector3.Zero();
  const world = mesh.getWorldMatrix();
  if (Math.abs(world.determinant()) < 1e-10) return null;
  world.invertToRef(inv);
  Vector3.TransformCoordinatesToRef(collider._basePointWorld, inv, p);
  // Conservative sphere for the complete swept ellipsoid, including any
  // lateral motion. Each retry has a new base point and displacement.
  const r = collider._radius;
  const reach = Math.max(r.x, r.y, r.z) + collider._velocityWorldLength + 0.01;
  const m = inv.m;
  const rx = reach * Math.hypot(m[0], m[4], m[8]);
  const rz = reach * Math.hypot(m[2], m[6], m[10]);
  const ry = reach * Math.hypot(m[1], m[5], m[9]);
  if (!Number.isFinite(rx + ry + rz + p.x + p.y + p.z)) return null;
  return { p, rx, ry, rz };
}

/** Filter the regular heightfield only. Babylon still handles contacts, sliding,
 * retry passes and triggers. Caves and surface features use their normal path. */
export function installTerrainCollisions(scene: Scene) {
  if (installed.has(scene)) return;
  installed.add(scene);
  const original = scene.getCollidingSubMeshCandidates;
  const ranges = new WeakMap<SubMesh, SubMesh[]>();

  scene.getCollidingSubMeshCandidates = (mesh, collider) => {
    const all = original.call(scene, mesh, collider);
    if (!mesh.metadata?.isTerrainChunk || all.length !== 1 || all.data[0] !== mesh.subMeshes[0])
      return all;
    const source = all.data[0];
    const grid = gridFor(mesh);
    if (
      !grid ||
      source.indexStart !== 0 ||
      source.indexCount !== mesh.getTotalIndices() ||
      mesh.material?.fillMode !== 0
    )
      return all;
    const { resolution, spacingX, spacingZ, minX, minZ, faceMap } = grid;
    if (faceMap && faceMap.length !== grid.indices.length / 3) return all;
    const box = sweptBounds(mesh, collider);
    if (!box) return all;
    const { p, rx, rz } = box;
    const n = resolution - 1;
    const x0 = Math.max(0, Math.floor((p.x - rx - minX) / spacingX) - 1);
    const x1 = Math.min(n, Math.floor((p.x + rx - minX) / spacingX) + 2);
    const z0 = Math.max(0, Math.floor((p.z - rz - minZ) / spacingZ) - 1);
    const z1 = Math.min(n, Math.floor((p.z + rz - minZ) / spacingZ) + 2);
    if (x0 >= x1 || z0 >= z1) return { data: [], length: 0 };
    if ((x1 - x0) * (z1 - z0) > (n * n) / 3) return all;
    let data = ranges.get(source);
    if (!data) {
      data = [];
      ranges.set(source, data);
    }
    const slices = data;
    let count = 0;
    const span = (cell: number, width: number) => {
      let first = cell * 2,
        last = first + width * 2 - 1;
      // Deleted faces have -1. Surviving triangles retain their original
      // order and are contiguous in the excavated native mesh.
      if (faceMap) {
        while (first <= last && faceMap[first] < 0) first++;
        while (first <= last && faceMap[last] < 0) last--;
        if (first > last) return;
        first = faceMap[first];
        last = faceMap[last];
      }
      const view = (slices[count++] ??= collisionSlice(source));
      view.indexStart = first * 3;
      view.indexCount = (last - first + 1) * 3;
    };
    for (let z = z0; z < z1; z++) span(z * n + x0, x1 - x0);
    if (grid.skirts) {
      if (z0 === 0) span(n * n + x0, x1 - x0);
      if (z1 === n) span(n * n + n + x0, x1 - x0);
      if (x0 === 0) span(n * n + 2 * n + z0, z1 - z0);
      if (x1 === n) span(n * n + 3 * n + z0, z1 - z0);
    }
    return { data, length: count };
  };
}

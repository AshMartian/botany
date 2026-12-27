import { Mesh, Vector3, VertexBuffer, type SubMesh, type Scene } from '@babylonjs/core';
import { collisionSlice, sweptBounds } from '../terrain/TerrainCollisions';

interface Section {
  min: Vector3;
  max: Vector3;
  view: SubMesh;
}
const sections = new WeakMap<SubMesh, Section[]>();
const installed = new WeakSet<Scene>();

// A span network is baked in construction order. It is replaced, never
// deformed, when the layout changes. Keep the single draw but let the native
// solvers work on nearby runs of triangles, in precisely the original order.
export function indexTransit(mesh: Mesh) {
  const source = mesh.subMeshes[0],
    positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  const indices = mesh.getIndices();
  if (
    !positions ||
    !indices ||
    indices.length < 576 ||
    mesh.subMeshes.length !== 1 ||
    source.indexStart !== 0 ||
    source.indexCount !== indices.length ||
    sections.has(source)
  )
    return;
  const runs: Section[] = [];
  for (let i = 0; i < indices.length; i += 288) {
    const view = collisionSlice(source);
    view.indexStart = i;
    view.indexCount = Math.min(288, indices.length - i);
    const min = new Vector3(Infinity, Infinity, Infinity),
      max = min.negate();
    for (let j = i; j < i + view.indexCount; j++) {
      const k = indices[j] * 3;
      min.minimizeInPlaceFromFloats(positions[k], positions[k + 1], positions[k + 2]);
      max.maximizeInPlaceFromFloats(positions[k], positions[k + 1], positions[k + 2]);
    }
    runs.push({ view, min, max });
  }
  sections.set(source, runs);
  const native = source.intersects;
  source.intersects = function (ray, points, faces, fast, predicate) {
    if (predicate || this.getMaterial()?.fillMode !== 0 || faces !== indices)
      return native.call(this, ray, points, faces, fast, predicate);
    let closest = null;
    for (const { view, min, max } of runs) {
      const pad = 0.001 + 2 * ray.epsilon * Math.max(max.x - min.x, max.y - min.y, max.z - min.z);
      if (!ray.intersectsBoxMinMax(min, max, pad)) continue;
      const hit = native.call(view, ray, points, faces, fast);
      if (hit && (!closest || hit.distance < closest.distance)) {
        hit.faceId += view.indexStart / 3;
        closest = hit;
        if (fast) break;
      }
    }
    return closest;
  };
  const scene = mesh.getScene();
  if (installed.has(scene)) return;
  installed.add(scene);
  const original = scene.getCollidingSubMeshCandidates;
  scene.getCollidingSubMeshCandidates = (m, collider) => {
    const all = original.call(scene, m, collider);
    const parts = all.length === 1 && sections.get(all.data[0]);
    if (!parts || m.material?.fillMode !== 0) return all;
    const box = sweptBounds(m, collider);
    if (!box) return all;
    const { p, rx, ry, rz } = box;
    const data = [];
    for (const { min, max, view } of parts) {
      if (
        p.x + rx >= min.x &&
        p.x - rx <= max.x &&
        p.y + ry >= min.y &&
        p.y - ry <= max.y &&
        p.z + rz >= min.z &&
        p.z - rz <= max.z
      )
        data.push(view);
    }
    return { data, length: data.length };
  };
}

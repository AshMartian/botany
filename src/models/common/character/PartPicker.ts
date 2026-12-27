import { Matrix, Vector3, type Scene } from '@babylonjs/core';
import type { Part } from './BodyParts';

// One CPU skin on tap/drop only. Scene.pick would hit bind-pose triangles
// and making these meshes pickable would block the normal ground tool ray.
export function pickPart(scene: Scene, x: number, y: number): Part | undefined {
  const rect = scene.getEngine().getRenderingCanvasClientRect();
  if (!rect || !scene.activeCamera) return;
  const ray = scene.createPickingRay(
    x - rect.left,
    y - rect.top,
    Matrix.Identity(),
    scene.activeCamera
  );
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3();
  let closest = Infinity;
  let selected: Part | undefined;
  for (const mesh of scene.meshes) {
    if (
      mesh.parent?.name !== 'Terr-A' ||
      !mesh.metadata?.parts ||
      !mesh.isVisible ||
      !mesh.isEnabled()
    )
      continue;
    const positions = mesh.getPositionData(true),
      indices = mesh.getIndices();
    if (!positions || !indices) continue;
    const world = mesh.getWorldMatrix();
    for (let i = 0; i < positions.length; i += 3) {
      Vector3.TransformCoordinatesFromFloatsToRef(
        positions[i],
        positions[i + 1],
        positions[i + 2],
        world,
        a
      );
      a.toArray(positions, i);
    }
    for (let i = 0; i < indices.length; i += 3) {
      Vector3.FromArrayToRef(positions, indices[i] * 3, a);
      Vector3.FromArrayToRef(positions, indices[i + 1] * 3, b);
      Vector3.FromArrayToRef(positions, indices[i + 2] * 3, c);
      const hit = ray.intersectsTriangle(a, b, c);
      if (hit && hit.distance >= 0 && hit.distance < closest) {
        closest = hit.distance;
        selected = mesh.metadata.parts[indices[i]];
      }
    }
  }
  return selected;
}

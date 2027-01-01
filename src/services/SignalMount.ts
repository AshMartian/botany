import { Ray, Vector3, type TransformNode } from '@babylonjs/core';

// Work in model coordinates so a rotated or travelling station keeps its mount.
// Probe the casing, skipping cargo, moving wheels and turbine blades.
export function signalMount(root: TransformNode, blueprint: string) {
  // A second status beacon on the luminaire would obscure its beam and glow even when off.
  if (blueprint === 'floodlight_01') return;
  // Keep the service beacon on the fixed pedestal, clear of every petal pose.
  if (blueprint === 'solar_array_01') return { seat: new Vector3(0.43, 0.155, 0), rise: 0.48 };
  // The mirror face must stay clear. Mount on the right service cabinet.
  if (blueprint === 'solar_mirror_01') return { seat: new Vector3(1.99, 1.08, 0.7), rise: 0.48 };
  // Organic walls move as buds inflate. Anchor the lamp on the ground beside the entrance.
  if (blueprint === 'living_dome_01') return { seat: new Vector3(2.12, -0.025, 8), rise: 0.94 };
  const world = root.computeWorldMatrix(true),
    inverse = world.clone().invert();
  const meshes = root
    .getChildMeshes()
    .filter(
      (m) =>
        m.isVisible &&
        m.isEnabled() &&
        m.metadata?.buildingId &&
        !m.metadata.roverWheel &&
        !m.parent?.name.endsWith('_rotorHub') &&
        !m.metadata.machineSignal &&
        m.getTotalVertices() > 0
    );
  if (!meshes.length) return;
  const low = Vector3.One().scale(Infinity),
    high = Vector3.One().scale(-Infinity);
  const local = Vector3.Zero();
  for (const m of meshes) {
    m.computeWorldMatrix(true);
    // Transform the original corners, not an expanded world-aligned box.
    for (const v of m.getBoundingInfo().boundingBox.vectorsWorld) {
      Vector3.TransformCoordinatesToRef(v, inverse, local);
      low.minimizeInPlace(local);
      high.maximizeInPlace(local);
    }
  }
  const width = high.x - low.x,
    depth = high.z - low.z,
    height = high.y - low.y;
  if (!Number.isFinite(height)) return;
  const bench = blueprint === 'replicator_01';
  const down = Vector3.TransformNormal(Vector3.Down(), world).normalize();
  const ceiling = bench ? low.y + height * 0.46 : high.y + 0.2;
  let seat: Vector3 | undefined;
  let best = -Infinity;
  // A narrow workbench needs a rear corner outside the moving arm. For
  // irregular roofs, prefer a slightly inset support over an exposed edge.
  for (const inset of [0.12, 0.23, 0.36, 0.5]) {
    for (const [u, v] of [
      [1, 1],
      [1, 0],
      [0, 1],
      [0, 0],
    ]) {
      const x = low.x + width * (u ? 1 - inset : inset),
        z = low.z + depth * (v ? 1 - inset : inset);
      const origin = Vector3.TransformCoordinates(new Vector3(x, ceiling, z), world);
      const ray = new Ray(origin, down, height + 1);
      let point: Vector3 | undefined;
      for (const m of meshes) {
        const box = m.getBoundingInfo().boundingBox;
        if (!ray.intersectsBoxMinMax(box.minimumWorld, box.maximumWorld)) continue;
        const hit = ray.intersectsMesh(m);
        if (hit.hit && hit.pickedPoint && hit.distance < ray.length) {
          ray.length = hit.distance;
          point = hit.pickedPoint;
        }
      }
      if (!point) continue;
      const p = Vector3.TransformCoordinates(point, inverse);
      const score = (p.y - low.y) / Math.max(0.1, height) - 0.62 * inset;
      if (score > best) {
        best = score;
        seat = p;
      }
      if (inset === 0.5) break;
    }
    if (seat && (bench || seat.y > high.y - 0.12)) break;
  }
  // Sparse trusses can miss all vertical probes. Attach to a real vertex.
  if (!seat) {
    for (const mesh of meshes) {
      const positions = mesh.getVerticesData('position');
      if (!positions) continue;
      const matrix = mesh.getWorldMatrix().multiply(inverse);
      for (let i = 0; i < positions.length; i += 3) {
        Vector3.TransformCoordinatesFromFloatsToRef(
          positions[i],
          positions[i + 1],
          positions[i + 2],
          matrix,
          local
        );
        if (!seat || local.y > seat.y) seat = local.clone();
      }
    }
  }
  if (!seat) return;
  seat.y -= 0.025;
  return { seat, rise: Math.min(2.5, Math.max(0.48, high.y - seat.y + 0.23)) };
}

import { buildingRayTest, districtRayScene } from '../building/BuildingBounds';
import { AbstractMesh, Matrix, Mesh, PickingInfo, Ray, Scene, Vector3 } from '@babylonjs/core';

interface Grid {
  resolution: number;
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
  minX: number;
  minZ: number;
  spacingX: number;
  spacingZ: number;
  skirts: boolean;
  faceMap?: Int32Array;
}
export function gridFor(mesh: AbstractMesh): Grid | null {
  const chunk = mesh.metadata?.isTerrainChunk && mesh.metadata.terrainChunk;
  if (
    !(mesh instanceof Mesh) ||
    !chunk ||
    mesh.hasThinInstances ||
    mesh.instances.length ||
    mesh.subMeshes.length !== 1 ||
    !mesh.material
  )
    return null;
  const resolution = chunk.getResolution?.();
  if (!Number.isInteger(resolution) || resolution < 2) return null;
  const positions = chunk.getMutablePositions?.();
  const indices = mesh.metadata?.volumeSourceIndices ?? mesh.getIndices();
  const cells = resolution - 1;
  const mainIndices = cells * cells * 6;
  if (
    !positions ||
    !indices ||
    positions.length < resolution * resolution * 3 ||
    (indices.length !== mainIndices && indices.length !== mainIndices + cells * 24)
  )
    return null;
  const minX = positions[0],
    minZ = positions[2];
  const spacingX = (positions[cells * 3] - minX) / cells;
  const spacingZ = (positions[cells * resolution * 3 + 2] - minZ) / cells;
  if (![minX, minZ, spacingX, spacingZ].every(Number.isFinite) || spacingX <= 0 || spacingZ <= 0)
    return null;
  return {
    resolution,
    positions,
    indices,
    minX,
    minZ,
    spacingX,
    spacingZ,
    skirts: indices.length > mainIndices,
    faceMap: mesh.metadata?.volumeFaceMap,
  };
}

/** Exact indexed triangles, restricted to the regular grid cells a finite ray can reach. */
function pickGrid(mesh: Mesh, grid: Grid, worldRay: Ray, maxDistance: number): PickingInfo | null {
  const world = mesh.computeWorldMatrix();
  const inverse = Matrix.Invert(world);
  const bounded = new Ray(worldRay.origin, worldRay.direction, maxDistance, worldRay.epsilon);
  const ray = Ray.Transform(bounded, inverse);
  if (!Number.isFinite(ray.length) || ray.length < 0) return null;
  const bounds = mesh.getBoundingInfo().boundingBox;
  if (!ray.intersectsBoxMinMax(bounds.minimum, bounds.maximum)) return null;
  const cells = grid.resolution - 1;
  let enter = 0,
    exit = ray.length;
  for (const [origin, direction, low, high] of [
    [ray.origin.x, ray.direction.x, grid.minX, grid.minX + cells * grid.spacingX],
    [ray.origin.z, ray.direction.z, grid.minZ, grid.minZ + cells * grid.spacingZ],
  ]) {
    if (Math.abs(direction) < 1e-12) {
      if (origin < low || origin > high) return null;
    } else {
      const a = (low - origin) / direction,
        b = (high - origin) / direction;
      enter = Math.max(enter, Math.min(a, b));
      exit = Math.min(exit, Math.max(a, b));
      if (enter > exit) return null;
    }
  }
  const x0 = ray.origin.x + ray.direction.x * enter,
    x1 = ray.origin.x + ray.direction.x * exit;
  const z0 = ray.origin.z + ray.direction.z * enter,
    z1 = ray.origin.z + ray.direction.z * exit;
  // Include adjacent cells to preserve Babylon's barycentric edge tolerance and shared edges.
  const firstX = Math.max(0, Math.floor((Math.min(x0, x1) - grid.minX) / grid.spacingX) - 1);
  const lastX = Math.min(cells - 1, Math.floor((Math.max(x0, x1) - grid.minX) / grid.spacingX) + 1);
  const firstZ = Math.max(0, Math.floor((Math.min(z0, z1) - grid.minZ) / grid.spacingZ) - 1);
  const lastZ = Math.min(cells - 1, Math.floor((Math.max(z0, z1) - grid.minZ) / grid.spacingZ) + 1);
  const a = Vector3.Zero(),
    b = Vector3.Zero(),
    c = Vector3.Zero();
  let distance = Infinity,
    faceId = -1,
    bu = 0,
    bv = 0;
  const testPair = (offset: number) => {
    for (let index = offset; index < offset + 6; index += 3) {
      if (grid.faceMap && grid.faceMap[index / 3] < 0) continue;
      Vector3.FromArrayToRef(grid.positions, grid.indices[index] * 3, a);
      Vector3.FromArrayToRef(grid.positions, grid.indices[index + 1] * 3, b);
      Vector3.FromArrayToRef(grid.positions, grid.indices[index + 2] * 3, c);
      const hit = ray.intersectsTriangle(a, b, c);
      if (hit && Number.isFinite(hit.distance) && hit.distance < distance) {
        distance = hit.distance;
        faceId = grid.faceMap ? grid.faceMap[index / 3] : index / 3;
        bu = hit.bu ?? 0;
        bv = hit.bv ?? 0;
      }
    }
  };
  const skirtStart = cells * cells * 6;
  for (let z = firstZ; z <= lastZ; z++)
    for (let x = firstX; x <= lastX; x++) {
      testPair((z * cells + x) * 6);
      if (grid.skirts) {
        if (z === 0) testPair(skirtStart + x * 6);
        if (z === cells - 1) testPair(skirtStart + cells * 6 + x * 6);
        if (x === 0) testPair(skirtStart + cells * 12 + z * 6);
        if (x === cells - 1) testPair(skirtStart + cells * 18 + z * 6);
      }
    }
  if (faceId < 0) return null;
  const point = Vector3.TransformCoordinates(ray.origin.add(ray.direction.scale(distance)), world);
  const result = new PickingInfo();
  result.hit = true;
  result.pickedMesh = mesh;
  result.pickedPoint = point;
  result.distance = Vector3.Distance(worldRay.origin, point);
  result.faceId = faceId;
  result.subMeshFaceId = faceId;
  result.subMeshId = 0;
  result.bu = bu;
  result.bv = bv;
  result.ray = worldRay;
  return result;
}

/** Nearest objects and terrain share the same reach, eligibility and occlusion ordering. */
export function pickWorldRay(
  scene: Scene,
  ray: Ray,
  predicate: (mesh: AbstractMesh) => boolean
): PickingInfo | null {
  if (
    !Number.isFinite(ray.length) ||
    // Long vertical resource probes still cover only a single grid column.
    (ray.length > 64 && (ray.direction.x !== 0 || ray.direction.z !== 0)) ||
    ray.length <= 0 ||
    ray.epsilon > 0.01 ||
    Math.abs(ray.direction.lengthSquared() - 1) > 1e-6
  )
    return scene.pickWithRay(ray, predicate, false);
  const grids: Array<{ mesh: Mesh; grid: Grid; order: number }> = [];
  const view = districtRayScene(scene, ray.origin, ray.direction, ray.length);
  const inRange = view ? null : buildingRayTest(ray.origin, ray.direction, ray.length);
  // Babylon tests the infinite ray against local bounds before visiting
  // triangles. Cull rigid world boxes beyond the finite segment first.
  const end = ray.origin.add(ray.direction.scale(ray.length));
  const low = Vector3.Minimize(ray.origin, end);
  const high = Vector3.Maximize(ray.origin, end);
  const singleCamera = (scene.activeCameras?.length ?? 0) < 2;
  const ordinary = (view ?? scene).pickWithRay(
    ray,
    (mesh) => {
      // Avoid per-mesh predicates, matrix inversions and triangle tests
      // when the entire building is beyond the finite reach of this ray.
      if ((inRange && !inRange(mesh)) || !predicate(mesh)) return false;
      if (
        singleCamera &&
        (mesh instanceof Mesh || mesh.isAnInstance) &&
        !mesh.hasThinInstances &&
        !mesh.skeleton &&
        !mesh.morphTargetManager &&
        !mesh.doNotSyncBoundingInfo &&
        (mesh.getClassName() === 'Mesh' || mesh.getClassName() === 'InstancedMesh') &&
        !mesh.isWorldMatrixCameraDependent() &&
        (!(mesh instanceof Mesh) || !mesh.isUnIndexed) &&
        (mesh.isAnInstance || mesh.getTotalVertices() > 128)
      ) {
        mesh.computeWorldMatrix();
        const box = mesh.getBoundingInfo().boundingBox;
        const a = box.minimumWorld,
          b = box.maximumWorld;
        const pad = 0.001 + 2 * ray.epsilon * Math.max(b.x - a.x, b.y - a.y, b.z - a.z);
        if (
          a.x > high.x + pad ||
          a.y > high.y + pad ||
          a.z > high.z + pad ||
          b.x < low.x - pad ||
          b.y < low.y - pad ||
          b.z < low.z - pad
        )
          return false;
      }
      const grid = gridFor(mesh);
      if (grid) {
        grids.push({ mesh: mesh as Mesh, grid, order: scene.meshes.indexOf(mesh) });
        return false;
      }
      return true;
    },
    false
  );
  let closest = ordinary?.hit ? ordinary : null;
  let closestOrder = closest?.pickedMesh ? scene.meshes.indexOf(closest.pickedMesh) : Infinity;
  for (const { mesh, grid, order } of grids) {
    const hit = pickGrid(mesh, grid, ray, Math.min(ray.length, closest?.distance ?? ray.length));
    if (
      hit &&
      (!closest ||
        hit.distance < closest.distance ||
        (hit.distance === closest.distance && order < closestOrder))
    ) {
      closest = hit;
      closestOrder = order;
    }
  }
  return closest ?? ordinary;
}

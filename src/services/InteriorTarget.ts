import {
  Ray,
  Vector3,
  type AbstractMesh,
  type PickingInfo,
  type TransformNode,
} from '@babylonjs/core';
import { models as livingDomes } from '@/models/biology/FungalGeometry';
import { mushroomForm, wallRadius } from '@/models/biology/DomeProfile';
import { floorExtension } from '@/models/building/FactoryLayout';
import {
  BAY,
  GRID,
  BASEMENT_FLOOR,
  cell,
  neighbour,
  floorY,
  floorHeight,
} from '@/models/building/FloorPlan';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';

const rooms = new Set([
  'industrial_factory_01',
  'residential_tower_01',
  'habitat_dome_01',
  'commons_01',
  'mycelium_dome_01',
  'living_dome_01',
  'hydroponics_01',
]);

// A room's bounding box surrounds the very objects we want to tap.
export function isRoomMesh(mesh: AbstractMesh) {
  return rooms.has(mesh.metadata?.blueprintId);
}

function roomSurface(mesh: AbstractMesh) {
  const m = mesh.metadata;
  return (
    m?.type === 'placedBuilding' &&
    isRoomMesh(mesh) &&
    !m.station &&
    !m.controlConsole &&
    m.factoryBay === undefined &&
    !m.internalConveyor &&
    !m.internalLoad &&
    !m.inlet &&
    !m.siteLineId &&
    !m.routeSignal
  );
}

function perimeter(floor: string, point: Vector3) {
  // Only exposed edges count. A partition between occupied bays is never a wall target.
  let distance = Infinity;
  for (let i = 0; i < floor.length; i++) {
    if (floor[i] === '.') continue;
    const c = cell(i);
    for (let side = 0; side < 4; side++) {
      const other = neighbour(i, side);
      if (other >= 0 && floor[other] !== '.') continue;
      const along = side % 2 ? point.z - c.z : point.x - c.x;
      const across = side % 2 ? point.x - c.x : point.z - c.z;
      const edge = side < 2 ? BAY / 2 : -BAY / 2;
      distance = Math.min(
        distance,
        Math.hypot(across - edge, Math.max(0, Math.abs(along) - BAY / 2))
      );
    }
  }
  return distance;
}

function roomAt(root: TransformNode, foot: Vector3) {
  const { blueprintId, buildingId, expanded } = root.metadata;
  if (blueprintId === 'residential_tower_01') {
    const floors = useBuildingStore().sitesById.get(buildingId)?.floorPlan?.floors;
    if (floors) {
      const level =
        foot.y < -0.4 ? -1 : floors.findIndex((_, i) => foot.y < floorY(i) + floorHeight(i) - 0.1);
      const floor = level < 0 ? BASEMENT_FLOOR : floors[level];
      const index = (n: number) => Math.floor(n / BAY + GRID / 2);
      return {
        contains(p: Vector3) {
          const x = index(p.x),
            z = index(p.z);
          return (
            x >= 0 &&
            x < GRID &&
            z >= 0 &&
            z < GRID &&
            floor[z * GRID + x] !== '.' &&
            p.y >= floorY(level) - 0.5 &&
            p.y < floorY(level) + floorHeight(level)
          );
        },
        wall: (p: Vector3) =>
          perimeter(floor, p) < 0.32 &&
          p.y > floorY(level) + 0.12 &&
          p.y < floorY(level) + floorHeight(level) - 0.3,
      };
    }
  }
  if (blueprintId === 'industrial_factory_01' || blueprintId === 'residential_tower_01') {
    const factory = blueprintId === 'industrial_factory_01';
    const x = factory ? 6.4 + floorExtension(expanded) : 4.05;
    const z = factory ? 5.4 : 4.05;
    const top = factory ? 5.97 : 3.98;
    const gap = (p: Vector3) => Math.min(x - Math.abs(p.x), z - Math.abs(p.z));
    return {
      contains: (p: Vector3) => gap(p) >= 0 && p.y >= -0.4 && p.y < top,
      wall: (p: Vector3) => Math.abs(gap(p)) <= 0.46 && p.y > 0.15 && p.y < top - 0.3,
    };
  }
  const forest = blueprintId === 'mycelium_dome_01';
  const living = blueprintId === 'living_dome_01';
  const soy = blueprintId === 'hydroponics_01';
  // Actual shell profiles, excluding the larger plot, entrance ramp and trim.
  const radius = forest ? 10.25 : soy ? 1.83 : 2.8;
  const spring = forest ? 3.1 : soy ? 0.42 : 1.32;
  const height = forest ? 9.45 : radius;
  const gap = (p: Vector3) => {
    const r = living
      ? wallRadius(p.y)
      : radius * Math.sqrt(Math.max(0, 1 - (Math.max(0, p.y - spring) / height) ** 2));
    return r - Math.hypot(p.x, p.z);
  };
  return {
    contains: (p: Vector3) => p.y >= -0.4 && gap(p) > 0,
    wall: (p: Vector3) =>
      Math.abs(gap(p)) <= 0.38 && p.y > 0.4 && p.y < (living ? 6.7 : spring + height * 0.55),
  };
}

/** Resolve once, before publishing either a card or an action. A rejected surface
 * still occludes objects behind it. Only a camera outside its own room can retry. */
export function interiorTarget(
  hit: PickingInfo | null,
  repick: (ray: Ray) => PickingInfo | null,
  previous?: string,
  ray: Ray | null | undefined = hit?.ray
): PickingInfo | null {
  const mesh = hit?.pickedMesh;
  if (!mesh || !hit?.pickedPoint || !roomSurface(mesh)) return hit;
  const foot = mesh.getScene().getMeshByName('playerFoot_' + usePlayerStore().selfPlayerId);
  if (!foot) return hit;
  let root: TransformNode = mesh;
  for (let node = mesh.parent; node; node = node.parent) {
    if (node.metadata?.buildingId === mesh.metadata.buildingId) root = node as TransformNode;
  }
  // A growing daughter dome moves and scales independently of its foundation.
  const dome = livingDomes.get(root);
  if (dome && !mushroomForm(dome.veins.growth).opening) return hit;
  const frame = dome?.bell ?? root;
  const inverse = frame.getWorldMatrix().clone().invert();
  const local = (p: Vector3) => Vector3.TransformCoordinates(p, inverse);
  const player = local(foot.position);
  const room = roomAt(root, player);
  if (!room?.contains(player)) return hit;
  if (ray && !room.contains(local(ray.origin))) {
    // Third-person boom outside the shell. Resume the same sightline at the
    // avatar, retaining the original camera distance and reach.
    const depth = Vector3.Dot(
      foot.position.add(new Vector3(0, 1.4, 0)).subtract(ray.origin),
      ray.direction
    );
    const start = ray.origin.add(ray.direction.scale(depth));
    if (hit.distance < depth && depth < ray.length && room.contains(local(start))) {
      const next = repick(new Ray(start, ray.direction, ray.length - depth));
      if (next?.hit) next.distance += depth;
      return interiorTarget(next, repick, previous, null);
    }
  }
  const p = hit.pickedPoint;
  const reach = previous === mesh.metadata.buildingId ? 1.8 : 1.5;
  if (
    Math.hypot(p.x - foot.position.x, p.z - foot.position.z) > reach ||
    Math.abs(p.y - foot.position.y) > 2.8 ||
    !room.wall(local(p))
  )
    return null;
  const normal = hit.getNormal(true, false);
  return normal && Math.abs(normal.y) < 0.65 ? hit : null;
}

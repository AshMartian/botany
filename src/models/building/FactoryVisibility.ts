import { AbstractMesh, Camera, Matrix, Scene, TransformNode, Vector3 } from '@babylonjs/core';

import { floorExtension } from './FactoryLayout';
interface Room {
  root: TransformNode;
  doors: TransformNode[];
  equipment: Set<AbstractMesh>;
  visible: boolean;
}

// A drone inspecting an open roof must see its workcells even at portrait zoom.
const cutaways = new WeakSet<TransformNode>();
export function setCutaway(root: TransformNode, open: boolean) {
  if (open) cutaways.add(root);
  else cutaways.delete(root);
}
export function hasCutaway(root: TransformNode) {
  return cutaways.has(root);
}
const interiors = new WeakMap<Scene, Map<TransformNode, Room>>();

// Both utility representations draw the same surfaces. Use the completed
// selection to choose the cheaper bounds for the next frame, without changing
// masks partway through Babylon's active mesh selection.
const utilityViews = new WeakMap<Scene, (sealed: boolean) => void>();
export function observeUtilityView(scene: Scene, select: (sealed: boolean) => void) {
  utilityViews.set(scene, select);
}

export function trackEquipment(root: TransformNode, cell: TransformNode, meshes: AbstractMesh[]) {
  const room = interiors.get(root.getScene())?.get(root);
  if (!room) return;
  for (const m of meshes) {
    room.equipment.add(m);
    m.isVisible = room.visible;
  }
  cell.onDisposeObservable.addOnce(() => {
    for (const m of meshes) room.equipment.delete(m);
  });
}

/**
 * The factory shell has solid walls, slab and ceiling. While sealed, the
 * furthest potentially visible point is a room corner. Restrict Babylon's
 * main-view visibility test, without changing projection, depth precision,
 * shadow caster lists, reflection passes, collision or simulation.
 */
export function trackFactoryRoom(root: TransformNode, doors: TransformNode[]) {
  const scene = root.getScene();
  let rooms = interiors.get(scene);
  if (!rooms) {
    rooms = new Map();
    interiors.set(scene, rooms);
    install(scene, rooms);
    scene.onDisposeObservable.addOnce(() => interiors.delete(scene));
  }
  const registry = rooms;
  registry.set(root, { root, doors, equipment: new Set(), visible: true });
  root.onDisposeObservable.addOnce(() => registry.delete(root));
}

function install(scene: Scene, rooms: Map<TransformNode, Room>) {
  const inverse = Matrix.Identity(),
    eye = Vector3.Zero(),
    normal = Vector3.Zero();
  // Skip sealed equipment beyond the whole building's bounding sphere.
  // Keep the physical instances enabled so a remote survey camera cannot
  // turn off collisions for a player still inside the factory.
  scene.onBeforeRenderObservable.add(() => {
    const cam = scene.activeCamera;
    if (!cam) return;
    const position = cam.parent ? cam.globalPosition : cam.position;
    for (const room of rooms.values()) {
      if (!room.equipment.size) continue;
      const visible =
        hasCutaway(room.root) ||
        cam.mode !== Camera.PERSPECTIVE_CAMERA ||
        !!scene.clipPlane ||
        Vector3.DistanceSquared(position, room.root.position) <=
          (18 + floorExtension(room.root.metadata?.expanded)) ** 2 ||
        room.doors.some((d) => d.position.x !== 0 || !d.isEnabled());
      if (visible === room.visible) continue;
      room.visible = visible;
      for (const mesh of room.equipment) mesh.isVisible = visible;
    }
  });
  let saved: number | undefined;
  scene.onBeforeActiveMeshesEvaluationObservable.add(() => {
    const cam = scene.activeCamera;
    const far = scene.frustumPlanes?.[1];
    if (
      !cam ||
      !far ||
      cam.mode !== Camera.PERSPECTIVE_CAMERA ||
      cam.isRigCamera ||
      scene.getEngine().useReverseDepthBuffer ||
      scene.clipPlane ||
      !rooms.size
    )
      return;
    // Leave a full near-plane diagonal of clearance to prevent clipping through a wall.
    const aspect = scene.getEngine().getAspectRatio(cam);
    const tangent = Math.tan(cam.fov / 2);
    const pad = 0.06 + cam.minZ * Math.hypot(1, tangent, tangent * Math.max(aspect, 1 / aspect));
    for (const { root, doors } of rooms.values()) {
      if (
        hasCutaway(root) ||
        Vector3.DistanceSquared(cam.globalPosition, root.position) >
          (11 + floorExtension(root.metadata?.expanded)) ** 2 ||
        doors.some((d) => d.position.x !== 0 || !d.isEnabled()) ||
        !root.isEnabled()
      )
        continue;
      root.computeWorldMatrix().invertToRef(inverse);
      Vector3.TransformCoordinatesToRef(cam.globalPosition, inverse, eye);
      const extra = floorExtension(root.metadata?.expanded);
      if (
        Math.abs(eye.x) > 6.14 + extra - pad ||
        Math.abs(eye.z) > 5.13 - pad ||
        eye.y < 0.072 + pad ||
        eye.y > 5.7 - pad
      )
        continue;
      // Factory placements are rigid transforms. Project all three half-extents
      // onto the camera axis and include the full wall thickness.
      Vector3.TransformNormalToRef(far.normal, inverse, normal);
      const reach =
        Vector3.Dot(normal, eye) +
        (6.5 + extra) * Math.abs(normal.x) +
        5.5 * Math.abs(normal.z) +
        6 * Math.max(0, -normal.y);
      const distance = far.dotCoordinate(cam.globalPosition);
      if (distance > reach) {
        saved = far.d;
        far.d -= distance - reach;
      }
      return;
    }
  });
  scene.onAfterActiveMeshesEvaluationObservable.add(() => {
    utilityViews.get(scene)?.(saved !== undefined);
    if (saved === undefined) return;
    scene.frustumPlanes[1].d = saved;
    saved = undefined;
  });
}

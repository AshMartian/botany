import {
  type AbstractMesh,
  Matrix,
  type Scene,
  type TransformNode,
  Vector3,
} from '@babylonjs/core';
import { toRaw } from 'vue';

type Visitor = { x: number; y: number; z: number };
type Door = {
  root: TransformNode;
  panels: TransformNode[];
  z: number;
  offset: number;
  stroke?: number;
  range?: number;
};
const occupants = new WeakMap<Scene, Visitor[]>();
export function reportOccupants(scene: Scene, crew: Visitor[]) {
  occupants.set(toRaw(scene), crew);
}
// Includes middle-distance silhouettes as well as articulated residents.
export function crewVisitors(scene: Scene): readonly Visitor[] {
  return occupants.get(toRaw(scene)) ?? [];
}
const proximity = new WeakMap<Scene, number>();
export function doorwayInfluence(scene: Scene) {
  return proximity.get(toRaw(scene)) ?? 0;
}
const airlocks = new WeakMap<Scene, Set<Door>>();
function register(scene: Scene) {
  const registry = new Set<Door>();
  airlocks.set(scene, registry);
  const feet = new Set<AbstractMesh>();
  const add = (m: AbstractMesh) => {
    if (m.name.startsWith('playerFoot_')) feet.add(m);
  };
  scene.meshes.forEach(add);
  scene.onNewMeshAddedObservable.add(add);
  scene.onMeshRemovedObservable.add((m) => {
    feet.delete(m);
  });
  const inverse = Matrix.Identity(),
    local = Vector3.Zero();
  const visitors: Visitor[] = [];
  scene.onBeforeRenderObservable.add(() => {
    proximity.set(scene, 0);
    if (!registry.size) return;
    visitors.length = 0;
    for (const foot of feet)
      if (foot.isEnabled() && !foot.isDisposed()) visitors.push(foot.getAbsolutePosition());
    const head = toRaw(globalThis.camera?.meshHead);
    if (head && !head.isDisposed() && toRaw(head.getScene()) === scene)
      visitors.push(head.getAbsolutePosition());
    // Scene previews have no avatar. The survey camera never drives live doors.
    if (!visitors.length && scene.activeCamera) visitors.push(scene.activeCamera.globalPosition);
    const crew = occupants.get(scene);
    if (crew) visitors.push(...crew);
    const dt = Math.min(100, scene.getEngine().getDeltaTime() || 16.67) / 1000;
    for (const lock of registry) {
      if (!lock.root.isEnabled()) continue;

      const center = lock.root.getAbsolutePosition();
      const range = lock.range ?? 3.8;
      const hold = lock.offset > 0 ? 0.46 : 0;
      let near = false,
        ready = false;
      // A shoulder offset wider than the remaining clearance hides the suit
      // behind a jamb. Ease into a centred follow shot on either approach.
      if (lock.stroke && head && !head.isDisposed()) {
        const h = head.position;
        const dist2 = (h.x - center.x) ** 2 + (h.z - center.z) ** 2;
        if (dist2 < 25 && h.y > center.y && h.y < center.y + 3.35) {
          const weight = Math.min(1, (5 - Math.sqrt(dist2)) * 0.53);
          proximity.set(scene, Math.max(proximity.get(scene) ?? 0, weight));
        }
      }
      for (const v of visitors) {
        if (
          Math.abs(center.x - v.x) > 11 ||
          Math.abs(center.z - v.z) > 11 ||
          Math.abs(center.y - v.y) > 5
        )
          continue;
        if (!ready) {
          lock.root.computeWorldMatrix().invertToRef(inverse);
          ready = true;
        }
        Vector3.TransformCoordinatesFromFloatsToRef(v.x, v.y, v.z, inverse, local);
        if (
          Math.abs(local.z - lock.z) < range + hold &&
          Math.abs(local.x) < (lock.stroke ? 1.35 : 2.12) + hold &&
          local.y > -0.55 &&
          local.y < (lock.stroke ? 3.05 : 4.65)
        ) {
          near = true;
          break;
        }
      }
      const next = near ? Math.min(1, lock.offset + dt * 3.5) : Math.max(0, lock.offset - dt * 1.7);
      if (next === lock.offset) continue;
      lock.offset = next;
      const travel = (lock.stroke ?? 1.54) * next * next * (3 - 2 * next);
      lock.panels[0].position.x = -travel;
      lock.panels[1].position.x = travel;
    }
  });
  scene.onDisposeObservable.addOnce(() => {
    airlocks.delete(scene);
    occupants.delete(scene);
  });
  return registry;
}
export function animateDoor(door: Door) {
  const scene = toRaw(door.root.getScene());
  const registry = airlocks.get(scene) ?? register(scene);
  registry.add(door);
  door.root.onDisposeObservable.addOnce(() => registry.delete(door));
}

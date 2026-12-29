import { buildBorerDeck } from './BorerDeck';
import {
  Camera,
  Color3,
  FreeCamera,
  PointLight,
  Quaternion,
  Scene,
  Vector3,
} from '@babylonjs/core';
import { ref, toRaw } from 'vue';
import { buildBorerRig } from '@/models/building/BorerRig';
import { bearingDelta, BORE_STEP, directionTo, type BorerState } from '@/models/machines/Borer';
import type { WorldPoint } from '@/models/machines/Spatial';
import { activeOreFrame, orePointInFrame, orePointToEngine } from '@/models/terrain/OreCoordinates';
import { useProductionStore } from '@/stores/productionStore';
import { useBorerStore } from '@/stores/borerStore';

export const lookingBack = ref(false);
const rad = Math.PI / 180;
const distance = (a: WorldPoint, b: WorldPoint) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
function point(a: WorldPoint, b: WorldPoint, t: number) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
}

/** Walk backwards along the excavated centreline. Camera and work light stay
 * inside the bend even if the operator changes the head angle while parked. */
export function chasePoint(trail: WorldPoint[], end: WorldPoint, heading: number, back: number) {
  let a = end;
  for (let i = trail.length - 2; i >= 0; i--) {
    const b = trail[i],
      d = distance(a, b);
    if (d >= back && d > 0) return point(a, b, back / d);
    a = b;
    back -= d;
  }
  const yaw = trail.length > 1 ? directionTo(trail[0], trail[1]).heading : heading;
  return { x: a.x - Math.sin(yaw * rad) * back, y: a.y, z: a.z - Math.cos(yaw * rad) * back };
}

const engine = (p: WorldPoint) => orePointToEngine(orePointInFrame(p));

class Vehicle {
  readonly deck: ReturnType<typeof buildBorerDeck>;
  readonly rig: ReturnType<typeof buildBorerRig>;
  position: WorldPoint;
  private previous: WorldPoint;
  private path: WorldPoint[];
  private length: number;
  private goal: WorldPoint;
  private elapsed = 1;
  private sign = 1;
  private yaw: number;
  private headYaw: number;
  private readonly body = Quaternion.Identity();
  private readonly head = Quaternion.Identity();
  private pitch: number;
  private tilt: number;
  constructor(scene: Scene, id: string, b: BorerState) {
    this.rig = buildBorerRig(scene, id);
    this.deck = buildBorerDeck(scene, id);
    this.length = b.trail.length;
    this.path = b.trail;
    this.position = this.goal = this.previous = b.trail[this.length - 1];
    this.yaw = this.headYaw = b.heading;
    this.rig.cradle.rotationQuaternion = Quaternion.Identity();
    this.pitch = b.pitch;
    this.tilt = this.length > 1 ? directionTo(b.trail[this.length - 2], this.position).pitch : 0;
  }
  update(b: BorerState, dt: number, heading: number, pitch: number) {
    const n = b.trail.length,
      end = b.trail[n - 1];
    if (distance(this.goal, end) > 0.001) {
      this.previous = this.position;
      this.sign = n >= this.length ? 1 : -1;
      this.length = n;
      this.elapsed = distance(this.position, end) > BORE_STEP * 2 ? 1 : 0;
      this.goal = end;
    }
    // Interpolate only committed metres. Power loss, a full hold or a rejected
    // cut cannot move the vehicle or turn the tread through untouched terrain.
    this.rig.setCutting(!!b.cutting && this.sign > 0 && this.elapsed < 1 && dt > 0);
    if (this.elapsed < 1) {
      this.elapsed = Math.min(1, this.elapsed + dt);
      const next = point(this.previous, this.goal, this.elapsed);
      this.rig.advance(distance(this.position, next) * this.sign);
      this.position = next;
    } else this.position = this.goal;
    // Keep the deck under the tracks until the rig clears a reversed segment.
    this.path = this.sign < 0 && this.elapsed < 1 ? [...b.trail, this.previous] : b.trail;
    this.deck.update(this.path === b.trail ? b : { ...b, trail: this.path });
    const turn = 1 - Math.exp(-12 * dt);
    const grade = n > 1 ? directionTo(b.trail[n - 2], end) : undefined;
    this.yaw += bearingDelta(this.yaw, grade?.heading ?? heading) * turn;
    this.headYaw += bearingDelta(this.headYaw, heading) * turn;
    this.pitch += (pitch - this.pitch) * turn;
    this.tilt += ((grade?.pitch ?? 0) - this.tilt) * (1 - Math.exp(-5 * dt));
    const root = this.rig.root;
    root.position.copyFrom(engine(this.position));
    root.rotation.set(-this.tilt * rad, this.yaw * rad, 0);
    // The tracks follow the committed deck. The head independently previews
    // the next cut, including simultaneous turns and changes in grade.
    const local = this.rig.cradle.rotationQuaternion;
    if (local) {
      Quaternion.RotationYawPitchRollToRef(root.rotation.y, root.rotation.x, 0, this.body);
      Quaternion.RotationYawPitchRollToRef(this.headYaw * rad, -this.pitch * rad, 0, this.head);
      this.body.conjugateInPlace().multiplyToRef(this.head, local);
    }
  }
  get steps() {
    return this.length - 1 - this.sign * (1 - this.elapsed);
  }
  behind(back: number) {
    return engine(chasePoint(this.path, this.position, this.yaw, back));
  }
}

class CabCamera {
  private readonly original: Camera | null;
  private readonly camera: FreeCamera;
  private readonly lamp: PointLight;
  private readonly fill: PointLight;
  constructor(
    private scene: Scene,
    vehicle: Vehicle
  ) {
    this.original = scene.activeCamera;
    this.camera = new FreeCamera('TBM-1 chase', Vector3.Zero(), scene);
    this.camera.minZ = 0.08;
    this.camera.maxZ = this.original?.maxZ ?? 500;
    this.camera.inputs.clear();
    this.lamp = new PointLight('TBM-1 work lights', Vector3.Zero(), scene);
    this.lamp.diffuse = new Color3(1, 0.79, 0.54);
    this.lamp.range = 7;
    // The luminaire sits just above its own housing. Illuminate the rock
    // without washing out the enamel, or the polished guide strips below.
    this.lamp.excludedMeshes = vehicle.rig.root.getChildMeshes();
    this.lamp.specular.setAll(0.05);
    this.fill = new PointLight('TBM-1 marker lights', Vector3.Zero(), scene);
    this.fill.diffuse = new Color3(0.56, 0.78, 1);
    this.fill.range = 9;
    this.fill.specular.setAll(0.05);
    scene.activeCamera = this.camera;
  }
  frame(vehicle: Vehicle) {
    const camera = this.camera;
    const engine = this.scene.getEngine();
    const portrait = engine.getRenderWidth() < engine.getRenderHeight();
    const rear = lookingBack.value;
    const base = vehicle.rig.root.position;
    const back = vehicle.behind(portrait ? 6.3 : 5.4);
    const surface = Math.max(0, 1 - vehicle.steps / 4);
    this.lamp.intensity = 32 - surface * 29;
    this.fill.intensity = 13 - surface * 9;
    const offset = 0.44 + surface * (portrait ? 0.44 : 1.24);
    const angle = Math.atan2(base.x - back.x, base.z - back.z);
    const eye = back
      .clone()
      .addInPlaceFromFloats(
        Math.cos(angle) * offset,
        3.27 + surface * 1.2,
        -Math.sin(angle) * offset
      );
    camera.position.copyFrom(rear ? vehicle.behind(0.77).addInPlaceFromFloats(0, 2.94, 0) : eye);
    const target = rear
      ? vehicle.behind(6.8).addInPlaceFromFloats(0, 1.15, 0)
      : base.clone().addInPlaceFromFloats(0, 1.39, 0);
    camera.fov = rear ? 1.31 : portrait ? 1.46 : 1.16;
    camera.setTarget(target);
    this.lamp.position.copyFrom(base).addInPlaceFromFloats(0, 2.97, 0);
    this.fill.position.copyFrom(vehicle.behind(3)).addInPlaceFromFloats(0, 2.21, 0);
  }
  dispose() {
    if (this.scene.activeCamera === this.camera)
      this.scene.activeCamera = this.original?.isDisposed() ? null : this.original;
    this.camera.dispose();
    this.lamp.dispose();
    this.fill.dispose();
  }
}

/** The surface dock remains the authority for the route. Stream only the
 * machine's visible representation, even while auto is running unattended. */
export function startBorerView(scene: Scene) {
  const production = useProductionStore(),
    cab = useBorerStore();
  const vehicles = new Map<string, Vehicle>();
  let units: typeof production.data.units | undefined;
  let ids: string[] = [];
  let camera: CabCamera | undefined;
  scene.onBeforeRenderObservable.add(() => {
    const current = toRaw(production.data.units);
    if (current !== units) {
      units = current;
      ids = Object.keys(units).filter((id) => units?.[id].borer);
    }
    if (cab.activeId && !ids.includes(cab.activeId) && current[cab.activeId]?.borer)
      ids.push(cab.activeId);
    if (!ids.length && !camera && !vehicles.size) return;
    const dt = Math.max(0, Math.min(0.24, scene.getEngine().getDeltaTime() / 1000));
    const live = new Set<string>();
    for (const id of ids) {
      const b = current[id]?.borer;
      if (!b || activeOreFrame() !== 'raster') continue;
      const active = id === cab.activeId;
      const next = engine(b.trail[b.trail.length - 1]);
      if (!active && Math.hypot(next.x, next.z) > 250) continue;
      live.add(id);
      let vehicle = vehicles.get(id);
      if (!vehicle) {
        vehicle = new Vehicle(scene, id, b);
        vehicles.set(id, vehicle);
      }
      vehicle.update(
        b,
        dt,
        active && !b.auto ? cab.heading : b.heading,
        active && !b.auto ? cab.pitch : b.pitch
      );
      if (active) (camera ??= new CabCamera(scene, vehicle)).frame(vehicle);
    }
    for (const [id, v] of vehicles)
      if (!live.has(id)) {
        v.rig.root.dispose();
        v.deck.dispose();
        vehicles.delete(id);
      }
    if (camera && !live.has(cab.activeId)) {
      camera.dispose();
      camera = undefined;
    }
  });
  scene.onDisposeObservable.addOnce(() => {
    camera?.dispose();
    vehicles.clear();
    if (cab.activeId) cab.exit();
  });
}

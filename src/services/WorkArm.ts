import {
  Color3,
  FreeCamera,
  MeshBuilder,
  Quaternion,
  StandardMaterial,
  TransformNode,
  Vector3,
  type Scene,
  type Material,
} from '@babylonjs/core';
import { coatedMetal } from '@/models/scene/SurfaceMaterials';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';
import type { WorldPoint } from '@/models/machines/Spatial';
import WorldManager from '@/models/terrain/WorldManager';
import { shallowReactive } from 'vue';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
import { useColonyStore } from '@/stores/colonyStore';
import { conditionFactor } from '@/models/machines/ServiceJobs';
import { advanceManualArm, manualArmState } from '@/models/terrain/ManualArmMotion';

import { getBackhoeRig, poseBackhoeContact } from '@/models/building/BackhoeRig';
import { backhoeMotion, type ScoopContact } from '@/models/terrain/BackhoeMotion';
import { BackhoeSoilView } from './BackhoeSoilView';
import { TerrCToolMotion, TERR_C_TRAVEL_CONTACT } from './TerrCToolMotion';

export const workArmReady = shallowReactive<Record<string, boolean>>({});
export const workArmVisible = shallowReactive<Record<string, boolean>>({});
export const workArmOwnsRig = shallowReactive<Record<string, boolean>>({});
export const workArmParking = shallowReactive<Record<string, boolean>>({});
export interface WorkArmHandle {
  (): void;
  requestPark(): void;
  isParked(): boolean;
  detach(): void;
}
const actors = new WeakMap<TransformNode, WorkArmHandle>();
export interface ArmPose {
  target: WorldPoint;
  radius: number;
  bucket: boolean;
  cutting: boolean;
  overhead: boolean;
  clock?: number;
  active?: boolean;
  rate?: number;
  travelling?: boolean;
  parking?: boolean;
  /** Only an authoritative saved cut may create visible carried soil. */
  receipt?: { id: string; volume: number };
}
/** The world backhoe, its exact steel profile and its rams remain the same rig
 * across autonomous work, manual crowding and the drill-carriage handoff. */
export function mountWorkArm(
  scene: Scene,
  id: string,
  origin: WorldPoint,
  pose: () => ArmPose | undefined,
  onLost: () => void
) {
  const root = scene.getTransformNodeByName('placed_' + id + '_root');
  const attachment = scene.getTransformNodeByName('placed_' + id + '_backhoe');
  const rig = attachment && getBackhoeRig(attachment);
  const base = WorldManager.getGlobalPlayerPosition();
  if (
    !root?.isEnabled() ||
    !rig ||
    !window.terrainManager?.sampleHeightAtEngine(origin.x - base.x, origin.z - base.z)
  )
    throw Error('Move closer to operate the arm.');
  if (actors.has(root)) throw Error('Terr-C is still securing its attachment.');
  workArmReady[id] = workArmVisible[id] = workArmOwnsRig[id] = false;
  const previous = scene.activeCamera;
  const cam = new FreeCamera('terr-c-tool-camera', Vector3.Zero(), scene);
  cam.minZ = 0.1;
  cam.maxZ = previous?.maxZ ?? 2000;
  cam.fov = 0.82;
  const pivot = new TransformNode('terr-c-boom', scene);
  pivot.position.set(origin.x - base.x, origin.y, origin.z - base.z);
  const ochre = coatedMetal(scene, 'boom paint', '#da702a', 'utility'),
    dark = coatedMetal(scene, 'boom hinge', '#354350'),
    steel = coatedMetal(scene, 'piston steel', '#b9c4c9'),
    gold = coatedMetal(scene, 'cutting lip', '#e9ae4c');
  steel.metallic = 0.76;
  steel.roughness = 0.34;
  const signal = new StandardMaterial('tool projection', scene);
  signal.disableLighting = true;
  signal.emissiveColor = Color3.FromHexString('#65ffe0');
  function box(
    parent: TransformNode,
    material: Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    rx = 0
  ) {
    const m = MeshBuilder.CreateBox('link', { width: w, height: h, depth: d }, scene);
    m.parent = parent;
    m.material = material;
    m.position.set(x, y, z);
    m.rotation.x = rx;
    m.isPickable = false;
    m.receiveShadows = true;
    registerObjectShadow(m);
    return m;
  }
  function pin(
    parent: TransformNode,
    material: Material,
    x: number,
    y: number,
    z: number,
    r: number,
    w: number
  ) {
    const m = MeshBuilder.CreateCylinder(
      'pivot',
      { diameter: r * 2, height: w, tessellation: 18 },
      scene
    );
    m.parent = parent;
    m.material = material;
    m.position.set(x, y, z);
    m.rotation.z = Math.PI / 2;
    m.isPickable = false;
    registerObjectShadow(m);
    return m;
  }
  function rod(material: Material, r: number, parent = pivot) {
    const m = MeshBuilder.CreateCylinder(
      'hydraulic',
      { diameter: r * 2, height: 1, tessellation: 12 },
      scene
    );
    m.parent = parent;
    m.material = material;
    m.isPickable = false;
    registerObjectShadow(m);
    return (a: Vector3, b: Vector3) => {
      const d = b.subtract(a);
      const length = d.length();
      m.setEnabled(length > 0.005);
      if (length <= 0.005) return;
      m.position.copyFrom(a.add(b).scale(0.5));
      m.scaling.y = length;
      m.rotationQuaternion = Quaternion.FromUnitVectorsToRef(
        Vector3.Up(),
        d.normalize(),
        new Quaternion()
      );
    };
  }
  const drill = new TransformNode('cutting head', scene);
  drill.parent = pivot;
  const feed = new TransformNode('boring carriage', scene);
  feed.parent = pivot;
  const shaft = rod(steel, 0.153, feed);
  const stem = rod(steel, 0.137, feed);
  const housing = new TransformNode('drill housing', scene);
  housing.parent = feed;
  pin(housing, ochre, 0, 0, 0, 0.31, 0.58);
  for (let i = 0; i < 4; i++)
    box(housing, i % 2 ? gold : dark, 0, -0.29 - i * 0.13, 0, 0.55, 0.13, 0.51);

  const casing = rod(dark, 0.24, feed);
  for (let i = 0; i < 7; i++)
    pin(drill, i % 2 ? dark : gold, 0, 0.15 * i, 0, 0.46 - 0.025 * i, 0.15).rotation.z = 0;
  for (let i = 0; i < 8; i++) {
    const t = (i * Math.PI) / 4;
    box(drill, steel, 0.32 * Math.sin(t), -0.07, 0.32 * Math.cos(t), 0.19, 0.22, 0.19);
  }
  const ring = MeshBuilder.CreateTorus(
    'tool radius',
    { diameter: 2, thickness: 0.033, tessellation: 64 },
    scene
  );
  ring.material = signal;
  ring.isPickable = false;
  ring.parent = pivot;

  const soil = new BackhoeSoilView(rig);
  let motion: ReturnType<typeof manualArmState> | undefined;
  let heldTarget: WorldPoint | undefined;
  let seenReceipt: string | undefined,
    sampledReceipt = false;
  let accepted:
    | { cut: ScoopContact; next: ScoopContact; volume: number; elapsed: number }
    | undefined;
  let lastContact: Vector3 | undefined, cutStart: Vector3 | undefined;
  let travelController: TerrCToolMotion | undefined,
    travelClock = 0;
  let yaw = NaN,
    armReach = 0,
    spin = 0,
    closed = false,
    tilt = 0,
    entryRemaining = 3;
  pivot.setEnabled(false);
  let visualTime: number | undefined;
  let acquired = false,
    parking = false,
    parked = false,
    detached = false;
  let lastData: ArmPose | undefined;
  let secureDrill = 0,
    securingDrill = false;
  let secureFace: Vector3 | undefined, secureDock: Vector3 | undefined;
  let lastDrillFace: Vector3 | undefined, lastDrillDock: Vector3 | undefined;
  const requestPark = () => {
    if (closed) return;
    parking = true;
    workArmParking[id] = true;
    workArmReady[id] = false;
  };
  const continuation = (): ArmPose | undefined => {
    if (!lastData) return undefined;
    const machine = useMachineStore(),
      production = useProductionStore(),
      colony = useColonyStore();
    const unit = production.data.units[id];
    const rate =
      unit?.mine?.workRate ??
      (machine.powerDispatch?.siteEfficiency?.get(id) ?? machine.powerGridStats.efficiency) *
        conditionFactor(unit?.condition);
    return {
      ...lastData,
      cutting: false,
      parking: true,
      clock: colony.data.clock,
      active:
        machine.isMachineEnabled(id) && machine.isMachinePowered(id, 'excavator_01') && rate > 0,
      rate,
    };
  };
  const detach = () => {
    if (closed) return;
    requestPark();
    if (detached) return;
    const finalPose = pose();
    if (finalPose) lastData = { ...finalPose, target: { ...finalPose.target } };
    detached = true;
    if (!lastData && !acquired) {
      parked = true;
      retire();
      return;
    }
    if (scene.activeCamera === cam) scene.activeCamera = previous?.isDisposed() ? null : previous;
    cam.dispose();
    ring.setEnabled(false);
    // Do not read a Vue component after back-navigation destroys it.
    pose = continuation;
  };
  const retire = () => {
    if (closed) return;
    closed = true;
    delete workArmReady[id];
    delete workArmVisible[id];
    delete workArmOwnsRig[id];
    delete workArmParking[id];
    actors.delete(root);
    disposeSubscriptions?.();
    scene.onBeforeRenderObservable.remove(start);
    soil.dispose();
    rig.bucket.setEnabled(true);
    if (scene.activeCamera === cam) scene.activeCamera = previous?.isDisposed() ? null : previous;
    pivot.dispose();
    for (const mat of [steel, dark, ochre, gold, signal]) mat.dispose();
    cam.dispose();
  };
  const acknowledge = () => {
    parked = true;
    drill.setEnabled(false);
    feed.setEnabled(false);
    ring.setEnabled(false);
    rig.root.metadata = {
      ...rig.root.metadata,
      manualHandoff: true,
      toolStage: 'travel',
    };
    workArmOwnsRig[id] = false;
    workArmReady[id] = false;
  };
  /** Keep camera ownership separate from attachment ownership. A compact arm may
   * be back under automation while Dig still observes the travelling crawler. */
  const updateCamera = (follow: boolean, overhead: boolean, seconds: number) => {
    if (closed || detached || cam.isDisposed() || root.isDisposed() || scene.activeCamera !== cam)
      return;
    tilt += (Number(overhead) - tilt) * (1 - Math.exp(-9 * seconds));
    const engine = scene.getEngine(),
      portrait = engine.getRenderWidth() / engine.getRenderHeight() < 0.9;
    const body = rig.root.parent as TransformNode;
    const bodyWorld = body.computeWorldMatrix(true);
    let center = follow ? bodyWorld.getTranslation() : pivot.position;
    let heading = yaw,
      span = 0;
    if (follow) {
      const forward = Vector3.TransformNormal(Vector3.Forward(), bodyWorld);
      heading = Math.atan2(forward.x, forward.z);
      const receiver = root.metadata?.terrCHopper?.receiverWorld;
      if (Array.isArray(receiver) && receiver.length === 3 && receiver.every(Number.isFinite)) {
        const destination = Vector3.FromArray(receiver);
        const distance = Vector3.Distance(center, destination);
        // Ease a nearby receiving port into the shot. A hard range boundary
        // would snap both the camera center and its framing during approach.
        const t = Math.max(0, Math.min(1, (8 - distance) / 4));
        const weight = t * t * (3 - 2 * t);
        center = Vector3.Lerp(center, destination, weight / 2);
        span = distance * weight;
      }
    }
    const framing = follow ? 1 + span / 12 : 1;
    const side = (portrait ? 8.3 : 10.7) * framing,
      behind = (portrait ? 12.3 : 4.8) * framing;
    const focus = follow ? 0 : Math.min(3.2, armReach * 0.5);
    const x = center.x + Math.cos(heading) * side - Math.sin(heading) * behind,
      z = center.z - Math.sin(heading) * side - Math.cos(heading) * behind;
    const eye = Math.max(
      (follow ? center.y : origin.y) + ((portrait ? 8.2 : 6.6) + tilt * 10) * framing,
      (window.terrainManager?.sampleHeightAtEngine(x, z)?.y ?? (follow ? center.y : origin.y)) + 1
    );
    cam.position.set(x, eye, z);
    cam.setTarget(
      new Vector3(
        center.x + Math.sin(heading) * focus,
        (follow ? center.y : origin.y) + (portrait ? 1.17 : 1.72),
        center.z + Math.cos(heading) * focus
      )
    );
  };
  const start = scene.onBeforeRenderObservable.add(() => {
    if (closed) return;
    if (root.isDisposed() || scene.isDisposed) {
      invalidated();
      return;
    }
    if (
      !detached &&
      (scene.activeCamera !== cam || !base.equals(WorldManager.getGlobalPlayerPosition()))
    ) {
      detach();
      onLost();
    }
    const data = pose() ?? (parking ? continuation() : undefined);
    if (!data) {
      if (parking && !acquired) {
        parked = true;
        retire();
        return;
      }
      pivot.setEnabled(false);
      workArmReady[id] = false;
      soil.pause();
      return;
    }
    lastData = {
      ...data,
      target: { x: data.target.x, y: data.target.y, z: data.target.z },
    };
    if (data.parking) requestPark();
    const securing = parking || !!data.travelling;
    const cutting = securing ? false : data.cutting,
      overhead = data.overhead;
    const requested = data.bucket ? 'bucket' : 'drill';
    motion ??= manualArmState(requested);
    heldTarget ??= { x: data.target.x, y: data.target.y, z: data.target.z };
    let t = heldTarget;
    let dx = t.x - origin.x,
      dz = t.z - origin.z,
      reach = Math.hypot(dx, dz);
    const dt = Math.max(0, Math.min(4, scene.getEngine().getDeltaTime() / 1000));
    const rate =
      data.rate === undefined
        ? 1
        : Math.max(0, Math.min(1, Number.isFinite(data.rate) ? data.rate : 0));
    let frame = dt;
    if (data.clock !== undefined) {
      visualTime ??= data.clock;
      frame = Math.min(dt, Math.max(0, data.clock - visualTime));
      visualTime =
        data.active === false || rate <= 0 || document.hidden ? data.clock : visualTime + frame;
    }
    const poweredDt = data.active !== false && !document.hidden ? frame * rate : 0;
    if (poweredDt > 0 && !securing && !accepted && motion.tool === requested) {
      t = heldTarget = { x: data.target.x, y: data.target.y, z: data.target.z };
      dx = t.x - origin.x;
      dz = t.z - origin.z;
      reach = Math.hypot(dx, dz);
    }
    entryRemaining = Math.max(0, entryRemaining - poweredDt);
    if (!acquired && entryRemaining === 0 && rig.root.metadata?.toolStage === 'travel') {
      acquired = true;
      rig.root.metadata = {
        ...rig.root.metadata,
        toolStage: 'manual',
        manualHandoff: false,
      };
      if (parking) acknowledge();
    }
    const visible = acquired;
    workArmVisible[id] = visible;
    pivot.setEnabled(visible);
    workArmOwnsRig[id] = visible && !parked;
    if (parked) {
      if (detached) retire();
      else if (data.travelling) updateCamera(true, overhead, dt);
      return;
    }
    if (visible)
      rig.root.metadata = {
        ...rig.root.metadata,
        toolStage: securing ? 'stowing' : 'manual',
      };
    const bearing = Math.atan2(dx, dz);
    if (!Number.isFinite(yaw)) yaw = bearing;
    if (!accepted)
      yaw +=
        Math.atan2(Math.sin(bearing - yaw), Math.cos(bearing - yaw)) *
        (1 - Math.exp(-9 * poweredDt));
    pivot.rotation.y = yaw;
    pivot.computeWorldMatrix(true);
    const chassisInverse = rig.root.parent!.computeWorldMatrix(true).clone().invert();
    const localContact = (y: number, z: number) =>
      Vector3.TransformCoordinates(
        Vector3.TransformCoordinates(new Vector3(0, y, z), pivot.getWorldMatrix()),
        chassisInverse
      );
    if (!sampledReceipt) {
      sampledReceipt = true;
      seenReceipt = data.receipt?.id;
    } else if (data.receipt && data.receipt.id !== seenReceipt) {
      seenReceipt = data.receipt.id;
      if (
        visible &&
        motion.tool === 'bucket' &&
        lastContact &&
        Number.isFinite(data.receipt.volume) &&
        data.receipt.volume > 0
      ) {
        const end = lastContact.clone();
        const next = localContact(t.y - origin.y + 1.1, reach + 0.55);
        accepted = {
          cut: { start: cutStart?.clone() ?? end.clone(), end },
          next: { start: next, end: next },
          volume: data.receipt.volume,
          elapsed: 0,
        };
      }
    }
    let bucket = motion.tool === 'bucket';
    if (visible) {
      rig.root.setEnabled(true);
      if (securing) {
        const drive = scene.getTransformNodeByName('placed_' + id + '_auger_drive');
        if (drive) {
          if (
            !travelController &&
            !securingDrill &&
            motion.tool === 'drill' &&
            lastDrillFace &&
            lastDrillDock
          ) {
            securingDrill = true;
            secureFace = lastDrillFace.clone();
            secureDock = lastDrillDock.clone();
          }
          let available = poweredDt;
          if (securingDrill) {
            const consume = Math.min(available, 0.8 - secureDrill);
            secureDrill += consume;
            available -= consume;
            if (secureDrill >= 0.8 - 1e-8) {
              secureDrill = 0.8;
              securingDrill = false;
              motion.tool = 'bucket';
              bucket = true;
              rig.bucket.setEnabled(true);
            }
          }
          if (!securingDrill) {
            travelController ??= new TerrCToolMotion(
              rig,
              drive,
              'bucket',
              travelClock,
              false,
              secureDrill ? 2.2 : 3
            );
            if (accepted) {
              travelController.acceptReceipt(seenReceipt!, accepted.volume);
              accepted = undefined;
            }
            let remaining = rate > 0 ? available / rate : 0;
            while (remaining > 1e-8) {
              const step = Math.min(0.04, remaining);
              travelClock += step;
              travelController.update('bucket', true, true, rate, travelClock, step);
              remaining -= step;
            }
            if (poweredDt > 0) {
              if (travelController.motion)
                soil.update(travelController.motion, travelController.receiptVolume);
              else soil.clear();
            }
            if (travelController.stage === 'travel') acknowledge();
          }
          if (!poweredDt) soil.pause();
        }
      } else if (travelController) {
        travelController = undefined;
        const point = Vector3.TransformCoordinates(
          Vector3.TransformCoordinates(TERR_C_TRAVEL_CONTACT, rig.root.parent!.getWorldMatrix()),
          pivot.getWorldMatrix().clone().invert()
        );
        motion = manualArmState(requested);
        motion.contact = { y: point.y, z: point.z };
      } else if (accepted) {
        bucket = true;
        accepted.elapsed = Math.min(4.2, accepted.elapsed + poweredDt);
        const carried = backhoeMotion(accepted.elapsed / 5, accepted.next, accepted.cut);
        poseBackhoeContact(
          rig,
          new Vector3(carried.contact.x, carried.contact.y, carried.contact.z),
          carried.curl
        );
        soil.update(carried, accepted.volume, accepted.cut);
        if (!poweredDt) soil.pause();
        rig.root.metadata = {
          ...rig.root.metadata,
          manualReceipt: seenReceipt,
          bucketStage: carried.stage,
          bucketLoad: carried.load,
        };
        if (accepted.elapsed >= 4.2) {
          const desired = Vector3.TransformCoordinates(
            Vector3.TransformCoordinates(
              new Vector3(carried.contact.x, carried.contact.y, carried.contact.z),
              rig.root.parent!.getWorldMatrix()
            ),
            pivot.getWorldMatrix().clone().invert()
          );
          motion.contact = { y: desired.y, z: desired.z };
          motion.pitch = -0.5;
          motion.deployment = 1;
          motion.stage = 'ready';
          motion.cutting = false;
          motion.recovery = 1;
          accepted = undefined;
          soil.clear();
        }
      } else {
        const wasCutting = motion.cutting;
        advanceManualArm(
          motion,
          {
            tool: requested,
            cutting,
            active: data.active !== false && !document.hidden,
            reach,
            floor: t.y - origin.y,
          },
          poweredDt
        );
        bucket = motion.tool === 'bucket';
        const contact = localContact(motion.contact.y, motion.contact.z);
        if (bucket) {
          poseBackhoeContact(rig, contact, Math.max(0, Math.min(1, (motion.pitch + 0.5) / 0.92)));
          if (motion.cutting && !wasCutting) cutStart = contact.clone();
          if (motion.cutting) lastContact = contact.clone();
        } else poseBackhoeContact(rig, contact, 1);
        soil.clear();
      }
      if (workArmOwnsRig[id]) rig.bucket.setEnabled(bucket);
    }
    if (parked) {
      if (detached) retire();
      else if (data.travelling) updateCamera(true, overhead, dt);
      return;
    }
    workArmReady[id] =
      visible && !securing && !accepted && motion.stage === 'ready' && motion.tool === requested;
    const actualWristWorld = rig.bucket.computeWorldMatrix(true).getTranslation();
    const wrist = Vector3.TransformCoordinates(
      actualWristWorld,
      pivot.getWorldMatrix().clone().invert()
    );
    armReach = wrist.z;
    const desired = Math.min(4, reach),
      plunge = motion.cutting ? Math.min(1, motion.stroke / 5) : 0;
    let face = Vector3.Lerp(
      wrist,
      new Vector3(0, t.y - origin.y + 0.53 + 0.37 * (1 - plunge), reach),
      motion.deployment
    );
    const outgoingDrill = securingDrill;
    if (outgoingDrill && secureFace && secureDock)
      face = Vector3.Lerp(secureFace, secureDock, secureDrill / 0.8);
    drill.setEnabled(outgoingDrill || (!bucket && !securing));
    feed.setEnabled(outgoingDrill || (!bucket && !securing));
    if (!bucket || outgoingDrill) {
      const entry = Vector3.Lerp(
        wrist,
        new Vector3(0, Math.max(-0.47, face.y + 0.02), desired),
        motion.deployment
      );
      const tip = outgoingDrill ? face : reach <= 4.01 ? face : entry;
      housing.position.copyFrom(outgoingDrill && secureDock ? secureDock : wrist);
      shaft(wrist, tip);
      casing(wrist, Vector3.Lerp(wrist, tip, 0.44));
      stem(tip, reach <= 4.01 ? tip.add(new Vector3(0, 0.01, 0)) : face);
      drill.position.copyFrom(face);
      if (!securing) {
        lastDrillFace = face.clone();
        lastDrillDock = wrist.clone();
      }
      spin += poweredDt * (motion.cutting && !securing ? 8 : 0);
      const axis = wrist.subtract(face);
      if (axis.lengthSquared() > 1e-8)
        drill.rotationQuaternion = Quaternion.FromUnitVectorsToRef(
          Vector3.Up(),
          axis.normalize(),
          new Quaternion()
        ).multiply(Quaternion.RotationAxis(Vector3.Up(), spin));
    }
    pivot.metadata = {
      manualTool: motion.tool,
      manualToolStage: securing ? 'stowing' : accepted ? 'finishing-load' : motion.stage,
      manualDeployment: motion.deployment,
      manualStroke: motion.stroke,
      receipt: accepted ? seenReceipt : undefined,
      contact: { x: 0, y: motion.contact.y, z: motion.contact.z },
    };
    const marker = data.bucket ? reach : desired;
    const mx = pivot.position.x + Math.sin(yaw) * marker,
      mz = pivot.position.z + Math.cos(yaw) * marker;
    ring.position.set(
      0,
      Math.max(
        0.07,
        (window.terrainManager?.sampleHeightAtEngine(mx, mz)?.y ?? origin.y) - origin.y + 0.09
      ),
      marker
    );
    ring.scaling.setAll(data.radius);
    signal.emissiveColor = Color3.FromHexString(cutting ? '#ffb354' : '#65ffe0');
    if (detached) return;
    updateCamera(false, overhead, dt);
  });
  scene.activeCamera = cam;
  const handle = (() => {
    requestPark();
    if (parked) retire();
    else detach();
  }) as WorkArmHandle;
  handle.requestPark = requestPark;
  handle.isParked = () => parked || closed;
  handle.detach = () => {
    if (parked) retire();
    else detach();
  };
  actors.set(root, handle);
  const invalidated = () => {
    if (closed) return;
    const notify = !detached;
    retire();
    if (notify) onLost();
  };
  const sceneDisposal = scene.onDisposeObservable.addOnce(invalidated);
  const rootDisposal = root.onDisposeObservable.addOnce(invalidated);
  const disposeSubscriptions = () => {
    scene.onDisposeObservable.remove(sceneDisposal);
    root.onDisposeObservable.remove(rootDisposal);
  };
  return handle;
}

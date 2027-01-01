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
import { advanceManualArm, manualArmState } from '@/models/terrain/ManualArmMotion';

import { getBackhoeRig, poseBackhoeContact } from '@/models/building/BackhoeRig';
import { backhoeMotion, type ScoopContact } from '@/models/terrain/BackhoeMotion';
import { BackhoeSoilView } from './BackhoeSoilView';
import { TerrCToolMotion, TERR_C_TRAVEL_CONTACT } from './TerrCToolMotion';

export const workArmReady = shallowReactive<Record<string, boolean>>({});
export const workArmVisible = shallowReactive<Record<string, boolean>>({});
export const workArmOwnsRig = shallowReactive<Record<string, boolean>>({});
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
  const start = scene.onBeforeRenderObservable.add(() => {
    if (closed) return;
    if (
      root.isDisposed() ||
      !root.isEnabled() ||
      scene.activeCamera !== cam ||
      !base.equals(WorldManager.getGlobalPlayerPosition())
    ) {
      onLost();
      return;
    }
    const data = pose();
    if (!data) {
      pivot.setEnabled(false);
      workArmReady[id] = false;
      soil.pause();
      return;
    }
    const { cutting, overhead } = data;
    const requested = data.bucket ? 'bucket' : 'drill';
    motion ??= manualArmState(requested);
    if (
      !heldTarget ||
      (!accepted && motion.tool === requested && data.active !== false && !document.hidden)
    )
      heldTarget = { x: data.target.x, y: data.target.y, z: data.target.z };
    const t = heldTarget;
    const dx = t.x - origin.x,
      dz = t.z - origin.z,
      reach = Math.hypot(dx, dz);
    const dt = Math.min(0.08, scene.getEngine().getDeltaTime() / 1000),
      blend = 1 - Math.exp(-9 * dt);
    const rate =
      data.rate === undefined
        ? 1
        : Math.max(0, Math.min(1, Number.isFinite(data.rate) ? data.rate : 0));
    let frame = dt;
    if (data.clock !== undefined) {
      visualTime ??= data.clock;
      frame = Math.min(dt, Math.max(0, data.clock - visualTime));
      visualTime = data.active === false || document.hidden ? data.clock : visualTime + frame;
    }
    const poweredDt = data.active !== false && !document.hidden ? frame * rate : 0;
    entryRemaining = Math.max(0, entryRemaining - poweredDt);
    const previouslyVisible = workArmVisible[id] === true;
    workArmVisible[id] = entryRemaining === 0;
    const visible = previouslyVisible && workArmVisible[id];
    pivot.setEnabled(visible);
    workArmOwnsRig[id] = visible;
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
      if (data.travelling) {
        const drive = scene.getTransformNodeByName('placed_' + id + '_auger_drive');
        if (drive) {
          travelController ??= new TerrCToolMotion(rig, drive, 'bucket', travelClock);
          if (accepted) {
            travelController.acceptReceipt(seenReceipt!, accepted.volume);
            accepted = undefined;
          }
          travelClock += frame;
          travelController.update(
            'bucket',
            true,
            data.active !== false && !document.hidden,
            rate,
            travelClock,
            frame
          );
          if (travelController.motion)
            soil.update(travelController.motion, travelController.receiptVolume);
          else soil.clear();
          if (!poweredDt) soil.pause();
          workArmOwnsRig[id] = travelController.stage !== 'travel';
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
    workArmReady[id] =
      visible &&
      (data.travelling
        ? travelController?.stage === 'travel'
        : !accepted && motion.stage === 'ready' && motion.tool === requested);
    const actualWristWorld = rig.bucket.computeWorldMatrix(true).getTranslation();
    const wrist = Vector3.TransformCoordinates(
      actualWristWorld,
      pivot.getWorldMatrix().clone().invert()
    );
    armReach = wrist.z;
    const desired = Math.min(4, reach),
      plunge = motion.cutting ? Math.min(1, motion.stroke / 5) : 0;
    const face = Vector3.Lerp(
      wrist,
      new Vector3(0, t.y - origin.y + 0.53 + 0.37 * (1 - plunge), reach),
      motion.deployment
    );
    drill.setEnabled(!bucket && !data.travelling);
    feed.setEnabled(!bucket && !data.travelling);
    if (!bucket) {
      const entry = Vector3.Lerp(
        wrist,
        new Vector3(0, Math.max(-0.47, face.y + 0.02), desired),
        motion.deployment
      );
      const tip = reach <= 4.01 ? face : entry;
      housing.position.copyFrom(wrist);
      shaft(wrist, tip);
      casing(wrist, Vector3.Lerp(wrist, tip, 0.44));
      stem(tip, reach <= 4.01 ? tip.add(new Vector3(0, 0.01, 0)) : face);
      drill.position.copyFrom(face);
      spin += poweredDt * (motion.cutting ? 8 : 0);
      drill.rotation.y = spin;
    }
    pivot.metadata = {
      manualTool: motion.tool,
      manualToolStage: accepted ? 'finishing-load' : motion.stage,
      manualDeployment: motion.deployment,
      manualStroke: motion.stroke,
      receipt: accepted ? seenReceipt : undefined,
      contact: { x: 0, y: motion.contact.y, z: motion.contact.z },
    };
    tilt += (Number(overhead) - tilt) * blend;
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
    const engine = scene.getEngine(),
      portrait = engine.getRenderWidth() / engine.getRenderHeight() < 0.9;
    const side = portrait ? 8.3 : 10.7,
      behind = portrait ? 12.3 : 4.8;
    const focus = Math.min(3.2, armReach * 0.5);
    const x = pivot.position.x + Math.cos(yaw) * side - Math.sin(yaw) * behind,
      z = pivot.position.z - Math.sin(yaw) * side - Math.cos(yaw) * behind;
    const eye = Math.max(
      origin.y + ((portrait ? 8.2 : 6.6) + tilt * 10),
      (window.terrainManager?.sampleHeightAtEngine(x, z)?.y ?? origin.y) + 1
    );
    cam.position.set(x, eye, z);
    cam.setTarget(
      new Vector3(
        pivot.position.x + Math.sin(yaw) * focus,
        origin.y + (portrait ? 1.17 : 1.72),
        pivot.position.z + Math.cos(yaw) * focus
      )
    );
  });
  scene.activeCamera = cam;
  return () => {
    closed = true;
    delete workArmReady[id];
    delete workArmVisible[id];
    delete workArmOwnsRig[id];
    scene.onBeforeRenderObservable.remove(start);
    soil.dispose();
    rig.bucket.setEnabled(true);
    if (scene.activeCamera === cam) scene.activeCamera = previous?.isDisposed() ? null : previous;
    pivot.dispose();
    for (const mat of [steel, dark, ochre, gold, signal]) mat.dispose();
    cam.dispose();
  };
}

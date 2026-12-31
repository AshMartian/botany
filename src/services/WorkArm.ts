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

export interface ArmPose {
  target: WorldPoint;
  radius: number;
  bucket: boolean;
  cutting: boolean;
  overhead: boolean;
}

/** Local attachment on the Terr-C mast. All lengths are metres. The elbow
 * uses a two-link solve and the rams telescope between their real pin joints. */
export function mountWorkArm(
  scene: Scene,
  id: string,
  origin: WorldPoint,
  pose: () => ArmPose | undefined,
  onLost: () => void
) {
  const root = scene.getTransformNodeByName('placed_' + id + '_root');
  const base = WorldManager.getGlobalPlayerPosition();
  if (
    !root?.isEnabled() ||
    !window.terrainManager?.sampleHeightAtEngine(origin.x - base.x, origin.z - base.z)
  )
    throw Error('Move closer to operate the arm.');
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
      m.position.copyFrom(a.add(b).scale(0.5));
      m.scaling.y = d.length();
      m.rotationQuaternion = Quaternion.FromUnitVectorsToRef(
        Vector3.Up(),
        d.normalize(),
        new Quaternion()
      );
    };
  }
  const first = new TransformNode('upper link', scene),
    second = new TransformNode('lower link', scene);
  const shovel = new TransformNode('shovel', scene),
    drill = new TransformNode('cutting head', scene);
  for (const n of [first, second, shovel, drill]) n.parent = pivot;
  const a = 4,
    b = 4.15;
  for (const [link, l] of [
    [first, a],
    [second, b],
  ] as const) {
    box(link, dark, 0, 0, l / 2, 0.34, 0.32, l);
    pin(link, dark, 0, 0, 0, 0.28, 0.72);
    for (const s of [-1, 1]) {
      box(link, ochre, s * 0.198, 0, l / 2, 0.085, 0.39, l);
      box(link, steel, s * 0.244, 0.01, l * 0.72, 0.012, 0.085, 0.62);
      pin(link, ochre, s * 0.305, 0, 0, 0.21, 0.14);
      pin(link, steel, s * 0.383, 0, 0, 0.115, 0.03);
    }
    for (let i = 0; i < 5; i++)
      box(link, i % 2 ? dark : gold, 0, 0.17, 0.43 + i * 0.14, 0.33, 0.018, 0.13);
  }
  const rams = [-1, 1].map((s) => ({
    s,
    tube: rod(dark, 0.085),
    piston: rod(steel, 0.048),
    line: rod(dark, 0.038),
  }));
  pin(shovel, dark, 0, 0, 0, 0.19, 1.14);
  box(shovel, dark, 0, -0.45, 0.18, 1.62, 0.95, 0.16, -0.31);
  box(shovel, ochre, 0, -0.89, -0.08, 1.66, 0.17, 0.86, 0.24);
  for (const s of [-1, 1]) box(shovel, ochre, s * 0.77, -0.5, -0.02, 0.13, 0.94, 0.76, -0.12);
  for (let i = -3; i <= 3; i++) box(shovel, steel, i * 0.22, -0.82, -0.59, 0.137, 0.17, 0.42, 0.22);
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
  const mount = new Vector3(0, 2.79, 0);
  // The turret rises from the rear rotating base independently of the
  // fixed extraction auger. The pin must stay seated throughout a full slew.
  for (const [y, h, r, mat] of [
    [1.6, 0.19, 0.43, dark],
    [1.84, 0.32, 0.37, ochre],
    [2.17, 0.6, 0.275, steel],
    [2.55, 0.22, 0.32, dark],
  ] as const) {
    pin(pivot, mat, 0, y, 0, r, h).rotation.z = 0;
  }
  for (const side of [-1, 1]) {
    box(pivot, ochre, side * 0.245, 2.58, 0, 0.105, 0.54, 0.4);
    box(shovel, dark, side * 0.735, -0.88, -0.039, 0.15, 0.24, 0.86, 0.17);
    box(first, dark, side * 0.21, 0.232, a * 0.46, 0.06, 0.072, a * 0.86);
    box(second, dark, side * 0.21, 0.232, b * 0.52, 0.06, 0.072, b * 0.84);
    for (const z of [a * 0.5, b * 0.38]) {
      const parent = z === a * 0.5 ? first : second;
      pin(parent, dark, side * 0.269, 0, z, 0.136, 0.16);
      pin(parent, steel, side * 0.36, 0, z, 0.079, 0.047);
    }
  }
  let yaw = NaN,
    armReach = 0,
    plunge = 0,
    spin = 0,
    closed = false;
  let tilt = 0;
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
    pivot.setEnabled(!!data);
    if (!data) return;
    const { target: t, bucket, cutting, overhead } = data;
    const dx = t.x - origin.x,
      dz = t.z - origin.z,
      reach = Math.hypot(dx, dz);
    const dt = Math.min(0.08, scene.getEngine().getDeltaTime() / 1000),
      blend = 1 - Math.exp(-9 * dt);
    const bearing = Math.atan2(dx, dz);
    if (!Number.isFinite(yaw)) yaw = bearing;
    yaw += Math.atan2(Math.sin(bearing - yaw), Math.cos(bearing - yaw)) * blend;
    pivot.rotation.y = yaw;
    plunge += (Number(cutting) - plunge) * blend;
    const desired = bucket ? reach : Math.min(4, reach);
    tilt += (Number(overhead) - tilt) * blend;
    armReach = armReach ? armReach + (desired - armReach) * blend : desired;
    const wrist = new Vector3(0, bucket ? 1.35 - 1.05 * plunge : 1.95 - 0.53 * plunge, armReach);
    const dy = wrist.y - mount.y,
      d = Math.hypot(armReach, dy);
    const angle =
      Math.atan2(dy, armReach) + Math.acos(Math.min(1, (a * a + d * d - b * b) / (2 * a * d)));
    const elbow = new Vector3(0, mount.y + a * Math.sin(angle), a * Math.cos(angle));
    first.position.copyFrom(mount);
    first.rotation.x = -angle;
    second.position.copyFrom(elbow);
    second.rotation.x = -Math.atan2(wrist.y - elbow.y, wrist.z - elbow.z);
    for (const { s, tube, piston, line } of rams) {
      const low = Vector3.Lerp(mount, elbow, 0.5),
        high = Vector3.Lerp(elbow, wrist, 0.38);
      low.x = high.x = s * 0.3;
      const mid = Vector3.Lerp(low, high, 0.57);
      tube(low, mid);
      piston(mid, high);
      line(new Vector3(s * 0.31, 2.4, 0), low);
    }
    shovel.setEnabled(bucket);
    shovel.position.copyFrom(wrist);
    shovel.rotation.x = -0.5 + 0.92 * plunge;
    const face = new Vector3(0, t.y - origin.y + 0.53 + 0.37 * (1 - plunge), reach);
    drill.setEnabled(!bucket);
    feed.setEnabled(!bucket);
    if (!bucket) {
      // Feed an articulated extension through the collar, not through the
      // intact roof above an inclined or deep horizontal bore.
      const entry = new Vector3(0, Math.max(-0.47, face.y + 0.02), desired);
      const tip = reach <= 4.01 ? face : entry;
      housing.position.copyFrom(wrist);
      shaft(wrist, tip);
      casing(wrist, Vector3.Lerp(wrist, tip, 0.44));
      stem(tip, reach <= 4.01 ? tip.add(new Vector3(0, 0.01, 0)) : face);
      drill.position.copyFrom(face);
      spin += dt * (cutting ? 8 : 0.65);
      drill.rotation.y = spin;
    }
    const marker = bucket ? reach : desired;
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
    scene.onBeforeRenderObservable.remove(start);
    if (scene.activeCamera === cam) scene.activeCamera = previous?.isDisposed() ? null : previous;
    pivot.dispose();
    for (const mat of [steel, dark, ochre, gold, signal]) mat.dispose();
    cam.dispose();
  };
}

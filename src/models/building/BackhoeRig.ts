import { registerObjectShadow } from '@/models/scene/ObjectShadows';
import {
  Mesh,
  MeshBuilder,
  Matrix,
  VertexData,
  Quaternion,
  TransformNode,
  Vector3,
  type Material,
  VertexBuffer,
} from '@babylonjs/core';

export const BACKHOE_BOOM = 5.2;
export const BACKHOE_STICK = 4.55;
export interface BackhoeRig {
  root: TransformNode;
  boom: TransformNode;
  stick: TransformNode;
  bucket: TransformNode;
  actuators: {
    parent: TransformNode;
    moving: TransformNode;
    base: Vector3;
    tip: Vector3;
    barrel: Mesh;
    rod: Mesh;
    index: number;
    length: number;
  }[];
}
const rigs = new WeakMap<TransformNode, BackhoeRig>();

/** Two-link elbow-up solution; no position, timer or resource authority. */
export function backhoeAngles(horizontal: number, vertical: number) {
  const distance = Math.max(
    Math.abs(BACKHOE_BOOM - BACKHOE_STICK) + 0.001,
    Math.min(BACKHOE_BOOM + BACKHOE_STICK - 0.001, Math.hypot(horizontal, vertical))
  );
  const clamp = (n: number) => Math.max(-1, Math.min(1, n));
  const boom =
    Math.atan2(vertical, horizontal) +
    Math.acos(
      clamp(
        (BACKHOE_BOOM ** 2 + distance ** 2 - BACKHOE_STICK ** 2) / (2 * BACKHOE_BOOM * distance)
      )
    );
  const elbow = -Math.acos(
    clamp(
      (distance ** 2 - BACKHOE_BOOM ** 2 - BACKHOE_STICK ** 2) / (2 * BACKHOE_BOOM * BACKHOE_STICK)
    )
  );
  return { boom, elbow, distance };
}

export function getBackhoeRig(node: TransformNode): BackhoeRig | undefined {
  return rigs.get(node);
}

export function poseBackhoe(rig: BackhoeRig, target: Vector3, curl: number, worldPitch?: number) {
  const relative = target.subtract(rig.root.position);
  const angles = backhoeAngles(Math.hypot(relative.x, relative.z), relative.y);
  rig.root.rotation.y = Math.atan2(relative.x, relative.z);
  rig.boom.rotation.x = -angles.boom;
  rig.stick.rotation.x = -angles.elbow;
  rig.bucket.rotation.x =
    worldPitch === undefined
      ? -0.25 - Math.max(0, Math.min(1, curl)) * 0.9
      : worldPitch - rig.boom.rotation.x - rig.stick.rotation.x;
  rig.root.computeWorldMatrix(true);
  rig.boom.computeWorldMatrix(true);
  rig.stick.computeWorldMatrix(true);
  const rootInverse = rig.root.getWorldMatrix().clone().invert();
  for (const ram of rig.actuators) {
    const base = Vector3.TransformCoordinates(
      Vector3.TransformCoordinates(ram.base, ram.parent.getWorldMatrix()),
      rootInverse
    );
    const tip = Vector3.TransformCoordinates(
      Vector3.TransformCoordinates(ram.tip, ram.moving.getWorldMatrix()),
      rootInverse
    );
    const span = tip.subtract(base),
      length = span.length(),
      direction = span.scale(1 / Math.max(0.001, length));
    ram.length = length;
    const rotation = Quaternion.FromUnitVectorsToRef(
      Vector3.Up(),
      direction,
      Quaternion.Identity()
    );
    for (const [mesh, t] of [
      [ram.barrel, 0.275],
      [ram.rod, 0.725],
    ] as const) {
      const matrix = Matrix.Compose(
        new Vector3(1, length * 0.55, 1),
        rotation,
        base.add(direction.scale(length * t))
      );
      mesh.thinInstanceSetMatrixAt(ram.index, matrix, false);
    }
  }
  if (rig.actuators.length)
    for (const mesh of [rig.actuators[0].barrel, rig.actuators[0].rod]) {
      mesh.thinInstanceBufferUpdated('matrix');
      mesh.thinInstanceRefreshBoundingInfo(true);
    }
  rig.root.metadata = {
    ...rig.root.metadata,
    target: { x: target.x, y: target.y, z: target.z },
    curl,
  };
}

const cuttingProfiles = new WeakMap<BackhoeRig, number[]>();
const supportScratch = new WeakMap<BackhoeRig, Float64Array>();
/** Place the lowest steel edge at the cut floor, rather than burying the wrist.
 * Only the rigid bucket profile is sampled; decorative soil never changes IK. */
export function poseBackhoeContact(rig: BackhoeRig, contact: Vector3, curl: number) {
  let profile = cuttingProfiles.get(rig);
  if (!profile) {
    const positions = (rig.bucket.getChildMeshes(true)[0] as Mesh).getVerticesData(
      VertexBuffer.PositionKind
    )!;
    const seen = new Set<string>();
    profile = [];
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i],
        y = positions[i + 1],
        z = positions[i + 2],
        key = `${x}:${y}:${z}`;
      if (!seen.has(key)) {
        profile.push(x, y, z);
        seen.add(key);
      }
    }
    cuttingProfiles.set(rig, profile);
  }
  const yaw = Math.atan2(contact.x - rig.root.position.x, contact.z - rig.root.position.z);
  const parent = rig.root.parent as TransformNode;
  const up = Vector3.TransformNormal(
    Vector3.Up(),
    parent.computeWorldMatrix(true).clone().invert()
  ).normalize();
  const forward = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  const along = Vector3.Dot(up, forward);
  // Keep the intended curl relative to gravity even when tracks sit on a ramp.
  const pitch = -0.3 + Math.max(0, Math.min(1, curl)) * 1.15 + Math.atan2(along, up.y);
  const sin = Math.sin(pitch),
    cos = Math.cos(pitch),
    sy = Math.sin(yaw),
    cy = Math.cos(yaw);
  let samples = supportScratch.get(rig);
  if (!samples || samples.length !== (profile.length / 3) * 2)
    supportScratch.set(rig, (samples = new Float64Array((profile.length / 3) * 2)));
  let minimum = Infinity;
  for (let i = 0; i < profile.length; i += 3) {
    const x = profile[i],
      y = profile[i + 1] * cos - profile[i + 2] * sin,
      z = profile[i + 1] * sin + profile[i + 2] * cos;
    const dot = (x * cy + z * sy) * up.x + y * up.y + (-x * sy + z * cy) * up.z;
    minimum = Math.min(minimum, dot);
    samples[(i / 3) * 2] = dot;
    samples[(i / 3) * 2 + 1] = z;
  }
  let edge = 0,
    weight = 0;
  for (let i = 0; i < samples.length; i += 2) {
    const w = Math.exp(-(samples[i] - minimum) / 0.12);
    edge += samples[i + 1] * w;
    weight += w;
  }
  edge /= weight;
  const vertical = (minimum - edge * along) / Math.max(0.1, up.y);
  poseBackhoe(
    rig,
    contact.subtract(forward.scale(edge).add(new Vector3(0, vertical, 0))),
    curl,
    pitch
  );
  rig.root.metadata.contact = { x: contact.x, y: contact.y, z: contact.z };
}

/** Articulated tracked-machine attachment. Moving parts are decorative, not phantom walls. */
export function buildBackhoe(
  root: TransformNode,
  name: string,
  hull: Material,
  steel: Material
): BackhoeRig {
  const scene = root.getScene(),
    turntable = new TransformNode(name + '_backhoe', scene);
  turntable.parent = root;
  // Outboard bearing seat clears the fixed front mast and head during folding.
  turntable.position.set(-0.65, 1.2, -0.15);
  turntable.metadata = { machineMechanism: 'excavation-backhoe' };
  const boom = new TransformNode(name + '_boom', scene);
  boom.parent = turntable;
  const stick = new TransformNode(name + '_stick', scene);
  stick.parent = boom;
  stick.position.z = BACKHOE_BOOM;
  const bucket = new TransformNode(name + '_bucket', scene);
  bucket.parent = stick;
  bucket.position.z = BACKHOE_STICK;
  const attach = (mesh: Mesh, parent: TransformNode, material: Material) => {
    mesh.parent = parent;
    mesh.material = material;
    mesh.checkCollisions = mesh.isPickable = false;
    mesh.metadata = { decorative: true, machineMovingPart: true };
    mesh.receiveShadows = true;
    return mesh;
  };
  for (const [node, length] of [
    [boom, BACKHOE_BOOM],
    [stick, BACKHOE_STICK],
  ] as const) {
    for (const side of [-1, 1]) {
      const beam = attach(
        MeshBuilder.CreateBox(
          node.name + '_beam_' + side,
          { width: 0.14, height: 0.38, depth: length },
          scene
        ),
        node,
        hull
      );
      beam.position.set(side * 0.25, 0, length / 2);
    }
    const pin = attach(
      MeshBuilder.CreateCylinder(
        node.name + '_pin',
        { diameter: 0.3, height: 0.8, tessellation: 12 },
        scene
      ),
      node,
      hull
    );
    pin.rotation.z = Math.PI / 2;
  }
  const profile = [
    [0.2, -0.45],
    [-0.4, -0.45],
    [-0.85, 0.05],
    [-0.75, 0.65],
    [-0.2, 0.75],
  ];
  const shell = attach(
    MeshBuilder.CreateRibbon(
      name + '_bucket_shell',
      {
        pathArray: [-0.65, 0.65].map((x) => profile.map(([y, z]) => new Vector3(x, y, -z))),
        sideOrientation: Mesh.DOUBLESIDE,
      },
      scene
    ),
    bucket,
    steel
  );
  shell.metadata.bucketShell = true;
  for (const side of [-1, 1]) {
    const cheek = attach(
      MeshBuilder.CreateBox(
        name + '_bucket_cheek_' + side,
        { width: 0.08, height: 0.6, depth: 0.85 },
        scene
      ),
      bucket,
      steel
    );
    cheek.position.set(side * 0.65, -0.25, -0.15);
  }
  for (let tooth = 0; tooth < 6; tooth++) {
    const mesh = attach(
      MeshBuilder.CreateBox(
        name + '_bucket_tooth_' + tooth,
        { width: 0.14, height: 0.13, depth: 0.34 },
        scene
      ),
      bucket,
      steel
    );
    mesh.position.set(-0.53 + tooth * 0.212, -0.77, -0.69);
    mesh.rotation.x = 0.18;
  }
  // Merge only parts that move rigidly together. Hydraulics retain two dynamic
  // thin-instance batches, rather than eight individual piston draw calls.
  for (const node of [boom, stick, bucket]) {
    const children = node.getChildMeshes(true) as Mesh[];
    node.computeWorldMatrix(true);
    const inverse = node.getWorldMatrix().clone().invert();
    let combined: VertexData | undefined;
    for (const child of children) {
      child.computeWorldMatrix(true);
      const data = VertexData.ExtractFromMesh(child);
      data.transform(child.getWorldMatrix().multiply(inverse));
      if (combined) combined.merge(data, true);
      else combined = data;
      child.dispose(false, false);
    }
    if (combined) {
      const batch = attach(
        new Mesh(node.name + '_batch', scene),
        node,
        node === bucket ? steel : hull
      );
      combined.applyToMesh(batch);
    }
  }
  const barrel = attach(
    MeshBuilder.CreateCylinder(
      name + '_hydraulic_barrels',
      { diameter: 0.16, height: 1, tessellation: 8 },
      scene
    ),
    turntable,
    hull
  );
  const rod = attach(
    MeshBuilder.CreateCylinder(
      name + '_hydraulic_rods',
      { diameter: 0.09, height: 1, tessellation: 8 },
      scene
    ),
    turntable,
    steel
  );
  barrel.thinInstanceSetBuffer('matrix', new Float32Array(4 * 16), 16, false);
  rod.thinInstanceSetBuffer('matrix', new Float32Array(4 * 16), 16, false);
  const actuators: BackhoeRig['actuators'] = [];
  for (const side of [-1, 1])
    for (const [parent, moving, base, tip] of [
      [turntable, boom, new Vector3(side * 0.35, -0.05, 0.55), new Vector3(side * 0.35, 0.22, 2.6)],
      [
        boom,
        stick,
        new Vector3(side * 0.35, 0.25, BACKHOE_BOOM - 0.8),
        new Vector3(side * 0.35, 0.22, 1.4),
      ],
    ] as const)
      actuators.push({
        parent,
        moving,
        base,
        tip,
        barrel,
        rod,
        index: actuators.length,
        length: 0,
      });
  const rig: BackhoeRig = { root: turntable, boom, stick, bucket, actuators };
  rigs.set(turntable, rig);
  poseBackhoe(rig, new Vector3(-0.45, 2.4, 2.7), 0.6);
  return rig;
}

const augerFactories = new WeakMap<TransformNode, () => void>();
export function deferAuger(drive: TransformNode, build: () => void) {
  augerFactories.set(drive, build);
}
export function ensureAuger(drive: TransformNode) {
  const build = augerFactories.get(drive);
  if (!build) return;
  augerFactories.delete(drive);
  const scene = drive.getScene(),
    existingMaterials = new Set(scene.materials);
  build();
  const ownedMaterials = scene.materials.filter((material) => !existingMaterials.has(material));
  drive.onDisposeObservable.addOnce(() =>
    ownedMaterials.forEach((material) => material.dispose(false, false))
  );
  for (const mesh of drive.getChildMeshes()) {
    mesh.metadata = { ...mesh.metadata, decorative: true };
    mesh.isPickable = mesh.checkCollisions = false;
    registerObjectShadow(mesh);
  }
}

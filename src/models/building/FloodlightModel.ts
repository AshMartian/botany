import {
  Color3,
  MeshBuilder,
  PBRMaterial,
  StandardMaterial,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { MachineParts, type Point } from './MachineParts';
import { FLOODLIGHT, type FloodlightSettings, floodlightSettings } from './FloodlightSpec';

const arm = 0.2;
const pivotY = FLOODLIGHT.origin.y - FLOODLIGHT.direction.y * arm;
const pivotZ = FLOODLIGHT.origin.z - FLOODLIGHT.direction.z * arm;
const rad = Math.PI / 180;

// Rotate the arm around the mast, then pitch the head around the cross-bolt.
// The lens orbits the bolt; using a fixed emitter would shine through the hood.
export function floodlightPose(settings: FloodlightSettings) {
  const yaw = settings.yaw * rad,
    tilt = settings.tilt * rad;
  const x = Math.sin(yaw),
    z = Math.cos(yaw);
  const direction = new Vector3(x * Math.sin(tilt), -Math.cos(tilt), z * Math.sin(tilt));
  const origin = new Vector3(x * pivotZ, pivotY, z * pivotZ).addInPlace(direction.scale(arm));
  const aim = origin.add(direction.scale(Math.min(FLOODLIGHT.range, -origin.y / direction.y)));
  return { origin, direction, aim };
}

// The projected radius is independent of lens depth along the optical axis.
export function aimFloodlight(x: number, z: number) {
  const { yaw, tilt } = floodlightSettings({
    yaw: Math.atan2(x, z) / rad,
    tilt: Math.atan2(Math.hypot(x, z) - pivotZ, pivotY) / rad,
  });
  return { yaw, tilt };
}

export function pointFloodlight(root: TransformNode, settings: FloodlightSettings) {
  for (const joint of root.getChildTransformNodes()) {
    if (joint.metadata?.floodlightAxis === 'yaw') joint.rotation.y = settings.yaw * rad;
    if (joint.metadata?.floodlightAxis === 'tilt') joint.rotation.x = -settings.tilt * rad;
  }
  const tint = Color3.FromHexString(settings.color).toLinearSpace();
  // Placed fixtures have per-site lens materials from localGrowLight.
  for (const mesh of root.getChildMeshes()) {
    const lens = mesh.material;
    if (lens instanceof PBRMaterial && lens.metadata?.floodlight) {
      lens.emissiveColor.copyFrom(tint);
      lens.albedoColor.copyFrom(tint);
    }
  }
  return { ...floodlightPose(settings), tint };
}

export function buildFloodlight(
  root: TransformNode,
  {
    hull,
    darkMetal: dark,
    accentMetal: steel,
  }: Record<'hull' | 'darkMetal' | 'accentMetal', PBRMaterial>,
  trim: PBRMaterial,
  lens: PBRMaterial
) {
  const p = new MachineParts(root);
  // Anchor plate, exposed fasteners and the cylindrical low-voltage socket.
  p.drum(dark, [0, 0.065, 0], 0.83, 0.13, 0.79, 8);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    p.drum(steel, [0.32 * Math.sin(a), 0.15, 0.32 * Math.cos(a)], 0.067, 0.046, 0.067, 6);
  }
  p.drum(steel, [0, 0.25, 0], 0.55, 0.24, 0.46);
  p.drum(dark, [0, 0.32, 0], 0.505, 0.11);
  p.drum(trim, [0, 0.41, 0], 0.47, 0.085);
  p.drum(hull, [0, 0.67, 0], 0.44, 0.44, 0.32);
  p.drum(dark, [0, 0.91, 0], 0.32, 0.1);
  p.drum(steel, [0, 2.52, 0], 0.204, 3.2, 0.15);
  for (const y of [1, 1.12, 3.8, 3.92]) p.drum(trim, [0, y, 0], 0.216, 0.065);
  p.drum(hull, [0, 4.09, 0], 0.235, 0.24);
  p.link(steel, [-0.07, 0.93, -0.09], [-0.07, 4.08, -0.09], 0.039);
  p.finish('mast');

  // Shared batches, independent transforms at each post.
  const swivel = new TransformNode(root.name + '_swivel', root.getScene());
  swivel.parent = root;
  swivel.metadata = { floodlightAxis: 'yaw' };
  const bracket = new MachineParts(swivel);
  bracket.link(hull, [0, 4.1, 0], [0, 4.48, 0.43], 0.205, 0.18);
  bracket.link(dark, [0, 3.98, 0], [0, 4.33, 0.7], 0.074);
  bracket.link(trim, [0, 4.44, 0.35], [0, 4.44, 0.8], 0.225, 0.145);
  bracket.link(steel, [0, 4.08, 0], [0, 4.54, 0.42], 0.039);
  bracket.link(dark, [-0.37, pivotY, pivotZ], [0.37, pivotY, pivotZ], 0.215);
  for (const x of [-0.38, 0.38])
    bracket.drum(trim, [x, pivotY, pivotZ], 0.14, 0.04, 0.14, 8, [0, 0, Math.PI / 2]);
  bracket.finish('bracket');

  const hinge = new TransformNode(root.name + '_hinge', root.getScene());
  hinge.parent = swivel;
  hinge.metadata = { floodlightAxis: 'tilt' };
  hinge.position.set(0, pivotY, pivotZ);
  hinge.rotation.x = -floodlightSettings().tilt * rad;
  const head = new MachineParts(hinge);
  const behind = (d: number): Point => [0, d - arm, 0];
  head.box(hull, behind(0.19), [0.67, 0.22, 0.53]);
  for (let x = -2; x <= 2; x++) {
    const fin = behind(0.325);
    fin[0] = x * 0.105;
    head.box(steel, fin, [0.044, 0.055, 0.41]);
  }
  head.box(trim, behind(0.085), [0.69, 0.062, 0.55]);
  head.box(dark, behind(0.045), [0.65, 0.055, 0.51]);
  lens.metadata = { ...lens.metadata, floodlight: true, growLamp: true };
  head.box(lens, behind(0.012), [0.564, 0.024, 0.426]);
  head.finish('luminaire');
}

// Project the cone onto the proposed level surface. The mounting angle makes
// its footprint asymmetric around the aim point. Never use it for clearance.
export function previewFloodlight(root: TransformNode) {
  const scene = root.getScene();
  const { origin, direction, angle, range } = FLOODLIGHT;
  const rim = new StandardMaterial(root.name + '_beam_guide', scene);
  rim.emissiveColor = Color3.FromHexString('#ffbf56').scale(1.5);
  rim.disableLighting = true;
  const show = (name: string, path: Vector3[], radius: number) => {
    const guide = MeshBuilder.CreateTube(
      root.name + name,
      { path, radius, tessellation: 6 },
      scene
    );
    guide.parent = root;
    guide.material = rim;
    guide.isPickable = false;
  };
  const rimPoints = [];
  for (let i = 0; i <= 64; i++) {
    const a = (Math.PI * i) / 32;
    const lateral = Math.sin(a) * Math.tan(angle / 2);
    const up = Math.cos(a) * Math.tan(angle / 2);
    const ray = new Vector3(
      lateral,
      direction.y + up * direction.z,
      direction.z - up * direction.y
    ).normalize();
    const edge = Math.sqrt((range * range - origin.y * origin.y) / (ray.x ** 2 + ray.z ** 2));
    const t = Math.min(edge, -origin.y / ray.y);
    rimPoints.push(new Vector3(t * ray.x, 0.14, origin.z + t * ray.z));
  }
  const aim = origin.z - (origin.y * direction.z) / direction.y;
  show('_pool', rimPoints, 0.075);
  show(
    '_aim',
    [
      new Vector3(-0.43, 0.09, aim - 0.4),
      new Vector3(0, 0.09, aim),
      new Vector3(0.43, 0.09, aim - 0.4),
    ],
    0.065
  );
  root.onDisposeObservable.addOnce(() => rim.dispose());
}

import {
  Color3,
  MeshBuilder,
  type PBRMaterial,
  StandardMaterial,
  type TransformNode,
  Vector3,
} from '@babylonjs/core';
import { MachineParts, type Point } from './MachineParts';
import { FLOODLIGHT } from './FloodlightSpec';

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
  // Angled cantilever, brace, cable and double-sided pivot.
  p.link(hull, [0, 4.1, 0], [0, 4.48, 0.43], 0.205, 0.18);
  p.link(dark, [0, 3.98, 0], [0, 4.33, 0.7], 0.074);
  p.link(trim, [0, 4.44, 0.35], [0, 4.44, 0.8], 0.225, 0.145);
  p.link(steel, [-0.07, 0.93, -0.09], [-0.07, 4.08, -0.09], 0.039);
  p.link(steel, [-0.07, 4.08, -0.09], [-0.07, 4.54, 0.42], 0.039);
  const { origin, direction } = FLOODLIGHT;
  const tilt: Point = [-Math.asin(direction.z), 0, 0];
  const behind = (d: number): Point => [0, origin.y - direction.y * d, origin.z - direction.z * d];
  p.link(dark, [-0.37, 4.36, 0.78], [0.37, 4.36, 0.78], 0.215);
  for (const x of [-0.38, 0.38])
    p.drum(trim, [x, 4.36, 0.78], 0.14, 0.04, 0.14, 8, [0, 0, Math.PI / 2]);
  p.box(hull, behind(0.19), [0.67, 0.22, 0.53], tilt);
  for (let x = -2; x <= 2; x++) {
    const fin = behind(0.325);
    fin[0] = x * 0.105;
    p.box(steel, fin, [0.044, 0.055, 0.41], tilt);
  }
  p.box(trim, behind(0.085), [0.69, 0.062, 0.55], tilt);
  p.box(dark, behind(0.045), [0.65, 0.055, 0.51], tilt);
  lens.metadata = { ...lens.metadata, floodlight: true, growLamp: true };
  p.box(lens, behind(0.012), [0.564, 0.024, 0.426], tilt);
  p.finish('luminaire');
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

import {
  Matrix,
  Mesh,
  PBRMaterial,
  Vector3,
  type TransformNode,
  type VertexData,
} from '@babylonjs/core';
import { SOY_SECONDS } from '../biology/Soy';
import { Parts, soyCanopy, soySockets } from './IndustrialModels';

const ivory = '#f0ead9',
  ink = '#203444',
  amber = '#ff9a24',
  alloy = '#96b6c3';
const pivot = 1.785,
  dock = 0.27;
const clipped = 1.65,
  landed = 3.46;

function smooth(t: number, a: number, b: number) {
  const u = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
}

// One rigid batch per moving joint. Only the transforms change during a sweep.
const shapes = new Map<string, VertexData>();
function picker(root: TransformNode) {
  const scene = root.getScene();
  const name = root.name + '_harvester';
  const finish = new PBRMaterial(name, scene);
  finish.metallic = 0.25;
  finish.roughness = 0.53;
  root.onDisposeObservable.addOnce(() => finish.dispose());
  function joint(id: string, build: (p: Parts) => void) {
    let geometry = shapes.get(id);
    if (!geometry) {
      const p = new Parts(false);
      build(p);
      const [head, ...rest] = Array.from(p.batches.values()).flat();
      geometry = head.merge(rest);
      shapes.set(id, geometry);
    }
    const mesh = new Mesh(name + '_' + id, scene);
    geometry.applyToMesh(mesh);
    mesh.material = finish;
    mesh.parent = root;
    mesh.metadata = { decorative: true };
    mesh.isPickable = mesh.checkCollisions = false;
    mesh.receiveShadows = true;
    return mesh;
  }
  const rotor = joint('rotor', (p) => {
    p.drum([0, 0, 0], 0.123, 0.119, ink);
    p.drum([0, 0.012, 0], 0.128, 0.061, amber);
    p.casing([0, 0, 0.182], [0.137, 0.104, 0.235], 0.027, ivory);
    p.box([0, 0.053, 0.188], [0.083, 0.008, 0.119], ink);
    p.strut([-0.089, 0, dock], [0.089, 0, dock], 0.057, amber, 10);
  });
  rotor.position.y = pivot;
  const rail = joint('rail', (p) => {
    for (const x of [-0.034, 0.034]) p.box([x, 0, 0.5], [0.023, 0.044, 1], alloy);
    p.box([0, 0, 0.27], [0.112, 0.073, 0.54], amber);
    p.box([0, 0, 0.52], [0.121, 0.081, 0.049], ink);
  });
  const lift = joint('lift', (p) => {
    p.drum([0, -0.5, 0], 0.027, 1, alloy, 'steel', 8);
    p.drum([0, -0.204, 0], 0.041, 0.46, ink, 'steel', 8);
  });
  const claw = joint('claw', (p) => {
    p.casing([0, 0, 0], [0.158, 0.057, 0.105], 0.019, ivory);
    p.box([0, 0, 0.052], [0.086, 0.024, 0.006], '#00cbd5');
    for (const side of [-1, 1]) {
      p.box([side * 0.068, -0.044, 0], [0.025, 0.089, 0.075], ink);
      p.box([side * 0.056, -0.09, 0], [0.049, 0.026, 0.075], amber);
    }
  });
  const pods = joint('pods', (p) => {
    for (const i of [-1, 0, 1])
      p.strut([i * 0.008, 0, 0], [i * 0.034, -0.122, i * 0.019], 0.021, i ? '#99ba32' : '#dae055');
  });
  // Parked and distant gardens need one draw and no per-frame callback.
  const parked = joint('parked', (p) => {
    p.batches.set('enamel', [
      shapes.get('rotor')!.clone(),
      shapes
        .get('claw')!
        .clone()
        .transform(Matrix.Translation(0, -0.035, dock)),
    ]);
  });
  parked.position.y = pivot;
  rail.parent = lift.parent = claw.parent = pods.parent = rotor;
  rail.position.z = dock;
  // The slider is horizontal over the tall inner ring. Beyond it, the elbow
  // pitches down under the glass. Lift the shears before any return travel.
  function pose(cup: number, t: number) {
    const moving = t > 0 && t < landed;
    rotor.setEnabled(moving);
    parked.isVisible = !moving;
    const { yaw, outer, y, radius } = soySockets[cup];
    const swivel = smooth(t, 0, 0.84) - smooth(t, 2.46, 3.18);
    const reach = smooth(t, 0.64, 1.27) - smooth(t, 2.03, 2.68);
    const lower = smooth(t, 1.26, 1.54) - smooth(t, 1.68, 2.03);
    const grip = smooth(t, 1.51, clipped) - smooth(t, 3.12, 3.24);
    const length = (radius - dock) * reach;
    const slope = outer ? 0.223 * smooth(reach, 0.62, 1) : 0;
    const extension = 0.035 + lower * (pivot - slope - 0.035 - (y + 0.642));
    rotor.rotation.y = Math.atan2(Math.sin(yaw), Math.cos(yaw)) * swivel;
    rail.rotation.x = Math.atan2(slope, length);
    rail.scaling.z = Math.max(0.001, Math.hypot(length, slope));
    lift.position.set(0, -slope, dock + length);
    lift.scaling.y = extension;
    claw.position.set(0, -slope - extension, dock + length);
    claw.scaling.x = 1 - 0.4 * grip;
    pods.isVisible = t >= clipped && t < landed;
    pods.position.copyFrom(claw.position);
    pods.position.y -= 0.047 + 4.9 * Math.max(0, t - 3.15) ** 2;
  }
  pose(0, 0);
  return pose;
}

/** Present one representative clip per committed tray harvest. Never advance the crop
 * from a render callback. A reload or an already-ripe blocked crop just shows its state. */
export function mountSoyHarvester(root: TransformNode) {
  const scene = root.getScene();
  const draw = soyCanopy(root);
  const pose = picker(root);
  let previous: number | undefined;
  let current: number[] = [];
  let progress: number | undefined;
  let target = 0,
    elapsed = landed;
  function step() {
    const before = elapsed;
    elapsed += Math.min(0.2, scene.getEngine().getDeltaTime() / 1000);
    if (before < clipped && elapsed >= clipped) draw(progress, current);
    pose(target, elapsed);
    if (elapsed >= landed) scene.onBeforeRenderObservable.removeCallback(step);
  }
  root.onDisposeObservable.addOnce(() => scene.onBeforeRenderObservable.removeCallback(step));
  return (growth: number | undefined, planted: number[], harvests: number) => {
    const before = current;
    const picked = previous !== undefined && harvests === previous + 1 && before.length > 0;
    previous = harvests;
    current = planted;
    progress = growth;
    if (
      picked &&
      scene.activeCamera &&
      Vector3.DistanceSquared(scene.activeCamera.globalPosition, root.getAbsolutePosition()) <
        40 * 40
    ) {
      target = before[(harvests - 1) % before.length];
      draw(SOY_SECONDS, before);
      if (elapsed >= landed) scene.onBeforeRenderObservable.add(step);
      elapsed = 0;
    } else if (elapsed >= clipped) draw(growth, planted);
  };
}

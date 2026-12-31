import { TransformNode, type PBRMaterial } from '@babylonjs/core';
import { MachineParts } from './MachineParts';

interface RefineryMaterials {
  hull: PBRMaterial;
  darkMetal: PBRMaterial;
  accentMetal: PBRMaterial;
  amberGlow: PBRMaterial;
  cyanGlow: PBRMaterial;
}

/** A ceramic crucible and a wet-feed column on a common service plinth. */
export function buildRefinery(root: TransformNode, m: RefineryMaterials) {
  const p = new MachineParts(root);
  const { hull, darkMetal: frame, accentMetal: steel, amberGlow: heat, cyanGlow: water } = m;
  for (const x of [-1.03, 1.03]) {
    p.box(frame, [x, 0.11, 0], [0.32, 0.22, 1.94]);
    for (const z of [-0.8, 0.8]) p.box(steel, [x, 0.05, z], [0.46, 0.1, 0.46]);
  }
  // Solid faces at the heights where pipes, wire and conveyors dock.
  p.casing(steel, [0, 0.24, 0], [2.7, 2.1, 0.15], 0.13, 0, true);
  p.casing(frame, [0, 0.43, 0], [2.6, 2.02, 0.25], 0.1, 0, true);
  p.casing(hull, [0, 0.59, 0], [2.7, 2.1, 0.1], 0.13, 0, true);

  // Heat bands between the crucible's cladding rings, under a flared ore hopper.
  const x = -0.51;
  p.drum(frame, [x, 1.25, 0], 1.35, 1.24, 1.35, 16);
  for (const y of [0.88, 1.27, 1.66]) {
    p.drum(hull, [x, y, 0], 1.43, 0.29, 1.43, 16);
    p.drum(heat, [x, y + 0.19, 0], 1.38, 0.045, 1.38, 16);
  }
  for (const side of [-1, 1]) {
    for (const face of [-1, 1]) {
      p.box(steel, [x + side * 0.49, 1.26, face * 0.49], [0.14, 1.24, 0.14]);
    }
  }
  p.drum(steel, [x, 1.95, 0], 1.54, 0.18, 0.86, 16);
  p.drum(frame, [x, 2.09, 0], 0.75, 0.12, 0.75, 16);
  p.drum(hull, [x, 2.33, 0], 0.72, 0.39, 1.42, 16);
  p.drum(frame, [x, 2.52, 0], 1.5, 0.05, 1.5, 16);
  // A circular guard and grate make the feed hopper readable in drone view.
  for (let i = 0; i < 16; i++) {
    const a = (Math.PI * i) / 8;
    p.box(steel, [x + 0.7 * Math.sin(a), 2.57, 0.7 * Math.cos(a)], [0.28, 0.06, 0.1], [0, a, 0]);
  }
  for (let i = -3; i <= 3; i++) {
    const dx = i * 0.16;
    const length = 2 * Math.sqrt(0.67 ** 2 - dx ** 2);
    p.box(hull, [x + dx, 2.56, 0], [0.045, 0.045, length]);
  }

  // Recessed casting door and transfer lip at the front.
  p.casing(frame, [x, 0.9, 0.74], [0.89, 0.52, 0.36]);
  p.casing(steel, [x, 0.9, 0.93], [0.8, 0.39, 0.06]);
  p.box(frame, [x, 0.88, 0.97], [0.64, 0.21, 0.04]);
  p.box(heat, [x, 0.91, 1], [0.55, 0.055, 0.03]);
  p.box(steel, [x, 0.75, 1.01], [0.73, 0.06, 0.18]);

  // Return pipe and radiator behind the blue feed tank.
  p.drum(hull, [0.79, 1.3, 0.18], 0.88, 1.34, 0.88, 16);
  for (const y of [0.71, 1.16, 1.92]) p.drum(steel, [0.79, y, 0.18], 0.94, 0.1, 0.94, 16);
  p.drum(frame, [0.79, 2, 0.18], 0.86, 0.12, 0.49, 16);
  p.drum(water, [0.79, 1.81, 0.18], 0.89, 0.05, 0.89, 16);
  p.box(frame, [0.79, 1.48, 0.62], [0.18, 0.49, 0.08]);
  p.box(water, [0.79, 1.48, 0.67], [0.07, 0.38, 0.025]);
  p.box(frame, [0.79, 1.22, -0.65], [0.74, 1.2, 0.36]);
  for (let i = 0; i < 7; i++) p.box(steel, [0.79, 0.8 + i * 0.16, -0.65], [0.94, 0.06, 0.54]);
  p.link(steel, [0.79, 1.8, -0.65], [0.79, 2.25, -0.65], 0.15);
  p.link(steel, [0.79, 2.25, -0.65], [0.79, 2.25, 0.18], 0.15);
  p.link(steel, [0.79, 2.25, 0.18], [0.79, 2.04, 0.18], 0.15);
  for (const z of [-0.65, 0.18]) p.box(frame, [0.79, 2.25, z], [0.2, 0.2, 0.2]);
  p.link(steel, [0.79, 0.94, 0.18], [0.1, 0.94, 0.18], 0.17);
  p.finish('refinery');
  const drive = new TransformNode(
    root.name.replace(/_root$/, '') + '_refinery_drive',
    root.getScene()
  );
  drive.parent = root;
  drive.position.set(x, 2.64, 0);
  drive.metadata = { machineMechanism: 'refinery-agitator' };
  const rotor = new MachineParts(drive);
  rotor.drum(steel, [0, 0, 0], 0.15, 0.36);
  for (let i = 0; i < 3; i++) {
    const angle = (i * Math.PI * 2) / 3;
    rotor.link(steel, [0, 0, 0], [Math.sin(angle) * 0.58, 0, Math.cos(angle) * 0.58], 0.09);
  }
  rotor.finish('agitator');
}

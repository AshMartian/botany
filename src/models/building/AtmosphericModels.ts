import type { PBRMaterial, TransformNode } from '@babylonjs/core';
import { MachineParts } from './MachineParts';

interface AtmosphericMaterials {
  hull: PBRMaterial;
  darkMetal: PBRMaterial;
  accentMetal: PBRMaterial;
  cyanGlow: PBRMaterial;
  amberGlow: PBRMaterial;
  greenGlow: PBRMaterial;
}

/** Standalone process skids in metres. Pipes depict equipment, not extra resource stores. */
export function buildAtmospheric(
  root: TransformNode,
  preset: 'moxie' | 'sabatier' | 'methane_generator',
  m: AtmosphericMaterials
) {
  const p = new MachineParts(root);
  const { hull, darkMetal: frame, accentMetal: steel, cyanGlow: oxygen } = m;
  // Four supported feet, joined by two channel skids. Everything rests at y=0.
  for (const x of [-1.25, 1.25]) {
    p.box(frame, [x, 0.11, 0], [0.27, 0.22, 2.7]);
    for (const z of [-1.14, 1.14]) {
      p.box(steel, [x, 0.055, z], [0.49, 0.11, 0.42]);
      p.box(hull, [x, 0.18, z], [0.32, 0.08, 0.25]);
    }
  }
  for (const z of [-0.96, 0.96]) p.box(steel, [0, 0.26, z], [3.18, 0.14, 0.2]);
  p.box(frame, [0, 0.34, 0], [3.3, 0.13, 2.52]);

  if (preset === 'methane_generator') {
    // Horizontal generator shaft on saddles. The pairs of insulated
    // cylinders and the raised exhaust distinguish it from the gas plants.
    const axis: [number, number, number] = [0, 0, Math.PI / 2];
    for (const x of [-1.1, 0, 1.1]) p.casing(steel, [x, 0.63, 0], [0.33, 0.5, 1.44], 0.05);
    p.drum(frame, [0, 1.12, 0], 1.17, 2.91, 1.17, 24, axis);
    p.drum(hull, [-0.95, 1.12, 0], 1.32, 0.81, 1.32, 24, axis);
    for (const x of [-1.39, -0.56, 1.28]) p.drum(steel, [x, 1.12, 0], 1.38, 0.09, 1.38, 24, axis);
    for (const x of [-1.48, 1.48]) {
      p.drum(frame, [x, 1.12, 0], 1.03, 0.14, 1.03, 24, axis);
      p.drum(m.amberGlow, [x * 1.05, 1.12, 0], 0.77, 0.04, 0.77, 24, axis);
      p.drum(steel, [x * 1.06, 1.12, 0], 0.61, 0.04, 0.61, 20, axis);
    }
    for (const x of [-0.21, 0.34, 0.89]) {
      for (const side of [-1, 1]) {
        const tilt: [number, number, number] = [side * 0.46, 0, 0];
        p.drum(steel, [x, 1.8, side * 0.42], 0.45, 0.78, 0.45, 12, tilt);
        p.drum(hull, [x, 2.1, side * 0.57], 0.5, 0.22, 0.5, 12, tilt);
        for (const y of [1.75, 1.83, 1.91])
          p.drum(frame, [x, y, side * (0.42 + (y - 1.8) * 0.5)], 0.5, 0.04, 0.5, 12, tilt);
      }
    }
    p.link(steel, [-1, 1.28, -0.33], [-1, 1.28, -0.91], 0.31);
    p.drum(steel, [-1, 1.94, -0.91], 0.31, 1.55, 0.31, 16);
    for (const y of [2.32, 2.46, 2.6]) p.drum(frame, [-1, y, -0.91], 0.4, 0.075, 0.4, 16);
    for (const [x, finish] of [
      [0.22, m.greenGlow],
      [1, oxygen],
    ] as const) {
      p.link(steel, [x, 0.86, 0.36], [x, 0.86, 1.25], 0.2);
      p.drum(finish, [x, 0.86, 1.23], 0.29, 0.12, 0.29, 16, [Math.PI / 2, 0, 0]);
    }
  } else if (preset === 'moxie') {
    // Insulated SOXE hot box: replaceable ceramic panels around the oxygen stack.
    p.casing(steel, [-0.68, 1.01, -0.13], [1.63, 1.24, 1.75], 0.11);
    p.casing(hull, [-0.68, 1.07, -0.13], [1.7, 1.1, 1.8], 0.09);
    for (const x of [-1.19, -0.68, -0.17]) {
      p.box(frame, [x, 1.08, 0.782], [0.035, 0.91, 0.04]);
      p.box(steel, [x, 1.62, -0.13], [0.06, 0.06, 1.73]);
    }
    p.box(frame, [-0.68, 1.32, 0.808], [1.32, 0.19, 0.025]);
    p.box(m.amberGlow, [-0.68, 1.32, 0.826], [0.78, 0.045, 0.018]);
    // Cylindrical filter/compressor with a louvred atmospheric CO2 inlet cap.
    p.drum(frame, [0.93, 0.55, -0.22], 0.87, 0.3, 0.75, 16);
    p.drum(steel, [0.93, 1.17, -0.22], 0.71, 0.98, 0.71, 16);
    for (const y of [0.73, 1.12, 1.59]) p.drum(frame, [0.93, y, -0.22], 0.76, 0.065, 0.76, 16);
    p.drum(hull, [0.93, 1.8, -0.22], 0.81, 0.37, 0.81, 16);
    for (let i = 0; i < 5; i++)
      p.drum(frame, [0.93, 1.68 + i * 0.061, -0.22], 0.86, 0.022, 0.86, 16);
    p.drum(hull, [0.93, 2.015, -0.22], 0.94, 0.08, 0.82, 16);
    p.link(steel, [0.93, 0.83, 0.15], [0.93, 0.83, 0.64], 0.14);
    p.link(steel, [0.93, 0.83, 0.64], [0.18, 0.83, 0.64], 0.14);
    // CO exhaust remains physically separated from the blue oxygen outlet.
    p.link(frame, [-1.12, 1.64, -0.68], [-1.12, 2.16, -0.68], 0.15);
    p.drum(steel, [-1.12, 2.18, -0.68], 0.3, 0.09, 0.3, 12);
    p.link(steel, [-0.1, 0.6, 0.67], [-0.1, 0.6, 1.25], 0.17);
    p.drum(oxygen, [-0.1, 0.6, 1.25], 0.24, 0.085, 0.24, 12, [Math.PI / 2, 0, 0]);
  } else {
    // Catalyst reactor with a flanged pressure shell and serviceable end caps.
    p.drum(steel, [-0.8, 1.27, -0.13], 0.95, 1.67, 0.95, 20);
    for (const y of [0.55, 0.79, 1.79, 2.07]) p.drum(frame, [-0.8, y, -0.13], 1.01, 0.08, 1.01, 20);
    p.drum(hull, [-0.8, 2.17, -0.13], 1, 0.21, 0.51, 20);
    p.drum(m.amberGlow, [-0.8, 1.94, -0.13], 0.97, 0.035, 0.97, 20);
    // Electrolyzer stack beside the reactor, visibly different from the MOXIE box.
    p.casing(frame, [0.48, 0.99, 0.28], [0.93, 1.18, 1.43], 0.07);
    for (let i = 0; i < 8; i++) p.box(steel, [0.48, 1, -0.33 + i * 0.17], [1.02, 1.02, 0.055]);
    for (const z of [-0.44, 1]) p.box(hull, [0.48, 1, z], [1.06, 1.2, 0.09]);
    // Aft dry radiator: open fin gaps and guard rails, no plane through the reactor.
    for (const x of [-0.16, 1.36]) p.box(frame, [x, 1.3, -0.94], [0.09, 1.82, 0.16]);
    for (let i = 0; i < 9; i++) p.box(steel, [0.6, 0.56 + i * 0.185, -0.94], [1.47, 0.055, 0.31]);
    p.link(steel, [-0.8, 2.16, -0.13], [-0.8, 2.45, -0.13], 0.14);
    p.link(steel, [-0.8, 2.45, -0.13], [0.48, 2.45, -0.13], 0.14);
    p.link(steel, [0.48, 2.45, -0.13], [0.48, 1.63, -0.13], 0.14);
    // Condenser/recycle vessel returns water internally, not as new output stock.
    p.drum(hull, [1.26, 0.88, 0.27], 0.42, 0.86, 0.42, 12);
    p.drum(frame, [1.26, 1.33, 0.27], 0.46, 0.07, 0.46, 12);
    p.link(steel, [1.26, 1.36, 0.27], [1.26, 1.65, 0.27], 0.09);
    p.link(steel, [1.26, 1.65, 0.27], [0.48, 1.65, 0.27], 0.09);
    // Three labelled-by-colour service couplings: water, oxygen and methane.
    for (const [x, finish] of [
      [-0.8, oxygen],
      [0.1, oxygen],
      [0.95, m.greenGlow],
    ] as const) {
      p.link(steel, [x, 0.56, 0.91], [x, 0.56, 1.28], 0.15);
      p.drum(finish, [x, 0.56, 1.28], 0.23, 0.08, 0.23, 12, [Math.PI / 2, 0, 0]);
    }
  }
  // Shared recessed controller and a protected manual isolation handle.
  p.box(frame, [-0.5, 0.66, 1.13], [0.09, 0.58, 0.1]);
  p.casing(frame, [-0.75, 1.07, 1.18], [0.57, 0.4, 0.16], 0.04);
  p.box(oxygen, [-0.75, 1.14, 1.27], [0.31, 0.045, 0.015]);
  for (const x of [-0.9, -0.6]) p.box(steel, [x, 0.97, 1.28], [0.055, 0.07, 0.03]);
  p.finish(preset);
}

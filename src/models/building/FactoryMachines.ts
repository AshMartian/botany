import type { BayKind } from '@/models/machines/FactoryBays';
import type { Palette } from './Arcology';
import type { MachineParts, Point } from './MachineParts';
import { rollerTop } from './OreMill';

const face: Point = [Math.PI / 2, 0, 0];

/** All equipment mounts to the same service skid. Local +Z faces the operator. */
export function buildWorkcell(p: MachineParts, m: Palette, kind: BayKind) {
  p.casing(m.frame, [0, 0.19, 0], [2.16, 0.236, 1.88], 0.054);
  p.casing(m.steel, [0, 0.691, 0], [2.21, 0.872, 2.02], 0.11);
  p.casing(m.frame, [0, 1.113, 0], [2.284, 0.172, 2.126]);
  for (const x of [-0.54, 0.54]) {
    p.casing(m.frame, [x, 0.65, 1.018], [0.976, 0.582, 0.04]);
    p.casing(m.shell, [x, 0.65, 1.043], [0.914, 0.521, 0.034]);
    p.box(m.hazard, [x, 0.786, 1.066], [0.912, 0.101, 0.023]);
    for (let i = 0; i < 3; i++)
      p.box(m.frame, [x + 0.16, 0.493 + i * 0.074, 1.069], [0.398, 0.034, 0.026]);
    p.box(m.cyan, [x - 0.281, 0.56, 1.066], [0.084, 0.143, 0.037]);
  }
  if (kind === 'mill') {
    for (let i = -2; i <= 2; i++)
      p.drum(m.steel, [i * 0.438, rollerTop - 0.106, 0], 0.212, 1.993, undefined, 10, face);
    p.casing(m.frame, [0, rollerTop + 0.37, 0], [1.02, 0.74, 0.88]);
    p.box(m.shell, [0, rollerTop + 0.44, 0.39], [0.96, 0.56, 0.118]);
    p.drum(m.hazard, [-0.09, rollerTop + 0.47, 0.452], 0.45, 0.067, undefined, 12, face);
    p.box(m.hazard, [0, 2.345, -1.036], [0.376, 4.544, 0.23]);
    p.link(m.steel, [0, 3.61, -1.036], [0, 4.38, -0.395], 0.194, 0.169);
    p.casing(m.steel, [0, 4.505, -0.11], [0.62, 0.347, 2.12]);
    p.box(m.amber, [0, 4.301, 0.59], [0.416, 0.074, 0.621]);
    p.drum(m.frame, [0, 3.76, 0], 0.748, 1.203, 0.884);
    p.drum(m.cyan, [0, 3.132, 0], 0.742, 0.107);
    for (const s of [-1, 1]) {
      p.drum(m.hazard, [0, 3.67 + s * 0.284, 0], 0.92, 0.071);
      p.link(m.steel, [s * 0.24, 4.37, -0.65], [s * 0.24, 3.31, -0.65], 0.092);
      p.link(m.steel, [s * 0.24, 3.31, -0.65], [s * 0.24, 3.31, -0.22], 0.092);
    }
  }
  if (kind === 'press') press(p, m);
  if (kind === 'assembler') assembler(p, m);
  p.finish(kind);
}

function press(p: MachineParts, m: Palette) {
  // Four tie bars, sliding crosshead and a stepped die.
  for (const x of [-0.88, 0.88]) {
    for (const z of [-0.51, 0.51]) {
      p.drum(m.steel, [x, 2.472, z], 0.183, 2.647);
      for (const y of [1.32, 3.764]) p.drum(m.frame, [x, y, z], 0.315, 0.237, undefined, 8);
    }
    p.box(m.hazard, [x, 2.37, -0.91], [0.242, 2.418, 0.271]);
    p.box(m.cyan, [x, 2.89, -0.766], [0.083, 0.641, 0.026]);
  }
  p.casing(m.shell, [0, 3.463, 0], [2.224, 0.49, 1.647], 0.111);
  p.drum(m.frame, [0, 3.971, 0], 1.096, 0.59, 0.924, 16);
  p.drum(m.hazard, [0, 4.271, 0], 0.974, 0.098);
  p.drum(m.frame, [0, 3.123, 0], 0.993, 0.298);
  p.drum(m.steel, [0, 1.342, 0], 1.529, 0.292, 1.365, 16);
  p.drum(m.frame, [0, 1.529, 0], 1.16, 0.109);
  p.box(m.frame, [0, 3.463, 0.834], [1.216, 0.303, 0.052]);
  p.box(m.amber, [0, 3.463, 0.869], [0.966, 0.071, 0.027]);
}

function assembler(p: MachineParts, m: Palette) {
  p.drum(m.steel, [0, 1.264, 0.267], 1.337, 0.161, undefined, 16);
  p.drum(m.cyan, [0, 1.38, 0.267], 1.23, 0.083, undefined, 16);
  p.drum(m.frame, [0, 1.461, 0.267], 1.328, 0.108, undefined, 16);
  for (const s of [-1, 1]) {
    const a: Point = [s * 0.751, 1.658, -0.462];
    const b = elbow(s);
    p.drum(m.frame, [a[0], 1.414, a[2]], 0.686, 0.453, 0.51);
    p.link(m.hazard, a, b, 0.317, 0.389);
    p.link(m.steel, [s * 0.608, 1.658, -0.441], [s * 0.646, 2.939, -0.57], 0.106);
    const axis: Point = [0, 0, Math.PI / 2];
    for (const joint of [a, b]) {
      const [x, y, z] = joint;
      p.drum(m.frame, joint, 0.47, 0.482, undefined, 12, axis);
      p.drum(m.hazard, [x + s * 0.25, y, z], 0.372, 0.093, undefined, 12, axis);
      p.drum(m.steel, [x + s * 0.309, y, z], 0.179, 0.056, undefined, 8, axis);
    }
  }
}

export function elbow(side: number): Point {
  return [side * 0.884, 2.964, -0.61];
}

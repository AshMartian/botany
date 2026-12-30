import { CreateCylinderVertexData, Quaternion } from '@babylonjs/core';
import type { Parts } from './IndustrialModels';
import type { Point } from './MachineParts';

const hull = '#e4e5dc',
  shadow = '#1c2d38',
  frame = '#526779',
  steel = '#a2b4be',
  orange = '#e96928',
  teal = '#188692',
  light = '#82f9ff';
const tau = 2 * Math.PI;
const radial = (r: number, y: number, a: number): Point => [r * Math.sin(a), y, r * Math.cos(a)];

// The receiving mast suspends a retractable transfer head over a marked
// docking socket. A pair of insulated tanks sits behind the cargo hatch.
export function airTerminal(p: Parts) {
  p.casing([0, 0.16, 0], [5.4, 0.32, 4.4], 0.48, shadow, 'steel');
  p.casing([0, 0.39, 0], [5.28, 0.16, 4.27], 0.43, steel, 'steel');
  p.casing([0, 0.55, -0.6], [4.88, 0.19, 2.72], 0.26, frame, 'steel');
  for (const s of [-1, 1]) {
    const x = 1.48 * s;
    p.profile(
      [
        [0.63, 0.79, shadow],
        [0.96, 0.79, shadow],
        [1.14, 0.84, steel],
        [1.32, 0.84, teal, 'enamel'],
        [1.4, 0.82, light, 'light'],
        [3.71, 0.82, hull, 'enamel'],
        [3.8, 0.84, frame],
        [4.04, 0.84, teal, 'enamel'],
        [4.16, 0.8, hull, 'enamel'],
        [4.4, 0.64, hull, 'enamel'],
        [4.55, 0.39, hull, 'enamel'],
        [4.59, 0.18, steel],
        [4.75, 0.18, shadow],
      ],
      24,
      x,
      -0.76
    );
    for (const y of [1.77, 3.39]) p.drum([x, y, -0.76], 0.844, 0.07, frame, 'steel', 24);
    p.hose(
      [
        [x, 4.72, -0.76],
        [x, 4.87, -0.76],
        [x * 0.91, 4.99, -0.76],
        [0, 4.99, -0.76],
      ],
      0.081,
      steel
    );
    p.hose(
      [
        [x, 1.84, -0.18],
        [x, 1.84, 0.2],
        [x, 1.67, 0.42],
        [x, 0.61, 0.42],
      ],
      0.11,
      steel
    );
    p.casing([s * 2.12, 0.89, 0.95], [0.53, 0.86, 1.82], 0.09, hull);
    for (let i = 0; i < 7; i++) p.box([s * 2.12, 1.32, 0.32 + i * 0.19], [0.4, 0.055, 0.1], frame);
    p.box([s * 2.12, 1.06, 1.89], [0.37, 0.17, 0.075], light, 0, 'light');
    p.box([s * 1.48, 0.484, 1.26], [0.1, 0.025, 1.48], orange);
    // Gantry legs and cross braces.
    for (const z of [-1.14, -0.37]) {
      p.box([0.39 * s, 3.37, z], [0.18, 5.6, 0.18], frame, 0, 'steel');
      for (let j = 0; j < 6; j++) {
        p.strut(
          [0.39 * s, 0.73 + j * 0.88, z],
          [0.39 * s, 1.61 + j * 0.88, -1.51 - z],
          0.056,
          steel,
          6
        );
      }
    }
  }
  for (let i = 0; i < 7; i++)
    p.box([0, 0.73 + i * 0.88, -0.76], [1, 0.12, 1.03], i % 2 ? orange : steel);
  p.casing([0, 6.26, 0.15], [1.26, 0.51, 3.16], 0.17, hull);
  p.box([0, 6.56, 0.16], [0.82, 0.11, 2.86], teal);
  p.casing([0, 6.56, -0.79], [1.07, 0.35, 1.08], 0.11, frame);
  p.drum([0, 6.82, -0.79], 0.12, 0.2, light, 'light');
  p.strut([0, 5, -0.37], [0, 6.04, 0.65], 0.14, orange, 8, 'enamel');
  p.drum([0, 5.84, 1.21], 0.36, 0.48, shadow);
  p.drum([0, 5.49, 1.21], 0.21, 0.32, steel);
  p.drum([0, 5.28, 1.21], 0.44, 0.18, orange, 'enamel');
  p.drum([0, 5.16, 1.21], 0.32, 0.06, light, 'light');
  p.casing([0, 1.14, 0.07], [2.45, 1.17, 1.05], 0.18, hull);
  p.box([0, 1.15, 0.616], [1.98, 0.93, 0.062], shadow);
  for (let i = 0; i < 5; i++) p.box([0, 0.83 + 0.146 * i, 0.65], [1.78, 0.116, 0.048], frame);
  p.box([0, 1.54, 0.65], [1.74, 0.056, 0.052], light, 0, 'light');
  p.drum([0, 0.524, 1.23], 0.83, 0.11, shadow, 'steel', 24);
  p.ring([0, 0.586, 1.23], 1.42, 0.07, orange, 24);
  p.drum([0, 0.589, 1.23], 0.36, 0.024, teal, 'enamel');
}

// A mineralisation well with an armoured lid, radial hydraulic rams,
// sealed flanges and a pair of elevated pulveriser hoppers.
export function carbonVault(p: Parts) {
  p.profile(
    [
      [0, 2.89, shadow],
      [0.27, 2.89, frame],
      [0.43, 2.74, steel],
      [0.51, 2.74, orange, 'enamel'],
      [0.58, 2.53, shadow],
      [1.52, 2.21, frame],
      [1.62, 2.27, shadow],
      [1.88, 2.27, hull, 'enamel'],
      [2.01, 2.13, orange, 'enamel'],
      [2.05, 1.85, steel],
      [2.09, 1.75, shadow],
      [2.11, 1.68, light, 'light'],
      [2.15, 1.61, frame],
      [2.31, 1.32, steel],
      [2.39, 1.29, shadow],
    ],
    36
  );
  p.bolts(1.94, 2.07, 24, 0.065);
  for (let i = 0; i < 12; i++) {
    const a = (i * tau) / 12;
    if (i) {
      p.box(radial(2.38, 1.07, a), [0.4, 1.07, 0.22], shadow, a, 'steel');
      p.box(radial(2.47, 1.62, a), [0.51, 0.18, 0.64], orange, a);
      p.box(radial(2.57, 0.57, a), [0.49, 0.21, 0.56], frame, a, 'steel');
      p.drum(radial(2.53, 1.74, a), 0.117, 0.083, frame, 'steel', 6);
      p.strut(radial(2.68, 0.64, a), radial(2.53, 1.55, a), 0.106, steel);
      p.strut(radial(2.68, 0.64, a), radial(2.6, 1.13, a), 0.141, frame);
      p.strut(radial(2.61, 1.09, a), radial(2.6, 1.17, a), 0.158, orange, 10, 'enamel');
    }
    if (i % 2) continue;
    p.box(radial(1.04, 2.42, a), [0.25, 0.09, 0.48], steel, a);
    p.drum(radial(1.12, 2.5, a), 0.072, 0.11, orange, 'enamel', 6);
  }
  p.drum([0, 2.48, 0], 0.76, 0.22, hull, 'enamel', 12, 0.63);
  p.drum([0, 2.63, 0], 0.47, 0.13, frame, 'steel', 12);
  for (let i = -2; i <= 2; i++)
    p.box([0, 2.7, i * 0.133], [0.71 - 0.07 * Math.abs(i), 0.042, 0.07], shadow);
  for (const s of [-1, 1]) {
    const x = 1.09 * s;
    p.profile(
      [
        [1.73, 0.26, frame],
        [2.5, 0.27, frame],
        [3, 0.62, hull, 'enamel'],
        [3.25, 0.62, orange, 'enamel'],
        [3.88, 0.62, hull, 'enamel'],
        [3.95, 0.66, frame],
        [4.02, 0.66, steel],
        [4.05, 0.55, shadow],
      ],
      20,
      x,
      -1.39
    );
    for (let i = -2; i <= 2; i++)
      p.box([x + i * 0.17, 4.055, -1.39], [0.06, 0.04, 1.01 - Math.abs(i) * 0.099], frame);
    for (const dx of [-0.45, 0.45])
      p.strut([x + dx, 1.41, -1.51], [x + dx, 3.11, -1.51], 0.072, steel);
    p.hose(
      [
        [x, 3.53, -1.05],
        [x, 3.53, -0.55],
        [x, 3.39, -0.34],
        [x, 2.38, -0.34],
      ],
      0.11,
      steel
    );
    p.drum([x, 2.66, -0.34], 0.15, 0.11, orange, 'enamel');
  }
  p.casing([0, 1.02, 2.55], [1.62, 1.22, 0.76], 0.11, hull);
  p.box([0, 1.11, 2.94], [1.41, 0.72, 0.06], shadow);
  for (let i = -3; i <= 3; i++) p.box([i * 0.18, 1.02, 2.98], [0.085, 0.33, 0.055], frame);
  p.box([0, 1.34, 2.98], [1.21, 0.085, 0.05], light, 0, 'light');
}

// Two rings of individually backed hexagonal mirror segments. Local offsets
// follow the tilted face, so the support spider seats behind the mirror.
export function solarMirror(p: Parts) {
  p.drum([0, 0.16, 0], 2.25, 0.32, frame, 'steel', 16, 2.11);
  p.drum([0, 0.42, 0], 1.91, 0.21, hull, 'enamel', 16);
  p.ring([0, 0.55, 0], 2.99, 0.09, orange, 24);
  p.bolts(1.75, 0.54, 16, 0.065);
  p.drum([0, 0.66, 0], 1.16, 0.26, shadow, 'steel', 16);
  for (const s of [-1, 1]) {
    for (const z of [-1.09, 0.67]) {
      p.strut([s * 0.67, 0.56, z], [s * 0.47, 3.43, -0.53], 0.116, steel);
      p.strut([s * 0.67, 0.58, z], [s * 0.57, 1.96, z * 0.5 - 0.25], 0.159, hull, 10, 'enamel');
    }
    p.casing([s * 1.99, 0.45, 0.07], [0.68, 0.9, 1.92], 0.11, hull);
    p.casing([s * 1.99, 0.98, 0.07], [0.57, 0.19, 1.77], 0.09, frame);
    for (let j = 0; j < 5; j++)
      p.box(
        [s * 1.99, 1.07, -0.58 + j * 0.32],
        [0.43, 0.08, 0.21],
        j === 0 ? light : steel,
        0,
        j === 0 ? 'light' : 'steel'
      );
  }
  p.strut([-0.79, 3.45, -0.53], [0.79, 3.45, -0.53], 0.35, frame, 16);
  for (const sign of [-1, 1]) {
    const shaft = (x: number): Point => [sign * x, 3.45, -0.53];
    p.strut(shaft(0.59), shaft(0.76), 0.39, orange, 16, 'enamel');
    p.strut(shaft(0.76), shaft(0.83), 0.3, steel, 16);
    p.strut(shaft(0.8), shaft(0.87), 0.18, shadow, 8);
    p.hose(
      [
        shaft(0.84),
        [sign * 1.01, 3.3, -0.59],
        [sign * 1.05, 2.92, -0.72],
        [sign * 0.96, 1.32, -0.82],
        [sign * 1.18, 0.58, -0.91],
        [sign * 1.69, 0.39, -0.82],
      ],
      0.06,
      shadow
    );
  }
  const tilt = 1.02,
    c = Math.cos(tilt),
    s = Math.sin(tilt);
  const face = (x: number, y: number, d: number): Point => [
    x,
    3.77 + y * s + d * c,
    y * -c + d * s,
  ];

  const pitch = 0.64;
  const gold = ['#ffcf79', '#ffe6b9', '#f9b454', '#e58f38', '#ffd994'];
  for (let q = -2; q <= 2; q++) {
    for (let r = -2; r <= 2; r++) {
      if (Math.abs(q + r) > 2) continue;
      const x = 1.5 * pitch * q,
        y = Math.sqrt(3) * pitch * (r + q / 2);
      // A shallow paraboloid. Cant each tile with the backing so a moving
      // observer sees the reflected horizon sweep across the facets.
      const offset = 0.026 * (x * x + y * y);
      const orientation = Quaternion.FromEulerAngles(tilt + y * 0.052, 0, x * 0.052);
      const segment = (radius: number, depth: number) =>
        CreateCylinderVertexData({
          diameter: 2 * radius,
          tessellation: 6,
          height: depth,
        });
      p.add(segment(0.632, 0.14), shadow, face(x, y, offset - 0.067), orientation, 'steel');
      p.add(
        segment(0.601, 0.04),
        gold[(q + 3 * r + 10) % 5],
        face(x, y, offset + 0.019),
        orientation,
        'mirror'
      );
      p.strut(face(x, y, offset - 0.125), face(x * 0.72, y * 0.72, -0.39), 0.047, steel, 6);
    }
  }
  for (let i = 0; i < 6; i++) {
    const a = (tau * i) / 6;
    const rim = (angle: number) => face(1.6 * Math.sin(angle), 1.6 * Math.cos(angle), -0.39);
    p.strut(face(0, 0, -0.57), rim(a), 0.08, hull, 8, 'enamel');
    p.strut(rim(a), rim(a + tau / 6), 0.062, steel);
  }
}

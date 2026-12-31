import type { Parts } from './IndustrialModels';

const shell = '#eee5cb',
  dark = '#213342',
  steel = '#617888',
  cool = '#72e3fb',
  amber = '#ffac46',
  mint = '#58d897';

// A clear +Z approach lines up with the actual visitor path and seat anchors.
function shop(p: Parts, dine: boolean) {
  const w = dine ? 2.24 : 1.6,
    d = dine ? 2.18 : 1.58,
    trim = dine ? '#ce5030' : '#158565';
  p.casing([0, 0.075, 0], [2 * w, 0.15, 2 * d], 0.28, steel, 'steel');
  p.casing([0, 2.78, 0], [2 * w, 0.2, 2 * d], 0.35, dark);
  p.casing([0, 2.91, 0], [2 * w, 0.15, 2 * d], 0.35, trim, 'enamel', 0.07);
  p.casing([0, 3.05, -0.28], [w * 1.6, 0.2, d * 1.35], 0.25, shell, 'enamel', 0.1);
  for (const x of [-1, 1]) {
    for (const z of [-1, 1])
      p.casing([x * (w - 0.26), 1.45, z * (d - 0.26)], [0.22, 2.65, 0.22], 0.045, shell);
    p.box([x * (w - 0.2), 0.56, 0], [0.15, 0.84, d * 1.65], trim);
    p.box([x * (w - 0.2), 1.02, 0], [0.2, 0.1, d * 1.65], shell);
    p.box([x * (w - 0.2), 1.81, 0], [0.055, 1.45, d * 1.65], '#a6d3dc', 0, 'glass');
    p.box([x * (w - 0.2), 2.58, 0], [0.09, 0.07, d * 1.65], dine ? amber : mint, 0, 'light');
  }
  // Striped awning, fascia light and service hatch on the back.
  for (let i = -4; i <= 4; i++)
    p.box(
      [(i * (w - 0.3) * 2) / 9, 2.58, d - 0.36],
      [((w - 0.3) * 2) / 9, 0.19, 0.68],
      i % 2 ? shell : trim
    );
  p.box([0, 2.47, d - 0.12], [w * 1.6, 0.04, 0.055], amber, 0, 'light');
  p.box([0, 1.4, -d + 0.21], [w * 1.65, 2.5, 0.22], shell);
  p.box([0, 1.43, -d + 0.2], [w * 1.36, 1.14, 0.32], dark);
  for (let j = 0; j < 3; j++) p.box([0, 1.13 + j * 0.3, -d + 0.39], [w * 1.37, 0.045, 0.16], steel);
  if (dine) {
    p.casing([0, 0.93, 0], [1.22, 0.1, 2.05], 0.13, shell);
    for (const z of [-0.5, 0.5]) {
      p.drum([0, 0.53, z], 0.11, 0.78, steel);
      for (const x of [-1, 1]) {
        p.casing([1.05 * x, 0.37, z], [0.56, 0.44, 0.75], 0.11, dark);
        p.casing([1.05 * x, 0.59, z], [0.6, 0.08, 0.76], 0.1, trim);
        p.box([1.33 * x, 0.82, z], [0.1, 0.52, 0.66], trim);
        p.drum([0.36 * x, 1.015, z], 0.17, 0.07, steel, 'enamel', 14, 0.2);
        p.drum([0.36 * x, 1.056, z], 0.14, 0.018, amber);
      }
    }
    for (const z of [-0.62, 0.62]) {
      p.strut([0, 2.68, z], [0, 2.29, z], 0.018, dark);
      p.drum([0, 2.23, z], 0.24, 0.13, trim, 'enamel', 12, 0.1);
      p.drum([0, 2.15, z], 0.19, 0.04, amber, 'light');
    }
  } else {
    p.casing([0, 0.55, 0.32], [2.52, 0.8, 0.58], 0.08, trim);
    p.casing([0, 0.98, 0.32], [2.6, 0.08, 0.64], 0.07, shell);
    for (let i = -1; i <= 1; i++) {
      const x = i * 0.75;
      p.box([x, 0.61, -0.85], [0.69, 0.92, 0.6], steel);
      p.box([x, 1.08, -0.85], [0.71, 0.11, 0.62], dark);
      for (let j = -1; j <= 1; j++)
        for (let k = 0; k < 2; k++)
          p.drum(
            [x + 0.21 * j, 1.22, -0.98 + 0.25 * k],
            0.105,
            0.19,
            [amber, mint, '#fc7252'][i + 1]
          );
    }
  }
}

export const foodModels = {
  restaurant: (p: Parts) => shop(p, true),
  grocery: (p: Parts) => shop(p, false),
  freezer(p: Parts) {
    p.casing([0, 0.1, 0], [1.22, 0.2, 0.82], 0.08, dark);
    p.casing([0, 0.52, 0], [1.28, 0.76, 0.84], 0.08, shell);
    p.casing([0, 0.9, 0], [1.3, 0.08, 0.86], 0.08, dark);
    p.casing([0, 0.99, 0], [1.3, 0.13, 0.86], 0.08, '#3488b1');
    p.box([0, 0.89, 0.46], [0.44, 0.09, 0.09], steel);
    for (let j = 0; j < 3; j++)
      p.box([-0.27, 0.54, 0.432], [0.4, 0.05, 0.025], '#297ba3', 0, 'enamel', (j * Math.PI) / 3);
    p.box([0.31, 0.59, 0.43], [0.36, 0.18, 0.025], dark);
    p.box([0.31, 0.59, 0.45], [0.26, 0.065, 0.025], cool, 0, 'light');
    for (let j = 0; j < 4; j++) p.box([0.3, 0.26 + j * 0.05, 0.43], [0.36, 0.022, 0.03], dark);
  },
  digester(p: Parts) {
    p.casing([0, 0.15, 0], [3.42, 0.3, 2.63], 0.3, dark);
    p.profile(
      [
        [0.3, 1, dark],
        [0.58, 1.16, steel],
        [1.97, 1.16, '#287859', 'enamel'],
        [2.14, 1.15, dark],
        [2.55, 0.87, shell, 'enamel'],
        [2.8, 0.36, shell, 'enamel'],
        [2.88, 0.36, steel],
      ],
      24,
      -0.36,
      0
    );
    for (const y of [0.75, 1.75, 2]) p.drum([-0.36, y, 0], 1.19, 0.085, steel, 'steel', 24);
    p.drum([1.16, 1.22, -0.4], 0.45, 1.84, amber);
    for (const y of [0.55, 1.94, 2.16]) p.drum([1.16, y, -0.4], 0.48, 0.1, dark);
    p.strut([-0.36, 2.84, 0], [-0.36, 3.14, 0], 0.09, steel);
    p.strut([-0.36, 3.14, 0], [1.16, 3.14, -0.4], 0.09, steel);
    p.strut([1.16, 3.14, -0.4], [1.16, 2.17, -0.4], 0.09, steel);
    p.casing([1, 0.77, 0.72], [1, 0.92, 0.85], 0.12, shell);
    p.drum([1, 1.38, 0.72], 0.36, 0.34, dark, 'steel', 8, 0.56);
    p.box([-0.36, 1.27, 1.18], [0.68, 0.68, 0.12], dark);
    for (let i = 0; i < 4; i++)
      p.box(
        [-0.59 + i * 0.15, 1.14 + 0.04 * i, 1.25],
        [0.09, 0.15 + i * 0.08, 0.025],
        mint,
        0,
        'light'
      );
  },
};

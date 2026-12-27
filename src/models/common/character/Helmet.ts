import type { Kit, Ring, XYZ } from './ShellKit';
import type { Frame } from './Workshop';

export function helmet({ loft, pivot, pipe, plate }: Kit, d: Frame) {
  const b = 'Head',
    k = d.head / 100,
    jaw = d.jaw / 100,
    crown = d.crown / 100;
  const rugged = d.helmet === 'Cowl',
    swept = d.helmet === 'Cutaway',
    round = d.helmet === 'Crown';
  const slim = d.helmet === 'Kestrel',
    heavy = d.helmet === 'Bunker',
    survey = d.helmet === 'Survey';
  const aerial = d.aerialHeight / 100;
  const width = round ? 0.134 : slim ? 0.099 : heavy ? 0.126 : swept ? 0.106 : 0.116;
  // Anchor the chin above the collar even on the largest head.
  const cy = 1.433 + (d.neck - 100) * 0.001 + 0.117 * k;
  const n = cy - 0.078 * k;
  pivot('Neck', 'frame', 0, (1.35 + n) / 2, -0.021, 0.049, n - 1.35, 'y');
  for (let i = 0; i < 4; i++)
    pivot(
      'Neck',
      i === 3 ? 'titanium' : 'glass',
      0,
      1.38 + ((n - 1.38) * i) / 4,
      -0.021,
      0.054,
      0.014,
      'y'
    );
  for (const s of [-1, 1])
    pipe(
      'Neck',
      'titanium',
      [
        [s * 0.069, 1.352, 0.025],
        [s * 0.038, n, 0.009],
      ],
      0.008
    );
  const root: XYZ = [0, cy, -0.013];
  const shell: Ring[] = [
    [-0.117, 0.048 * jaw, 0.061, 0.012],
    [-0.104, 0.073 * jaw, 0.081, 0.009],
    [-0.066, 0.091 * (0.5 + jaw / 2), 0.103],
    [-0.012, width, 0.119],
    [0.037 * crown, width, 0.12, -0.004],
    [0.084 * crown, width * 0.88, 0.106, -0.009],
    [0.115 * crown, width * 0.62, 0.078, -0.012],
    [0.13 * crown, width * 0.29, 0.04, -0.013],
    [0.132 * crown, 0.012, 0.017, -0.014],
  ];
  if (slim || heavy || survey) {
    // Sweep a smooth crown back, or break the silhouette into a squared
    // brow and a flat roof with a separate instrument bridge.
    shell[5] = [0.084 * crown, width * (slim ? 0.9 : 0.97), 0.108, slim ? -0.026 : -0.008];
    shell[6] = [
      0.115 * crown,
      width * (slim ? 0.68 : 0.87),
      slim ? 0.089 : 0.096,
      slim ? -0.039 : -0.012,
    ];
    shell[7] = [
      0.13 * crown,
      width * (slim ? 0.39 : 0.78),
      slim ? 0.046 : 0.084,
      slim ? -0.041 : -0.014,
    ];
    shell[8] = [
      0.133 * crown,
      width * (slim ? 0.14 : 0.69),
      slim ? 0.02 : 0.076,
      slim ? -0.04 : -0.014,
    ];
  }
  const scale = ([y, w, h, z = 0]: Ring): Ring => [y * k, w * k, h * k, z * k];
  const edge = loft(
    b,
    'paint',
    root,
    shell.map(scale),
    'y',
    heavy ? 0.33 : survey ? 0.54 : slim ? 1 : rugged ? 0.5 : round ? 0.71 : 0.96,
    24
  );
  const p = (x: number, y: number, z: number): XYZ => [k * x, cy + k * y, k * z - 0.013];
  // Forward lip, brow insert and two segmented service panels.
  const rim: Ring[] = [
    [0.073, 0.052, 0.028, 0.079],
    [0.085, 0.059, 0.036, 0.071],
    [0.107, 0.057, 0.051, 0.038],
    [0.125, 0.037, 0.046, 0.011],
    [0.137, 0.018, 0.018, -0.016],
  ];
  if (heavy) {
    plate(b, 'trim', ...p(0, 0.093 * crown, 0.069), 0.249 * k, 0.036 * k, 0.106 * k);
    plate(b, 'frame', ...p(0, 0.086 * crown, 0.122), 0.207 * k, 0.009 * k, 0.008 * k);
    for (const side of [-1, 1]) {
      plate(
        b,
        'trim',
        ...p(0.086 * side, -0.052, 0.048),
        0.05 * k,
        0.084 * k,
        0.107 * k,
        -0.35 * side
      );
      for (const h of [-0.06, -0.045, -0.03])
        plate(
          b,
          'frame',
          ...p(0.09 * side, h, 0.102),
          0.023 * k,
          0.006 * k,
          0.009 * k,
          -0.35 * side
        );
    }
  }
  if (survey) {
    plate(b, 'frame', ...p(0, 0.113 * crown, 0.084), 0.199 * k, 0.054 * k, 0.076 * k);
    plate(b, 'trim', ...p(0, 0.138 * crown, 0.081), 0.203 * k, 0.015 * k, 0.084 * k);
    for (const side of [-1, 0, 1]) {
      pivot(b, 'titanium', ...p(0.059 * side, 0.113 * crown, 0.124), 0.021 * k, 0.019 * k, 'z');
      pivot(
        b,
        side ? 'glass' : 'light',
        ...p(0.059 * side, 0.113 * crown, 0.135),
        0.015 * k,
        0.006 * k,
        'z'
      );
    }
  }
  if (!rugged && !slim && !heavy && !survey)
    loft(
      b,
      'trim',
      root,
      rim.map(([y, w, h, z = 0]) => [y * k * crown, w * k, h * k, z * k]),
      'y',
      0.54
    );
  for (const sign of [-1, 1]) {
    pipe(
      b,
      'frame',
      [
        edge(2, 18 + sign * 2),
        edge(3, 18 + sign * 2),
        edge(4, 18 + sign * 2),
        edge(5, 18 + sign * 2),
        edge(6, 18 + sign * 3),
        edge(7, 18 + sign * 3),
      ],
      0.0018 * k,
      6
    );
    pipe(
      b,
      'frame',
      [
        edge(2, 18 + sign * 2),
        edge(2, 18 + sign * 3),
        edge(2, 18 + sign * 4),
        edge(2, 18 + sign * 5),
        edge(2, 18 + sign * 6),
      ],
      0.0018 * k,
      6
    );
    if (rugged)
      for (const j of [-1, 1])
        pivot(b, 'titanium', ...p(sign * (width + 0.02), j * 0.021, -0.016), 0.005 * k, 0.008 * k);
  }
  if (!slim && !heavy && !survey)
    // Recessed channel runs from the occiput over the crown to the brow.
    pipe(
      b,
      'frame',
      [
        p(0, -0.032, -0.116),
        p(0, 0.038 * crown, -0.123),
        p(0, 0.088 * crown, -0.112),
        p(0, 0.119 * crown, -0.08),
        p(0, 0.131 * crown, -0.033),
        p(0, 0.128 * crown, 0.029),
        p(0, 0.107 * crown, 0.075),
      ],
      0.005 * k
    );
  plate(b, 'frame', ...p(0, -0.044, -0.109), 0.098 * k, 0.035 * k, 0.022 * k);
  plate(b, 'light', ...p(0, -0.045, -0.121), 0.056 * k, 0.005 * k, 0.004 * k);
  for (const s of [-1, 1]) {
    const disc = (
      m: 'frame' | 'trim' | 'titanium' | 'light' | 'glass',
      offset: number,
      r: number,
      len: number
    ) => pivot(b, m, ...p(s * (width + offset), 0, -0.016), r * k, len * k);
    if (d.temples === 'Flush') {
      disc('trim', -0.004, 0.041, 0.014);
      disc('frame', 0.003, 0.027, 0.003);
      disc('light', 0.005, 0.02, 0.002);
    } else if (d.temples === 'Filters') {
      disc('frame', -0.002, 0.051, 0.023);
      disc('titanium', 0.013, 0.047, 0.013);
      disc('glass', 0.02, 0.037, 0.006);
      for (let i = -2; i <= 2; i++)
        plate(
          b,
          'trim',
          ...p((width + 0.024) * s, i * 0.012, -0.016),
          0.006 * k,
          0.005 * k,
          (0.066 - 0.009 * Math.abs(i)) * k
        );
    } else if (d.temples === 'Fins') {
      disc('frame', -0.003, 0.046, 0.02);
      for (const i of [-1, 0, 1]) {
        pipe(
          b,
          'trim',
          [
            p((width + 0.006) * s, 0.013 * i, -0.016),
            p((width + 0.01) * s, 0.018 * i + 0.012, -0.072),
            p((width + 0.006) * s, 0.026 * i + 0.029, -0.134),
          ],
          0.013 * k,
          6,
          0.002 * k
        );
      }
    } else {
      disc('frame', -0.004, 0.054, 0.021);
      disc('titanium', 0.007, 0.045, 0.01);
      disc('light', 0.013, 0.035, 0.004);
      disc(rugged ? 'glass' : 'trim', 0.016, 0.032, 0.006);
    }
    if (d.aerial === 'Fin')
      plate(
        b,
        'trim',
        ...p(s * (width + 0.001), 0.058 * aerial - 0.012, -0.048),
        0.013 * k,
        0.117 * k * aerial,
        0.036 * k,
        -s * 0.14
      );
    if (d.aerial === 'Dual' || (d.aerial === 'Single' && s === 1)) {
      pipe(
        b,
        'titanium',
        [p(s * (width - 0.008), 0.018, -0.041), p(s * (width + 0.009), 0.089 * aerial, -0.06)],
        0.006 * k
      );
      pipe(
        b,
        'frame',
        [
          p(s * (width + 0.009), 0.085 * aerial, -0.06),
          p(s * (width + 0.014), 0.154 * aerial, -0.075),
        ],
        0.003 * k,
        6,
        0.0014 * k
      );
    }
    if (rugged) {
      pivot(b, 'frame', ...p(s * 0.074, 0.069 * crown, 0.082), 0.022 * k, 0.068 * k, 'z');
      pivot(b, 'light', ...p(s * 0.074, 0.069 * crown, 0.117), 0.013 * k, 0.005 * k, 'z');
      pipe(
        b,
        'titanium',
        [
          p(s * 0.086, -0.039, 0.038),
          p(s * 0.087, -0.072, 0.086),
          p(s * 0.053 * jaw, -0.074, 0.123),
        ],
        0.012 * k
      );
    }
  }
  const goggles = d.visor === 'Goggles',
    eclipse = d.visor === 'Eclipse';
  const h = goggles
    ? 0.052
    : d.visor === 'Horizon'
      ? 0.062
      : eclipse
        ? 0.109
        : d.visor === 'Classic'
          ? 0.081
          : 0.098;
  const w = width * (goggles ? 0.98 : eclipse ? 0.97 : 0.875),
    y = (goggles ? 0.011 : -0.006) + (d.sight - 100) * 0.0009;
  const convex = (point: XYZ): XYZ => {
    const t = (point[1] - cy) / k;
    return [point[0] * (1 + Math.min(0, t) * (1.23 + 3 * (1 - jaw))), point[1], point[2]];
  };
  const visor = (material: 'frame' | 'glass' | 'titanium', r: number, depth: number) => {
    const ring = (z: number, t: number): Ring => [(z + depth) * k, w * r * t * k, h * r * t * k];
    loft(
      b,
      material,
      p(0, y, 0),
      [
        ring(0.027, 0.77),
        ring(0.063, 1),
        ring(0.106, 0.967),
        ring(0.125, 0.842),
        ring(0.14, 0.61),
        ring(0.145, 0.36),
      ],
      'z',
      goggles ? 0.38 : eclipse ? 0.91 : 0.74,
      24,
      0,
      'both',
      convex
    );
  };
  if (!goggles) visor('titanium', 1.112, -0.014);
  visor(goggles ? 'titanium' : 'frame', 1.066, -0.007);
  visor('glass', 1, 0);
  if (goggles) {
    plate(b, 'frame', ...p(0, -0.075, 0.098), 0.102 * jaw * k, 0.073 * k, 0.053 * k);
    for (let i = -2; i <= 2; i++)
      plate(
        b,
        'titanium',
        ...p(0, -0.075 + i * 0.01, 0.126),
        0.078 * jaw * k,
        0.005 * k,
        0.009 * k
      );
    plate(b, 'paint', ...p(0, 0.061, 0.104), 2.15 * w * k, 0.017 * k, 0.101 * k);
  } else plate(b, 'trim', ...p(0, -0.103, 0.088), 0.063 * k * jaw, 0.025 * k, 0.064 * k);
  // The display follows the glass rather than projecting flat decals.
  const at = (x: number, t: number, lift = 0): XYZ => {
    x *= d.eyeGap / 100;
    const r = (Math.abs(x) ** 2.7 + Math.abs(t) ** 2.7) ** (1 / 2.7);
    const z = 0.147 - Math.max(0, r - 0.33) * 0.021 - Math.max(0, r - 0.61) * 0.041;
    return convex(p(w * x, y + h * t, z + lift));
  };
  const stroke = (points: number[][], radius: number) =>
    pipe(
      b,
      'light',
      points.map(([x, t]) => at(x, t)),
      radius * k,
      8
    );
  if (d.optics === 'Strip')
    stroke(
      [
        [-0.77, 0],
        [-0.45, 0],
        [0, 0],
        [0.45, 0],
        [0.77, 0],
      ],
      0.008
    );
  if (d.optics === 'Beacon') pivot(b, 'light', ...at(0, 0), 0.028 * k, 0.012 * k, 'z');
  for (const s of [-1, 1]) {
    if (d.optics === 'Pixels') {
      for (const i of [-1, 0, 1])
        plate(
          b,
          'light',
          ...at(s * (0.4 + 0.115 * i), 0.045, 0.001),
          0.007 * k,
          0.037 * k,
          0.007 * k
        );
    }
    if (d.optics === 'Orbit') {
      const path = Array.from({ length: 17 }, (_, i) => {
        const a = (i * Math.PI) / 8;
        return at(s * 0.405 + 0.183 * Math.cos(a), 0.045 + ((0.183 * w) / h) * Math.sin(a));
      });
      pipe(b, 'light', path, 0.0037 * k, 6);
    }
    if (d.optics === 'Lenses') {
      const r = Math.min(w * 0.39, h * 0.68, w * 0.00445 * d.eyeGap);
      pivot(b, 'frame', ...at(s * 0.46, 0), r * k, 0.027 * k, 'z');
      pivot(b, 'titanium', ...at(s * 0.46, 0, 0.015), r * 0.84 * k, 0.008 * k, 'z');
      pivot(b, 'glass', ...at(s * 0.46, 0, 0.021), r * 0.72 * k, 0.009 * k, 'z');
      pivot(b, 'titanium', ...at(s * 0.46, 0, 0.026), r * 0.5 * k, 0.004 * k, 'z');
      pivot(b, 'glass', ...at(s * 0.46, 0, 0.029), r * 0.39 * k, 0.004 * k, 'z');
      pivot(b, 'light', ...at(s * 0.435, 0.102, 0.032), r * 0.146 * k, 0.004 * k, 'z');
    }
    if (d.optics === 'Twin') pivot(b, 'light', ...at(s * 0.43, 0), 0.016 * k, 0.012 * k, 'z');
    if (d.optics === 'Focus')
      stroke(
        [
          [s * 0.17, 0.05],
          [s * 0.39, 0.12],
          [s * 0.66, 0.25],
        ],
        0.007
      );
    if (d.optics === 'Joy') {
      stroke(
        [
          [s * 0.22, 0.02],
          [s * 0.28, 0.102],
          [s * 0.39, 0.14],
          [s * 0.5, 0.113],
          [s * 0.58, 0.027],
        ],
        0.008
      );
      stroke(
        [
          [s * 0.26, 0.414],
          [s * 0.4, 0.45],
          [s * 0.54, 0.399],
        ],
        0.0036
      );
    }
  }
  if (d.optics === 'Joy')
    stroke(
      [
        [-0.259, -0.29],
        [-0.16, -0.376],
        [0, -0.402],
        [0.16, -0.376],
        [0.259, -0.29],
      ],
      0.005
    );
}

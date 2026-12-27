import type { Kit, Ring, XYZ } from './ShellKit';
import type { Frame } from './Workshop';
import { sole } from './TerrABoot';

// Mirror the section order too, so the right limb winds outwards.
function section(rings: Ring[], s: number): Ring[] {
  return s > 0 ? rings : rings.reverse().map(([x, u, v, z]) => [-x, u, v, z]);
}
export function pauldron({ loft, pipe, pivot, plate }: Kit, d: Frame, s: number, b: string) {
  const heavy = d.shoulders === 'Mantle',
    guard = d.shoulders === 'Guard';
  const k = d.shoulderWidth / 100,
    a = d.arms / 100;
  const y = 1.337 + 0.05 * a,
    z = -0.026;
  const length = (heavy ? 0.082 : 0.079) * k,
    depth = (heavy ? 0.117 : 0.096) * a;
  const h = ((heavy ? 0.064 : guard ? 0.063 : 0.052) * a * d.plating) / 100;
  const profile: Ring[] = [
    [-length, 0.03 * a, 0.049 * a],
    [-length * 0.76, 0.055 * a, 0.84 * depth],
    [-length * 0.23, h * 0.79, depth],
    [length * 0.45, h, depth * 0.96],
    [length * 0.89, 0.77 * h, 0.81 * depth],
    [length, 0.54 * h, 0.7 * depth],
  ];
  const cover = (m: 'frame' | 'paint', lift: number) =>
    loft(
      b,
      m,
      [s * 0.183, y + lift, z],
      section(
        profile.map(([x, u, v]) => [x * (lift ? 0.985 : 1), u, v * (lift ? 0.945 : 1)]),
        s
      ),
      'x',
      heavy ? 0.38 : guard ? 0.46 : 0.84,
      16,
      0,
      'both',
      ([x, u, v]) => [
        x,
        u - 0.035 * ((x * s - 0.183) / length) ** 2 - 0.02 * ((v - z) / depth) ** 2,
        v,
      ]
    );
  cover('frame', -0.009);
  const rim = cover('paint', 0);
  const along = (index: number) => (s === 1 ? index : profile.length - 1 - index);
  for (const sign of [-1, 1]) {
    const p = (i: number, j: number) => rim(along(i), 8 + j * sign);
    pipe(b, 'frame', [p(1, 2), p(2, 2), p(3, 3), p(4, 3), p(5, 3)], 0.0028, 6);
    if (guard || heavy) pipe(b, 'titanium', [p(4, 2), p(4, 1), p(4, 0)], 0.0036, 6);
  }
  if (heavy || guard) {
    const x = 0.183 + 0.32 * length;
    for (const f of [-1, 1]) {
      pivot(b, 'frame', s * x, y + 0.009, z + f * depth * 0.946, 0.025, 0.021, 'z');
      pivot(b, 'titanium', s * x, y + 0.009, z + f * (depth * 0.946 + 0.012), 0.017, 0.009, 'z');
      pivot(b, 'frame', s * x, y + 0.009, z + f * (depth * 0.946 + 0.017), 0.011, 0.005, 'z');
    }
    plate(b, 'trim', s * 0.202, y + h * 0.81, z, 0.045 * k, 0.017, 0.104 * a, -s * 0.15);
    if (heavy) {
      // A raised grab handle and a riveted front flange.
      for (const f of [-1, 1]) {
        plate(
          b,
          'paint',
          s * 0.17,
          y + 0.019,
          z + f * depth * 0.941,
          0.088,
          0.071,
          0.019,
          s * 0.18
        );
        for (const j of [-1, 1])
          pivot(
            b,
            'titanium',
            s * (0.167 + j * 0.026),
            y + 0.033,
            z + f * (depth * 0.941 + 0.013),
            0.007,
            0.011,
            'z'
          );
      }
      pipe(
        b,
        'titanium',
        [
          [s * 0.165, y + 0.3 * h, z - 0.064 * a],
          [s * 0.145, y + h + 0.023, z - 0.062 * a],
          [s * 0.14, y + h + 0.031, z - 0.047 * a],
          [s * 0.14, y + h + 0.031, z + 0.047 * a],
          [s * 0.145, y + h + 0.023, z + 0.062 * a],
          [s * 0.165, y + 0.3 * h, z + 0.064 * a],
        ],
        0.009
      );
    }
  } else {
    pivot(b, 'trim', s * 0.207, y + h * 0.82, z, 0.033 * a, 0.013, 'y');
    pivot(b, 'titanium', s * 0.207, y + h * 0.82 + 0.007, z, 0.022 * a, 0.006, 'y');
  }
}
export function upperArm({ loft, pipe, plate }: Kit, d: Frame, s: number, b: string) {
  const a = d.arms / 100,
    y = 1.337,
    z = -0.024;
  const struts = d.sleeve === 'Struts',
    box = d.sleeve === 'Box';
  const r = (box ? 0.067 : struts ? 0.046 : 0.058) * a;
  const rings: Ring[] = [
    [0.231, r * 0.74, r * 0.8],
    [0.253, r, r],
    [0.303, r * 1.02, r * 0.98],
    [0.34, r * 0.84, r * 0.81],
    [0.348, r * 0.64, r * 0.69],
  ];
  loft(b, 'paint', [0, y, z], section(rings, s), 'x', box ? 0.36 : 0.72);
  if (struts || box) {
    for (const f of [-1, 1]) {
      const end = z + f * r * 0.87;
      pipe(
        b,
        'titanium',
        [
          [s * 0.253, y + 0.017, end],
          [s * 0.365, y + 0.013, z + f * 0.034 * a],
        ],
        0.009
      );
      pipe(
        b,
        'frame',
        [
          [s * 0.251, y + 0.017, end],
          [s * 0.294, y + 0.016, end],
        ],
        0.014
      );
    }
    plate(b, 'trim', s * 0.294, y + r, z, 0.063, 0.016, r * 1.38);
  } else
    pipe(
      b,
      'light',
      [
        [s * 0.266, y + r, z - 0.013],
        [s * 0.31, y + r, z - 0.013],
        [s * 0.329, y + 0.899 * r, z],
      ],
      0.003
    );
}

export function vambrace({ loft, plate, pipe }: Kit, d: Frame, s: number, b: string) {
  const a = d.arms / 100,
    y = 1.335,
    z = -0.02;
  const blade = d.gauntlet === 'Blade',
    fluted = d.gauntlet === 'Fluted';
  const r = a * (blade ? 0.051 : fluted ? 0.064 : 0.074),
    c = (a * 0.044 * d.cuff) / 100;
  const rings: Ring[] = [
    [0.413, r * 0.59, r * 0.6],
    [0.445, r * 0.93, r * 0.96],
    [0.477, r, r],
    [0.56, c * 1.15, c * 1.16],
    [0.594, c, c],
    [0.601, 0.87 * c, 0.86 * c],
  ];
  const casing = loft(
    b,
    'paint',
    [0, y, z],
    section(rings, s),
    'x',
    blade ? 0.84 : fluted ? 0.42 : 0.27
  );
  for (const j of [-1, 1]) {
    const line = [1, 2, 3, 4].map((i) => casing(s === 1 ? i : 5 - i, 8 + 3 * j));
    pipe(b, 'frame', line, blade ? 0.0017 : 0.003, 6);
  }
  if (blade) {
    pipe(
      b,
      'light',
      [
        [s * 0.442, y + 0.92 * r, z],
        [s * 0.477, y + r, z],
        [s * 0.559, y + 1.15 * c, z],
        [s * 0.589, y + 1.02 * c, z],
      ],
      0.003
    );
  } else if (fluted) {
    for (const j of [-1, 0, 1])
      pipe(
        b,
        j ? 'trim' : 'frame',
        [
          [s * 0.447, y + 0.9 * r, z + j * 0.019 * a],
          [s * 0.477, y + 0.96 * r, z + j * 0.019 * a],
          [s * 0.563, y + 1.09 * c, z + j * 0.013 * a],
        ],
        0.008
      );
  } else {
    plate(b, 'trim', s * 0.495, y + r * 0.89, z, 0.116, 0.031, r * 1.46, -s * 0.12);
    plate(b, 'frame', s * 0.488, y + r * 0.89 + 0.016, z, 0.069, 0.008, r, -s * 0.12);
    for (let j = 0; j < 3; j++)
      plate(
        b,
        'titanium',
        s * (0.465 + j * 0.022),
        y + r * 0.89 + 0.023 - j * 0.0025,
        z,
        0.009,
        0.006,
        r * 0.78,
        -s * 0.12
      );
  }
}

export function thigh({ loft, pipe, pivot, plate }: Kit, d: Frame, s: number, b: string) {
  const x = s * 0.101,
    l = d.legs / 100;
  const smooth = d.quad === 'Seamless';
  const sleek = smooth || d.quad === 'Streamline',
    box = d.quad === 'Block';
  const r = l * (box ? 0.088 : sleek ? 0.079 : 0.076),
    t = (l * 0.06 * d.thighTaper) / 100;

  if (smooth) {
    // Stepped elastomer seat and brushed bearing under a diagonal cut.
    // Move the seat with the femur to keep the drive closed in a deep fold.
    const socket: Ring[] = [
      [-0.076, 0.046, 0.046],
      [-0.055, 0.071, 0.071],
      [-0.03, 0.085, 0.085],
      [-0.016, 0.088, 0.088],
      [-0.011, 0.082, 0.082],
      [0.004, 0.082, 0.082],
      [0.015, 0.083, 0.083],
      [0.048, 0.071, 0.071],
      [0.069, 0.035, 0.035],
    ];
    loft(
      b,
      'frame',
      [x, 0.842, -0.006],
      section(socket, s).map(([u, v, w]) => [u * l, v * l, w * l]),
      'x',
      1,
      20
    );
    pivot(b, 'titanium', x - s * 0.005 * l, 0.842, -0.006, 0.085 * l, 0.009 * l);
    pivot(b, 'titanium', x + s * 0.064 * l, 0.837, -0.006, 0.04 * l, 0.012 * l);
    pivot(b, 'trim', x + s * 0.071 * l, 0.837, -0.006, 0.032 * l, 0.006 * l);
    const panel = loft(
      b,
      'paint',
      [x, 0, -0.003],
      [
        [0.523, 0.79 * t, 0.94 * t],
        [0.547, 0.97 * t, 1.09 * t],
        [0.59, 0.78 * r, 0.953 * r, 0.006],
        [0.651, 0.905 * r, 1.068 * r, 0.009],
        [0.711, 0.997 * r, 1.116 * r, 0.005],
        [0.766, r, 1.1 * r],
        [0.816, 0.973 * r, 1.124 * r],
        [0.842, 0.912 * r, 1.119 * r],
        [0.853, 0.819 * r, 1.069 * r],
      ],
      'y',
      0.88,
      24,
      0,
      'both',
      ([u, y, z]) => {
        const travel = Math.max(0, (y - 0.653) / 0.2);
        const lateral = (s * (u - x)) / r;
        return [
          u + s * 0.0035 * Math.sin((y - 0.523) * 11),
          y + (0.081 * lateral - 0.017) * travel ** 2,
          z + 0.008 * travel ** 2,
        ];
      }
    );
    const edge = s === 1 ? 0 : 12;
    const stripe = [
      panel(0, edge + s * 2),
      panel(2, edge + s * 2),
      panel(3, edge + s * 2),
      panel(5, edge + s * 2),
      panel(6, edge + s * 3),
      panel(8, edge + s * 3),
    ];
    pipe(b, 'trim', stripe, 0.0024, 6);
    pipe(b, 'light', stripe.slice(1, 5), 0.0029, 6);
    return;
  }
  pivot(b, 'frame', x, 0.829, -0.006, 0.069 * l, 0.148 * l);
  // Laminated hip bearing leaves a narrow rotating joint in the guard.
  pivot(b, 'titanium', x + s * 0.031 * l, 0.829, -0.006, 0.071 * l, 0.013 * l);
  pivot(b, 'frame', x + s * 0.051 * l, 0.829, -0.006, 0.073 * l, 0.017 * l);
  pivot(b, 'titanium', x + s * 0.072 * l, 0.829, -0.006, 0.06 * l, 0.023 * l);
  pivot(b, 'trim', x + s * 0.084 * l, 0.829, -0.006, 0.045 * l, 0.009 * l);
  const rings: Ring[] = [
    [0.529, 0.81 * t, 0.98 * t],
    [0.551, t, 1.18 * t],
    [0.627, r * 0.87, r * 1.06, 0.005],
    [0.727, r, 1.14 * r, 0.005],
    [0.793, r * 0.91, 0.99 * r],
    [0.844, r * 0.68, r * 0.78],
    [0.889, r * 0.44, r * 0.54],
  ];
  const skin = loft(
    b,
    'paint',
    [x, 0, -0.003],
    rings,
    'y',
    box ? 0.26 : sleek ? 0.82 : 0.38,
    20,
    0,
    'both',
    ([u, y, z]) => [u, y + ((0.047 * s * (u - x)) / r) * Math.max(0, (y - 0.733) / 0.156), z]
  );
  const outer = s === 1 ? 0 : 10;
  for (const f of [-1, 1]) {
    const outline = [
      skin(0, outer + s * f * 2),
      skin(1, outer + s * f * 2),
      skin(2, outer + s * f * 2),
      skin(3, outer + s * f * 2),
      skin(4, outer + s * f * 2),
      skin(5, outer + s * f * 2),
    ];
    pipe(b, 'frame', outline, sleek ? 0.0018 : 0.003, 6);
    if (sleek && f === 1)
      pipe(
        b,
        'light',
        outline.slice(2, 5).map(([x, y, z]) => [x + 0.002 * s, y, z + 0.0015]),
        0.0025,
        6
      );
  }
  if (sleek) {
    // Split the ceramic leg guard along the crown of the thigh.
    for (const side of [-1, 1]) {
      const path = [
        skin(1, 5 + side * 2),
        skin(2, 5 + side * 2),
        skin(3, 5 + side),
        skin(4, 5 + side),
        skin(5, 5 + side * 2),
      ];
      pipe(b, 'frame', path, 0.0017, 6);
      if (side === -s)
        pipe(
          b,
          'light',
          path.slice(1, 4).map(([x, y, z]) => [x, y, z + 0.002]),
          0.002,
          6
        );
    }
    const stripe: XYZ[] = [
      [x + s * t * 0.942, 0.567, 0.012],
      [x + s * r * 0.859, 0.627, 0.012],
      [x + s * r * 0.986, 0.708, 0.012],
      [x + s * r * 0.887, 0.745, 0.039],
      [x + s * r * 0.762, 0.774, 0.045],
    ];
    pipe(b, 'light', stripe, 0.0036);
  } else {
    plate(b, 'frame', x + s * 0.907 * r, 0.67, -0.009, 0.018, 0.144, 0.097, s * -0.103);
    plate(b, 'trim', x + s * (0.907 * r + 0.01), 0.67, -0.009, 0.014, 0.126, 0.081, s * -0.103);
    for (const f of [-1, 1]) {
      // Recess the access cover into a dark, chamfered surround. Both
      // fasteners share the lid's front plane regardless of leg diameter.
      const z = -0.003 + f * r * 1.156;
      const lid: Ring[] = [
        [-0.076, 0.034 * l, 0.012 * l],
        [-0.06, 0.052 * l, 0.016 * l],
        [0.058, 0.059 * l, 0.016 * l],
        [0.075, 0.044 * l, 0.012 * l],
      ];
      loft(b, 'frame', [x, 0.667, z - f * 0.01 * l], lid, 'y', 0.25, 12);
      loft(
        b,
        box ? 'trim' : 'paint',
        [x, 0.667, z],
        lid.map(([y, u, v]) => [y * 0.92, u * 0.91, v * 0.78]),
        'y',
        0.24,
        12
      );
      for (const y of [0.621, 0.713]) {
        pivot(b, 'titanium', x + s * 0.034 * l, y, z + f * 0.012 * l, 0.008 * l, 0.008 * l, 'z');
        pivot(b, 'frame', x + s * 0.034 * l, y, z + f * 0.016 * l, 0.004 * l, 0.003 * l, 'z');
      }
      for (let i = 0; i < 3; i++)
        plate(
          b,
          'frame',
          x - 0.009 * s * l,
          0.632 + i * 0.012,
          z + f * 0.012 * l,
          0.049 * l,
          0.005,
          0.004 * l,
          0.11 * s * f
        );
    }
  }
}
export function greave({ loft, plate, pivot, pipe }: Kit, d: Frame, s: number, b: string) {
  const x = s * 0.101,
    l = d.legs / 100,
    heavy = d.greave === 'Bulwark',
    sleek = d.greave === 'Taper';
  const c = ((heavy ? 0.088 : sleek ? 0.062 : 0.074) * l * d.calf) / 100;
  const r = ((heavy ? 0.067 : 0.051) * l * d.ankle) / 100;
  const power = heavy ? 0.25 : sleek ? 0.74 : 0.36;
  const rings: Ring[] = [
    [0.168, r * 0.84, r],
    [0.184, r, r * 1.1],
    [0.228, r * 0.91, r],
    [0.285, c * 0.9, c * 1.08, -0.012],
    [0.338, c, c * 1.19, -0.019],
    [0.38, c * 0.97, c * 1.12, -0.013],
    [0.427, c * 0.76, c * 0.86],
    [0.434, c * 0.61, c * 0.73],
  ];
  const leg = loft(b, 'paint', [x, 0, 0], rings, 'y', power);
  for (const j of [-1, 1]) {
    pipe(
      b,
      'frame',
      [
        leg(1, 4 + j * 2),
        leg(2, 4 + j * 2),
        leg(3, 4 + j * 3),
        leg(4, 4 + j * 3),
        leg(5, 4 + j * 3),
        leg(6, 4 + j * 2),
      ],
      sleek ? 0.0017 : 0.0027,
      6
    );
  }
  // A separate shin plate follows the taper from the ankle to the knee.
  const inset: Ring[] = [
    [0.199, 0.67 * r, 0.011, r * 0.922],
    [0.211, 0.74 * r, 0.018, r * 0.942],
    [0.283, 0.63 * c, 0.016, c * 0.96 - 0.009],
    [0.37, 0.68 * c, 0.018, c * 1.04 - 0.011],
    [0.394, 0.49 * c, 0.013, c * 0.93 - 0.009],
  ];
  loft(b, 'frame', [x, 0, 0], inset, 'y', power, 12);
  loft(
    b,
    'paint',
    [x, 0, 0.005],
    inset.map(([y, w, t, z]) => [y + 0.002, 0.91 * w, t, z]),
    'y',
    power,
    12
  );
  const joint = (l * d.knee) / 100;
  pipe(
    b,
    'frame',
    [
      [x, 0.415, 0.023 * l],
      [x, 0.486, 0.045 * joint],
    ],
    0.036 * l
  );
  for (const side of [-1, 1]) {
    pipe(
      b,
      'titanium',
      [
        [x + side * 0.031 * joint, 0.411, 0],
        [x + side * 0.031 * joint, 0.467, 0.012],
      ],
      0.01 * l
    );
  }
  const front = 0.05 * joint + 0.038 * l;
  if (sleek) {
    // A pointed patella with a recessed rim and swept sides over the fork.
    const shield: Ring[] = [
      [-0.061, 0.019 * l, 0.014 * l],
      [-0.047, 0.032 * l, 0.023 * l],
      [-0.013, 0.044 * l, 0.029 * l],
      [0.025, 0.049 * l, 0.032 * l],
      [0.04, 0.044 * l, 0.026 * l],
      [0.045, 0.033 * l, 0.021 * l],
    ];
    const wrap = (p: XYZ): XYZ => [p[0], p[1], p[2] - 0.012 * ((p[0] - x) / (0.049 * l)) ** 2];
    loft(
      b,
      'frame',
      [x, 0.479, 0.044 * joint],
      shield.map(([y, u, v]) => [y * 1.1, u * 1.1, v]),
      'y',
      0.47,
      12,
      0,
      'both',
      wrap
    );
    loft(b, 'paint', [x, 0.479, 0.044 * joint + 0.008 * l], shield, 'y', 0.47, 12, 0, 'both', wrap);
  } else {
    const knee = loft(
      b,
      'trim',
      [x, 0.478, 0.05 * joint],
      [
        [-0.072, 0.032 * l, 0.023 * l],
        [-0.043, 0.053 * l, 0.037 * l],
        [0.014, 0.058 * l, 0.039 * l],
        [0.033, 0.053 * l, 0.034 * l],
        [0.049, 0.033 * l, 0.021 * l],
      ],
      'y',
      power
    );
    // The knee plate, retaining lip and screw seats travel with the hub.
    pipe(b, 'frame', [knee(1, 2), knee(1, 3), knee(1, 4), knee(1, 5), knee(1, 6)], 0.0027, 6);

    plate(b, 'frame', x, 0.485, front - 0.002 * l, 0.061 * l, 0.037, 0.011 * l);
    plate(b, 'paint', x, 0.485, front + 0.004 * l, 0.051 * l, 0.027, 0.007 * l);
  }
  pivot(b, 'frame', x, 0.144, 0, 0.047 * l, 0.116 * l);
  pivot(b, 'titanium', x, 0.144, 0, 0.032 * l, 0.127 * l);
  if (!sleek) {
    for (const side of [-1, 1]) {
      pivot(b, 'titanium', x + side * 0.39 * c, 0.362, c * 1.04 + 0.008, 0.005, 0.012, 'z');
      pivot(b, 'frame', x + side * 0.39 * c, 0.362, c * 1.04 + 0.015, 0.0028, 0.005, 'z');
    }
    plate(b, 'frame', x, 0.351, -c * 1.13 - 0.012, c * 1.13, 0.11, 0.023);
    for (let j = 0; j < 4; j++)
      plate(
        b,
        j === 3 ? 'light' : 'titanium',
        x,
        0.319 + j * 0.021,
        -c * 1.13 - 0.026,
        0.86 * c,
        0.009,
        0.009
      );
    for (const y of [0.452, 0.495])
      pivot(b, 'titanium', x + s * 0.029 * l, y, front - 0.002 * l, 0.006 * l, 0.013 * l, 'z');
  } else {
    pipe(
      b,
      'light',
      [
        [x + s * 0.95 * r, 0.216, 0],
        [x + s * 0.98 * c, 0.327, -0.008],
        [x + s * 0.96 * c, 0.375, -0.011],
      ],
      0.0027
    );
  }
}
export function boot({ loft, plate }: Kit, d: Frame, s: number, b: string) {
  const x = s * 0.101,
    k = d.boots / 100,
    split = d.shoe === 'Split',
    cleat = d.shoe === 'Cleat';
  const h = (0.084 * d.toe) / 100,
    z = sole.center;
  if (d.shoe === 'Saber') {
    loft(
      b,
      'frame',
      [x, sole.bottom, z],
      [
        [0, 0.054 * k, 0.116 * k],
        [0.006, 0.059 * k, 0.126 * k],
        [0.032, 0.062 * k, 0.125 * k],
        [0.039, 0.059 * k, 0.116 * k],
      ],
      'y',
      0.64
    );
    loft(
      b,
      'paint',
      [x, 0.078, z],
      [
        [-0.109 * k, 0.043 * k, 0.033],
        [-0.074 * k, 0.064 * k, 0.073],
        [-0.026 * k, 0.061 * k, 0.076],
        [0.028 * k, 0.059 * k, 0.53 * h, Math.min(0.015, 0.071 - 0.53 * h)],
        [0.093 * k, 0.049 * k, 0.42 * h, Math.min(0.021, 0.071 - 0.42 * h)],
        [0.125 * k, 0.032 * k, 0.27 * h, 0.022],
      ],
      'z',
      0.63
    );
    plate(b, 'trim', x, 0.113, z, 0.105 * k, 0.059, 0.09 * k);
    return;
  }
  // The toe and heel stay within the same ground contact envelope used by IK.
  loft(
    b,
    'frame',
    [x, sole.bottom, z],
    [
      [0, 0.066 * k, 0.12 * k],
      [0.009, 0.0715 * k, 0.128 * k],
      [0.039, 0.0715 * k, 0.128 * k],
      [0.046, 0.065 * k, 0.115 * k],
    ],
    'y',
    split ? 0.64 : 0.34
  );
  // Geometric tread blocks break up the outsole without changing the
  // contact height. Leave daylight between the toe and heel lugs.
  for (const side of [-1, 1]) {
    for (const at of [-0.087, -0.042, 0.048, 0.093])
      plate(b, 'trim', x + side * 0.063 * k, 0.019, z + at * k, 0.018 * k, 0.029, 0.025 * k);
  }
  plate(b, 'trim', x, 0.082, z - 0.052 * k, 0.131 * k, 0.103, 0.141 * k);
  plate(b, 'frame', x, 0.112, z - 0.044 * k, 0.112 * k, 0.084, 0.118 * k);
  for (const i of split ? [-1, 1] : [0]) {
    const r = (split ? 0.031 : 0.067) * k;
    loft(
      b,
      'paint',
      [x + i * 0.034 * k, 0, z + 0.059 * k],
      [
        [0.041, r * 0.91, 0.062 * k],
        [0.05, r, 0.068 * k],
        [h + 0.002, r * 0.9, 0.063 * k],
        [h + 0.028, r * 0.73, 0.035 * k, -0.019 * k],
      ],
      'y',
      cleat ? 0.32 : 0.61
    );
  }
  const strap = 0.108 + (h - 0.084) * 0.53;
  plate(b, 'frame', x, strap - 0.008, z + 0.011 * k, 0.13 * k, 0.063, 0.087 * k);
  plate(b, 'frame', x, strap + 0.029, z + 0.011 * k, 0.066 * k, 0.009, 0.045 * k);
  plate(b, 'titanium', x, strap + 0.034, z + 0.011 * k, 0.045 * k, 0.006, 0.023 * k);
  plate(b, 'trim', x, 0.108 + (h - 0.084) * 0.53, z + 0.011 * k, 0.122 * k, 0.06, 0.079 * k);
  if (cleat)
    for (let j = -1; j <= 1; j++)
      plate(b, 'titanium', x + j * 0.034 * k, 0.033, z + 0.119 * k, 0.024 * k, 0.052, 0.02 * k);
  plate(b, 'light', x, 0.076, z - 0.124 * k, 0.056 * k, 0.008, 0.007);
}

// The dark housing, two machined races and recessed end plugs share a
// stepped profile. Keep the forks on the parent limb as the hub rotates.
export function jointDrive(
  { loft, pipe }: Kit,
  parent: string,
  child: string,
  center: XYZ,
  axis: 'x' | 'z',
  scale: number,
  side: number
) {
  const knee = axis === 'x';
  const radius = knee ? 0.054 * scale : Math.min(0.048 * scale, 0.064);
  const half = (knee ? 0.064 : 0.051) * scale;
  const journal = (at: number, r: number): Ring => [at * half, r * radius, r * radius];
  const profile = [journal(0.27, 0.89), journal(0.32, 1), journal(0.56, 1), journal(0.74, 0.79)];
  loft(
    child,
    'frame',
    center,
    [
      ...profile
        .slice()
        .reverse()
        .map(([u, r]): Ring => [-u, r, r]),
      ...profile,
    ],
    axis,
    1,
    12
  );
  loft(
    child,
    'titanium',
    center,
    [journal(-0.24, 0.91), journal(-0.19, 0.969), journal(0.19, 0.969), journal(0.24, 0.91)],
    axis,
    1,
    10
  );
  for (const f of [-1, 1]) {
    const cap = [
      journal(0.66, 0.81),
      journal(0.96, 0.83),
      journal(1.04, 0.7),
      journal(1.04, 0.5),
      journal(1, 0.43),
    ];
    loft(child, 'titanium', center, section(cap, f), axis, 1, 10);
    loft(
      child,
      'glass',
      center,
      section([journal(0.99, 0.44), journal(1.035, 0.35)], f),
      axis,
      1,
      8
    );
    const [x, y, z] = center;
    const offset = f * half * 0.72;
    const path: XYZ[] = knee
      ? [
          [x + offset, y, -0.037 * scale],
          [x + offset * 0.84, 0.523, -0.037 * scale],
          [x + offset * 0.58, 0.555, -0.012],
        ]
      : [
          [x, y + 0.021 * scale, z + offset],
          [side * 0.34, y + 0.018 * scale, z + offset * 0.76],
        ];
    pipe(parent, 'titanium', path, 0.225 * radius, 6, 0.29 * radius);
  }
}

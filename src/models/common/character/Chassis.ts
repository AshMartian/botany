import type { Kit, Ring, XYZ } from './ShellKit';
import type { Frame } from './Workshop';

const chest = 'Spine2';
const sides = [-1, 1];
export function breastplate({ loft, plate, pipe, pivot }: Kit, d: Frame) {
  const w = d.width / 100,
    f = d.depth / 100,
    t = d.taper / 100;
  const hard = d.torso === 'Cuirass',
    arc = d.torso === 'Arc',
    k = d.plating / 100;
  const rise = chestRise(d);
  const power = hard ? 0.29 : arc ? 0.86 : 0.61;
  const base: XYZ = [0, 0, -0.018];
  const lower = 0.124 * w * t;
  // A compound section rises towards the sternum, with an independently
  // offset front wall. The rear datum stays fixed for backpacks.
  const shell: Ring[] = [
    [1.115, 0.94 * lower, 0.076 * f],
    [1.128, lower, 0.096 * f],
    [1.197, 0.158 * w, 0.114 * f],
    [1.262, 0.177 * w, 0.122 * f],
    [1.334, 0.165 * w, 0.113 * f],
    [1.375, 0.121 * w, 0.086 * f],
    [1.388, 0.095 * w, 0.075 * f],
  ];
  const arch = ([x, y, z]: XYZ): XYZ => [
    x,
    y + Math.max(0, 1.24 - y) * 0.42 * Math.max(0, 1 - Math.abs(x) / (0.1 * w)),
    z,
  ];
  loft(chest, 'trim', base, shell, 'y', power, 20, 0, 'both', arch);
  // Chest panel and rubber gasket narrow below the rib cage.
  const panel = (layer: number): Ring[] => [
    [1.145 + layer, 0.85 * lower, 0.052 * f, 0.042 * f + layer],
    [1.168, 0.91 * lower, 0.063 * f, 0.049 * f + layer],
    [1.238, 0.17 * w, 0.076 * f, 0.049 * f + rise + layer],
    [1.283, 0.174 * w, 0.077 * f, 0.048 * f + rise * 0.84 + layer],
    [1.348, 0.147 * w, 0.064 * f, 0.049 * f + layer],
    [1.382 - layer, 0.111 * w, 0.05 * f, 0.033 * f + layer],
  ];
  const sculpt = ([x, y, z]: XYZ): XYZ => {
    const center = Math.max(0, 1 - Math.abs(x) / (0.1 * w));
    const lift = Math.max(0, 1.24 - y) * 0.55 * center;
    const collar = Math.max(0, y - 1.306) * 0.4 * center;
    const flare = arc
      ? 0.023 *
        Math.sin(Math.min(1, Math.abs(x) / (0.154 * w)) * Math.PI) *
        Math.max(0, 1 - Math.abs(y - 1.246) * 10)
      : 0;
    return [x, y + lift - collar, z + flare];
  };
  loft(chest, 'frame', base, panel(0), 'y', power, 24, 0, 'both', sculpt);
  const skin = loft(chest, 'paint', base, panel(0.009 * k), 'y', power, 24, 0, 'both', sculpt);
  const face = -0.018 + 0.125 * f + rise + 0.009 * k;
  for (const s of sides) {
    const x = s * w;
    // Draw the breaks in the armor on the same rings as the sculpt.
    const seam = [
      skin(5, 6 + s * 2),
      skin(4, 6 + s * 2),
      skin(3, 6 + s * 3),
      skin(2, 6 + s * 3),
      skin(1, 6 + s * 3),
    ];
    pipe(chest, 'frame', seam, hard ? 0.004 : 0.0023, 6);
    pipe(
      chest,
      'frame',
      [skin(2, 6 + s * 3), skin(2, 6 + s * 4), skin(2, 6 + s * 5), skin(2, 6 + s * 6)],
      0.0027,
      6
    );
    if (hard) {
      // A recessed shoulder latch above the chest seam.
      const latch = skin(4, 6 - 2 * s);
      plate(chest, 'frame', latch[0], latch[1], latch[2], 0.042 * w, 0.058, 0.018, -s * 0.32);
      for (const j of [-1, 1])
        plate(
          chest,
          'titanium',
          latch[0] + 0.005 * j * s,
          latch[1] + 0.015 * j,
          latch[2] + 0.01,
          0.038 * w,
          0.008,
          0.011,
          -s * 0.32
        );
      plate(chest, 'frame', x * 0.116, 1.349, 0.046 * f, 0.058 * w, 0.091, 0.072, -s * 0.35);
      plate(chest, 'paint', x * 0.121, 1.359, 0.048 * f, 0.052 * w, 0.082, 0.078, -s * 0.35);
      plate(
        chest,
        'titanium',
        x * 0.119,
        1.354,
        0.049 * f + 0.042,
        0.032 * w,
        0.026,
        0.012,
        -s * 0.35
      );
      for (const y of [1.227, 1.281]) {
        pivot(chest, 'titanium', x * 0.115, y, face - 0.008, 0.009, 0.022, 'z');
        pivot(chest, 'frame', x * 0.115, y, face + 0.004, 0.004, 0.005, 'z');
      }
      for (let j = 0; j < 3; j++)
        plate(
          chest,
          'frame',
          x * (0.072 + j * 0.014),
          1.251,
          face - 0.002,
          0.007,
          0.028,
          0.012,
          s * 0.43
        );
      pipe(
        chest,
        'titanium',
        [
          [0.071 * x, 1.161, 0.069 * f],
          [0.126 * x, 1.189, 0.083 * f],
          [0.146 * x, 1.21, 0.082 * f],
        ],
        0.006
      );
    } else {
      pipe(
        chest,
        'light',
        seam.slice(1, 4).map(([x, y, z]) => [x + 0.001 * s, y, z + 0.0025]),
        0.0021,
        6
      );
    }
  }
  if (d.core === 'Standard') {
    if (hard) {
      for (const s of sides)
        for (const j of [-1, 1])
          pivot(chest, 'frame', s * w * 0.057, 1.275 + j * 0.024, face + 0.01, 0.005, 0.007, 'z');
    }
    if (hard) {
      plate(chest, 'frame', 0, 1.201, face - 0.017, 0.083 * w, 0.036, 0.023);
      plate(chest, 'titanium', 0, 1.201, face - 0.004, 0.068 * w, 0.019, 0.008);
    }
    const width = hard ? 0.142 * w : 0.067 * w;
    plate(chest, 'frame', 0, 1.275, face - 0.006, width, hard ? 0.078 : 0.024, 0.021);
    plate(
      chest,
      hard ? 'trim' : 'titanium',
      0,
      1.275,
      face + 0.005,
      width * 0.91,
      hard ? 0.067 : 0.018,
      0.007
    );
    plate(chest, 'light', 0, 1.276, face + 0.01, width * 0.61, 0.006, 0.005);
  }
}
export const chestRise = (d: Frame) => (0.043 * d.breast) / 100 - 0.017;

export function backpack({ loft, plate, pivot, pipe }: Kit, d: Frame) {
  const w = d.width / 100,
    f = d.depth / 100,
    k = d.backDepth / 100;
  const cooler = d.dorsal === 'Cooler',
    intake = d.dorsal === 'Intake',
    narrow = d.dorsal === 'Vertebrae';
  const z = -0.016 - 0.116 * f,
    end = z - (cooler ? 0.127 : intake ? 0.086 : narrow ? 0.043 : 0.059) * k;
  const r = (cooler ? 0.128 : intake ? 0.091 : narrow ? 0.034 : 0.066) * w;
  const box = cooler || intake;
  loft(
    chest,
    'frame',
    [0, 1.264, 0],
    [
      [end + 0.004, 0.91 * r, 0.109],
      [end + 0.025, r, 0.125],
      [z + 0.026, r, 0.117],
      [z + 0.049, r * 0.85, 0.087],
    ],
    'z',
    box ? 0.36 : 0.67
  );
  if (box) {
    plate(chest, 'paint', 0, 1.274, end + 0.03, r * 1.92, 0.221, 0.074);
    plate(chest, 'trim', 0, 1.28, end - 0.004, r * 1.09, 0.213, 0.024);
    for (const sign of sides) {
      const y = 1.269 + 0.062 * sign;
      plate(chest, 'frame', 0, y, end - 0.019, 0.083, 0.074, 0.021);
      for (let j = -2; j <= 2; j++)
        plate(chest, 'titanium', 0, y + j * 0.011, end - 0.032, 0.064, 0.005, 0.008);
      const x = sign * r * 0.76;
      pivot(chest, 'titanium', x, 1.26, end + 0.036, 0.035, 0.252, 'y');
      pivot(chest, 'paint', x, 1.277, end + 0.036, 0.039, 0.128, 'y');
      for (const y of [1.199, 1.338]) pivot(chest, 'frame', x, y, end + 0.036, 0.042, 0.018, 'y');
      pipe(
        chest,
        'frame',
        [
          [x, 1.296, end + 0.036],
          [x * 1.35, 1.251, end + 0.025],
          [x * 1.36, 1.164, end + 0.04],
          [x * 0.85, 1.122, z + 0.023],
        ],
        0.014
      );
      pivot(chest, 'light', x, 1.319, end - 0.005, 0.008, 0.011, 'z');
      // Cable glands and a return hose on the accessible rear face.
      for (const y of [1.224, 1.288]) {
        pivot(chest, 'frame', x, y, end - 0.011, 0.016, 0.021, 'z');
        pivot(chest, 'titanium', x, y, end - 0.022, 0.012, 0.009, 'z');
      }
      pipe(
        chest,
        'frame',
        [
          [x, 1.224, end - 0.021],
          [x * 1.08, 1.224, end - 0.043],
          [x * 1.12, 1.237, end - 0.051],
          [x * 1.12, 1.273, end - 0.051],
          [x * 1.08, 1.288, end - 0.043],
          [x, 1.288, end - 0.021],
        ],
        0.007
      );
    }
    if (cooler) {
      pivot(chest, 'titanium', 0, 1.143, end + 0.034, 0.033, r * 1.82);
      for (const s of sides) pivot(chest, 'frame', s * r * 0.58, 1.143, end + 0.034, 0.037, 0.02);
    }
  } else {
    for (let i = 0; i < 4; i++) {
      const y = 1.172 + i * 0.06;
      const width = (1.42 + i * 0.13) * r;
      plate(chest, 'paint', 0, y, end + 0.014, width, 0.056, 0.047);
      plate(chest, 'light', 0, y + 0.014, end - 0.011, width * 0.5, 0.005, 0.005);
    }
    for (const s of sides) {
      const x = s * w;
      loft(
        chest,
        'paint',
        [0, 1.278, z + 0.014],
        [
          [-0.08, 0.064 * w, 0.084],
          [-0.048, 0.081 * w, 0.111],
          [0.01, 0.077 * w, 0.112],
          [0.045, 0.06 * w, 0.083],
        ],
        'z',
        0.62,
        16,
        0,
        'both',
        ([u, y, h]) => [u + 0.101 * x + (y - 1.28) * s * 0.14, y, h + 0.041]
      );
      pipe(
        chest,
        'light',
        [
          [x * 0.049, 1.202, z - 0.017],
          [x * 0.071, 1.234, z - 0.027],
          [x * 0.066, 1.322, z - 0.026],
        ],
        0.003
      );
      if (!narrow) {
        plate(chest, 'frame', 0.096 * x, 1.31, z - 0.024, 0.029, 0.066, 0.017, 0.19 * s);
        for (let j = -2; j <= 2; j++)
          plate(
            chest,
            'titanium',
            0.096 * x - j * 0.002 * s,
            1.31 + j * 0.01,
            z - 0.034,
            0.026,
            0.004,
            0.006,
            s * 0.19
          );
      }
    }
  }
}

export function abdomen({ loft, pipe, pivot }: Kit, d: Frame) {
  const w = d.waistWidth / 100,
    lamella = d.spine === 'Lamella',
    soft = d.spine === 'Corset';
  pivot('Spine1', 'frame', 0, 1.132, -0.013, 0.062 * w, 0.109, 'y');
  if (d.spine === 'Shell') {
    // Slide the upper shell under the lower lip as the spine flexes.
    for (const upper of [false, true]) {
      const bone = upper ? 'Spine1' : 'Spine';
      const rows: Ring[] = upper
        ? [
            [1.038, 0.074 * w, 0.075],
            [1.064, 0.078 * w, 0.08],
            [1.104, 0.092 * w, 0.089],
            [1.145, 0.112 * w, 0.098],
            [1.17, 0.105 * w, 0.088],
          ]
        : [
            [0.957, 0.114 * w, 0.084],
            [0.982, 0.117 * w, 0.098],
            [1.011, 0.099 * w, 0.091],
            [1.042, 0.088 * w, 0.086],
            [1.064, 0.084 * w, 0.084],
            [1.068, 0.082 * w, 0.082],
          ];
      const skin = loft(bone, 'paint', [0, 0, -0.01], rows, 'y', 1, 24);
      for (const sign of sides) {
        const line = rows.map((_, i) => skin(i, 18 + sign * 2));
        pipe(bone, 'frame', line, 0.0016, 6);
        if (upper) pipe(bone, 'light', line.slice(1, 4), 0.0022, 6);
      }
    }
    return;
  }
  for (let i = 0; i < (soft ? 2 : 4); i++) {
    const b = i < (soft ? 1 : 2) ? 'Spine' : 'Spine1';
    const y = 0.982 + i * (soft ? 0.082 : 0.041),
      h = soft ? 0.093 : 0.051;
    const r = (0.084 + (soft ? 0.015 * Math.abs(i - 0.4) : 0.009 * i)) * w;
    loft(
      b,
      !soft && !lamella ? 'trim' : 'frame',
      [0, y, -0.008],
      [
        [0, r * 0.87, 0.077],
        [0.009, r, 0.082],
        [h - 0.005, r + 0.005, 0.086],
        [h, r, 0.078],
      ],
      'y',
      soft ? 0.86 : 0.6
    );
    if (!soft && !lamella) {
      pivot(b, 'frame', 0, y + 0.006, -0.008, r + 0.002, 0.014, 'y');
      continue;
    }
    for (const s of sides) {
      const depth = (0.028 * d.plating) / 100;
      const belt: Ring[] = [
        [0.005, r * 0.64, depth * 0.83],
        [0.012, r * 0.77, depth],
        [h - 0.003, r * 0.82, depth],
        [h + 0.001, r * 0.76, depth * 0.74],
      ];
      loft(
        b,
        i % 2 && lamella ? 'trim' : 'paint',
        [0, y, -0.008 + s * 0.073],
        belt,
        'y',
        soft ? 0.71 : 0.34,
        16,
        0,
        'both',
        ([x, y, z]) => [x, y + 0.019 * Math.min(1, (Math.abs(x) / r) * 1.45), z]
      );
    }
  }
  for (const s of sides)
    for (const face of sides) {
      const end: XYZ = [s * 0.113 * w, 1.158, face * 0.061 - 0.009],
        start: XYZ = [s * 0.066 * w, 0.968, face * 0.051 - 0.009];
      const middle: XYZ = [s * 0.086 * w, 1.047, face * 0.055 - 0.009];
      pipe('Spine', 'frame', [start, middle], 0.014);
      pipe('Spine1', soft ? 'light' : 'titanium', [middle, end], soft ? 0.005 : 0.011);
      if (!soft)
        pipe('Spine1', 'frame', [[s * 0.106 * w, 1.122, face * 0.059 - 0.009], end], 0.016);
    }
}

export function pelvis({ loft, plate, pivot, pipe }: Kit, d: Frame) {
  const w = d.hips / 100,
    skirt = d.basin === 'Skirt',
    cradle = d.basin === 'Cradle';
  const b = 'Hips';
  if (d.basin === 'Smooth') {
    // Sweep a saddle from the low central keel up over the hip drives.
    // Cross-sections are asymmetric in depth. The leading edge is narrow,
    // the rear cups flare to either side of a recessed spinal channel.
    const waist = Math.min(0.133 * w, (0.105 * d.waistWidth) / 100);
    const rows: Ring[] = [
      [0.79, 0.029 * w, 0.036],
      [0.794, 0.064 * w, 0.07],
      [0.802, 0.103 * w, 0.091],
      [0.817, 0.135 * w, 0.105],
      [0.837, 0.146 * w, 0.115],
      [0.862, 0.153 * w, 0.122],
      [0.89, 0.155 * w, 0.124],
      [0.917, 0.149 * w, 0.12],
      [0.944, 0.143 * w, 0.113],
      [0.967, 0.126 * w, 0.105],
      [0.986, 0.111 * w, 0.099],
      [1.002, waist, 0.092],
      [1.009, waist * 0.95, 0.085],
    ];
    const arch = [
      0.015, 0.046, 0.088, 0.11, 0.098, 0.081, 0.061, 0.042, 0.028, 0.017, 0.009, 0.004, 0,
    ];
    const panel = loft(b, 'paint', [0, 0, -0.01], rows, 'y', 1, 48, 0, 'both', ([x, y, z], i) => {
      const u = Math.abs(x) / rows[i][1],
        v = (z + 0.01) / rows[i][2];
      const rear = Math.max(0, -v);
      const flare = Math.exp(-(((y - 0.876) / 0.082) ** 2));
      const valley = Math.exp(-((x / (0.027 * w)) ** 2));
      const lip = Math.max(0, 1 - (y - 0.79) / 0.18);
      const crest = u ** 1.65 * (1 - 0.81 * rear);
      return [
        x * (1 - 0.56 * Math.max(0, v) * lip + 0.12 * rear * lip),
        y +
          arch[i] * crest +
          rear * lip * (0.028 * valley - 0.011) -
          0.033 * Math.max(0, v) ** 4 * (1 - lip),
        z -
          rear * flare * (0.042 * (1 - valley) + 0.036 * u ** 2) +
          0.014 * rear * valley * lip -
          0.009 * Math.max(0, v) * lip,
      ];
    });
    const rim = (i: number) => Array.from({ length: 49 }, (_, j) => panel(i, j % 48));
    pipe(b, 'trim', rim(10), 0.0024, 6);
    pipe(b, 'frame', rim(3), 0.0032, 6);
    pipe(
      b,
      'frame',
      Array.from({ length: 9 }, (_, i) => panel(i, 36)),
      0.00135,
      6
    );
    for (const sign of sides) {
      const line = [
        panel(6, 12),
        panel(6, 12 + sign * 2),
        panel(7, 12 + sign * 3),
        panel(8, 12 + sign * 4),
        panel(9, 12 + sign * 5),
        panel(10, 12 + sign * 6),
      ];
      pipe(b, 'frame', line, 0.0019, 6);
      pipe(b, 'light', line.slice(1, 4), 0.0022, 6);
      pipe(
        b,
        'frame',
        [panel(8, 36), panel(9, 36 + sign * 2), panel(10, 36 + sign * 3)],
        0.0017,
        6
      );
      pipe(
        b,
        'trim',
        [
          panel(3, 36 + sign * 6),
          panel(5, 36 + sign * 6),
          panel(7, 36 + sign * 7),
          panel(9, 36 + sign * 8),
          panel(10, 36 + sign * 9),
        ],
        0.0016,
        6
      );
    }
    return;
  }
  loft(
    b,
    'frame',
    [0, 0, -0.009],
    [
      [0.805, 0.048, 0.068],
      [0.876, 0.123 * w, 0.094],
      [0.941, 0.145 * w, 0.101],
      [0.987, 0.109 * w, 0.085],
    ],
    'y',
    0.81
  );
  const yoke: Ring[] = [
    [0.821, 0.038 * w, 0.071],
    [0.846, 0.061 * w, 0.099],
    [0.926, 0.13 * w, 0.117],
    [0.965, 0.154 * w, 0.112],
    [0.99, 0.111 * w, 0.093],
  ];
  const belt = loft(
    b,
    'paint',
    [0, 0, -0.01],
    yoke,
    'y',
    cradle ? 0.41 : 0.86,
    20,
    0,
    'both',
    ([x, y, z]) => [x, y + Math.abs(x) * 0.249, z]
  );
  for (const s of sides) {
    for (const j of [5, 15]) {
      const rim = [
        belt(0, j + s),
        belt(1, j + s),
        belt(2, j + s),
        belt(3, j + 2 * s),
        belt(4, j + 2 * s),
      ];
      pipe(b, 'frame', rim, 0.0025, 6);
      if (!cradle) pipe(b, 'light', rim.slice(2, 4), 0.0029, 6);
    }
    // Sweep the hip shell around the axle instead of ending over its centre.
    loft(
      b,
      'paint',
      [s * 0.093 * w, 0.928, -0.01],
      [
        [-0.074, 0.024 * w, 0.079],
        [-0.044, 0.049 * w, 0.099],
        [0.009, 0.063 * w, 0.112],
        [0.049, 0.058 * w, 0.103],
        [0.067, 0.036 * w, 0.082],
      ],
      'y',
      cradle ? 0.52 : 0.92,
      16,
      0,
      'both',
      ([x, y, z]) => [x, y + 0.58 * (s * x - 0.093 * w), z]
    );
    if (skirt)
      loft(
        b,
        'trim',
        [s * 0.136 * w, 0.944, -0.01],
        [
          [-0.063, 0.039, 0.105],
          [-0.05, 0.057, 0.117],
          [0.036, 0.038, 0.108],
          [0.055, 0.027, 0.093],
        ],
        'y',
        0.43,
        12,
        0.25 * s
      );
    if (cradle) {
      plate(b, 'trim', s * 0.096 * w, 0.969, 0.064, 0.128 * w, 0.056, 0.072, s * 0.43);
      pivot(b, 'titanium', s * 0.105 * w, 0.972, 0.102, 0.013, 0.012, 'z');
    }
  }
  if (cradle) plate(b, 'trim', 0, 0.915, 0.098, 0.094 * w, 0.081, 0.027);
  plate(b, 'frame', 0, 0.971, 0.093, 0.085 * w, 0.031, 0.022);
  plate(b, 'light', 0, 0.971, 0.106, 0.059 * w, 0.006, 0.006);
}

import type { EquipmentId } from '@/models/inventory/Equipment';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { sole } from './TerrABoot';
import type { Frame } from './Workshop';
export { fittedFrame, type Frame } from './Workshop';

type XYZ = [number, number, number];
type Coating = 'paint' | 'trim' | 'frame' | 'light' | 'glass' | 'titanium';

// Lateral socket travel in bind-space metres. Keep a small overlap at
// each bearing. A thick limb still needs clearance on a narrow chassis.
export function socketOffsets(d: Frame) {
  const shoulder = Math.max(
    (0.192 * d.width) / 100 + (0.092 * d.arms) / 100 - 0.18,
    (0.153 * d.hips) / 100 + (0.074 * d.arms) / 100 - 0.19,
    (0.156 * d.head) / 100 + (0.083 * d.arms) / 100 - 0.18
  );
  const hip =
    Math.max(
      (0.101 * d.hips) / 100,
      (0.091 * d.legs) / 100 + 0.01,
      (0.072 * d.boots) / 100 + 0.02
    ) - 0.101;
  return { LeftShoulder: shoulder, RightShoulder: -shoulder, LeftUpLeg: hip, RightUpLeg: -hip };
}

export function coatings(d: Frame) {
  return {
    paint: [d.paint, 0.18, d.finish === 'Carbon' ? 0.52 : 0.29],
    trim: [d.trim, 0.08, 0.34],
    frame: [d.frame, 0.31, 0.47],
    light: [d.light, 0.04, 0.23],
    glass: ['#0c1929', 0.38, 0.14],
    titanium: ['#8094a9', 0.58, 0.32],
  } as const;
}

export interface Surface {
  positions: number[];
  indices: number[];
  normals: number[];
  uvs?: number[];
  rim?: number[];
  joints: number[];
  weights: number[];
}

// Loft a sequence of rounded sections along a local axis in the T-pose.
// A rigid skin per plate preserves seams while the existing skeleton solves IK.
export interface Fittings {
  hand?: EquipmentId;
  back?: EquipmentId;
  armor?: EquipmentId;
  gliding?: boolean;
}
export function fabricate(d: Frame, bones: Map<string, number>, gear: Fittings = {}) {
  const batches = new Map<Coating, Surface>();
  // Split only the UV seam and caps, after computing shared smooth normals.
  const splits: { index: number; vertex: number; u: number; v: number }[] = [];
  const tile = 0.24; // metres per relief tile
  type Ring = [number, number, number, number?]; // axial offset, radii, forward offset
  function loft(
    bone: string,
    material: Coating,
    origin: XYZ,
    rings: Ring[],
    axis: 'x' | 'y' | 'z' = 'y',
    power = 0.7,
    segments = 16,
    tilt = 0,
    capsAt: 'both' | 'start' | 'end' = 'both'
  ) {
    const id = bones.get(bone);
    if (id == null) throw Error('Missing Terr-A joint ' + bone);
    let batch = batches.get(material);
    if (!batch) {
      batch = { positions: [], indices: [], normals: [], joints: [], weights: [] };
      if (material === 'paint') batch.uvs = [];
      if (d.wear && (material === 'paint' || material === 'trim')) batch.rim = [];
      batches.set(material, batch);
    }
    const { positions, indices, joints, weights, uvs } = batch;
    const repeats = Math.max(
      1,
      Math.round((Math.PI * Math.max(...rings.map((r) => r[1] + r[2]))) / tile)
    );
    const caps: number[] = [];
    const start = positions.length / 3;
    const curve = (v: number) => Math.sign(v) * Math.abs(v) ** power;
    for (const [index, [along, w, h, offset = 0]] of rings.entries()) {
      const rim = index === 0 || index === rings.length - 1;
      for (let i = 0; i < segments; i++) {
        const a = (i * Math.PI * 2) / segments;
        const u = curve(Math.cos(a)) * w,
          v = curve(Math.sin(a)) * h + offset;
        const x = axis === 'x' ? along : u;
        const y = axis === 'x' ? -u : axis === 'z' ? -v : along;
        const z = axis === 'z' ? along : v;
        positions.push(
          origin[0] + x * Math.cos(tilt) - y * Math.sin(tilt),
          origin[1] + x * Math.sin(tilt) + y * Math.cos(tilt),
          origin[2] + z
        );
        if (uvs) {
          uvs.push((i * repeats) / segments, along / tile);
          caps.push(u / tile, v / tile);
        }
        batch.rim?.push(rim ? 1 : 0);
        joints.push(id, 0, 0, 0);
        weights.push(1, 0, 0, 0);
      }
    }
    for (let i = 0; i < segments; i++) {
      const next = (i + 1) % segments;
      for (let r = 1; r < rings.length; r++) {
        const prev = start + (r - 1) * segments;
        const a = prev + i,
          b = prev + next;
        if (uvs && next === 0) {
          for (const [offset, vertex] of [
            [2, b],
            [3, b],
            [5, b + segments],
          ]) {
            splits.push({
              index: indices.length + offset,
              vertex,
              u: repeats,
              v: uvs[vertex * 2 + 1],
            });
          }
        }
        indices.push(a, a + segments, b, b, a + segments, b + segments);
      }
      const end = start + (rings.length - 1) * segments;
      if (i > 0 && i < segments - 1) {
        const ends = [];
        if (capsAt !== 'end') ends.push(start, start + i, start + next);
        if (capsAt !== 'start') ends.push(end, end + next, end + i);
        for (const vertex of ends) {
          const uv = (vertex - start) * 2;
          if (uvs) splits.push({ index: indices.length, vertex, u: caps[uv], v: caps[uv + 1] });
          indices.push(vertex);
        }
      }
    }
  }
  function plate(
    b: string,
    m: Coating,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    depth: number,
    tilt = 0,
    power = 0.45
  ) {
    const r = Math.min(w, h, depth) * 0.24;
    loft(
      b,
      m,
      [x, y, z],
      [
        [-h / 2, w / 2 - r, depth / 2 - r],
        [-h / 2 + r, w / 2, depth / 2],
        [h / 2 - r, w / 2, depth / 2],
        [h / 2, w / 2 - r, depth / 2 - r],
      ],
      'y',
      power,
      12,
      tilt
    );
  }
  function pivot(
    b: string,
    m: Coating,
    x: number,
    y: number,
    z: number,
    r: number,
    length: number,
    axis: 'x' | 'y' | 'z' = 'x',
    top = r
  ) {
    const t = Math.min(length * 0.19, r * 0.19, top * 0.19);
    loft(
      b,
      m,
      [x, y, z],
      [
        [-length / 2, r - t, r - t],
        [-length / 2 + t, r, r],
        [length / 2 - t, top, top],
        [length / 2, top - t, top - t],
      ],
      axis,
      1,
      16
    );
  }
  const head = 'Head',
    chest = 'Spine2',
    w = d.width / 100,
    f = d.depth / 100,
    k = d.head / 100;
  const sockets = socketOffsets(d);
  const base: XYZ = [0, 1.576, -0.02];
  function lens(m: Coating, z: number, rings: Ring[], axis: 'y' | 'z' = 'y') {
    loft(
      head,
      m,
      [0, base[1], base[2] + z * k],
      rings.map(([y, x, r, shift = 0]) => [y * k, x * k, r * k, shift * k]),
      axis,
      0.76,
      28
    );
  }
  // Swept ceramic cranial shield, obsidian faceplate and recessed optical strip.
  lens('frame', 0, [
    [-0.131, 0.07, 0.071],
    [-0.084, 0.12, 0.117],
    [-0.061, 0.12, 0.117],
    [-0.047, 0.108, 0.102],
  ]);
  lens('trim', 0, [
    [-0.062, 0.122, 0.12],
    [-0.05, 0.131, 0.134],
    [0.065, 0.133, 0.142],
    [0.114, 0.11, 0.12],
    [0.138, 0.063, 0.067],
    [0.143, 0.026, 0.03],
  ]);
  // All three windows meet the same optical plane. The brow and chin
  // change with the glass, independently of the installed lens array.
  if (d.visor === 'Horizon') {
    lens('paint', 0.078, [
      [-0.061, 0.092, 0.068],
      [-0.041, 0.133, 0.083],
      [0.044, 0.135, 0.085],
      [0.063, 0.104, 0.074],
    ]);
    lens('glass', 0.087, [
      [-0.04, 0.115, 0.074],
      [-0.032, 0.132, 0.087],
      [0.031, 0.132, 0.087],
      [0.041, 0.121, 0.075],
    ]);
  } else if (d.visor === 'Eclipse') {
    lens('glass', 0.076, [
      [-0.107, 0.048, 0.066],
      [-0.089, 0.075, 0.084],
      [0.015, 0.129, 0.099],
      [0.073, 0.127, 0.09],
    ]);
    lens('paint', 0.08, [
      [0.055, 0.13, 0.101],
      [0.068, 0.138, 0.113],
      [0.087, 0.116, 0.08],
      [0.102, 0.086, 0.043],
    ]);
  } else {
    lens('glass', 0.076, [
      [-0.092, 0.063, 0.064, 0.023],
      [-0.059, 0.109, 0.085, 0.01],
      [0.032, 0.133, 0.099],
      [0.069, 0.12, 0.087],
      [0.074, 0.081, 0.065],
    ]);
  }
  for (const s of [-1, 1]) {
    pivot(head, 'frame', s * 0.129 * k, 1.576 - 0.005 * k, -0.02 - 0.008 * k, 0.062 * k, 0.027 * k);
    pivot(head, 'paint', s * 0.145 * k, 1.576 - 0.005 * k, -0.02 - 0.008 * k, 0.049 * k, 0.012 * k);
    pivot(head, 'light', s * 0.152 * k, 1.576 - 0.005 * k, -0.02 - 0.008 * k, 0.025 * k, 0.006 * k);
    pivot(head, 'glass', s * 0.156 * k, 1.576 - 0.005 * k, -0.02 - 0.008 * k, 0.019 * k, 0.007 * k);
    if (d.optics === 'Twin')
      plate(
        head,
        'light',
        s * 0.046 * k,
        1.576,
        -0.02 + 0.177 * k,
        0.029 * k,
        0.043 * k,
        0.018 * k,
        0,
        0.86
      );
  }
  if (d.optics === 'Beacon')
    pivot(head, 'light', 0, 1.576, -0.02 + 0.177 * k, 0.032 * k, 0.013 * k, 'z');
  if (d.optics === 'Strip')
    for (let i = -4; i <= 4; i++)
      plate(
        head,
        'light',
        i * 0.018 * k,
        1.576 + 0.004 * k,
        -0.02 + (0.177 - i * i * 0.00089) * k,
        0.017 * k,
        0.015 * k,
        0.011 * k
      );
  plate(head, 'frame', 0, 1.576 - 0.014 * k, -0.02 - 0.125 * k, 0.144 * k, 0.053 * k, 0.03 * k);
  plate(head, 'light', 0, 1.576 - 0.014 * k, -0.02 - 0.142 * k, 0.087 * k, 0.008 * k, 0.005 * k);
  pivot('Neck', 'titanium', 0, 1.424, -0.024, 0.066, 0.123, 'y');
  pivot(chest, 'frame', 0, 1.391, -0.02, 0.108, 0.042, 'y');
  pivot(chest, 'light', 0, 1.407, -0.02, 0.095, 0.014, 'y');
  loft(
    chest,
    'paint',
    [0, 1.245, -0.016],
    [
      [-0.129, 0.108 * w, 0.087 * f],
      [-0.082, 0.155 * w, 0.113 * f],
      [0.03, 0.18 * w, 0.129 * f],
      [0.104, 0.161 * w, 0.108 * f],
      [0.135, 0.119 * w, 0.082 * f],
    ]
  );
  loft(
    chest,
    'trim',
    [0, 1.245, -0.016],
    [
      [-0.044, 0.177 * w, 0.134 * f],
      [0.04, 0.192 * w, 0.137 * f],
      [0.095, 0.174 * w, 0.121 * f],
      [0.129, 0.128 * w, 0.098 * f],
    ]
  );
  // Recessed dorsal power cell with concentric light and raised unit mark.
  for (const s of [-1, 1]) {
    const rear = s === -1,
      z = -0.016 + s * 0.13 * f;
    pivot(chest, 'frame', 0, 1.262, z, 0.094, rear ? 0.102 : 0.04, 'z');
    pivot(chest, 'titanium', 0, 1.262, z + s * (rear ? 0.05 : 0.02), 0.081, 0.018, 'z');
    if (!rear && d.core !== 'Standard') {
      // Replace the unit mark with a cartridge bolted to the same bezel.
      const face = z + 0.045;
      pivot(chest, 'glass', 0, 1.262, z + 0.036, 0.071, 0.018, 'z');
      if (d.core === 'Seismic') {
        for (let i = -2; i <= 2; i++) {
          const height = [0.095, 0.042, 0.061][Math.abs(i)];
          plate(chest, 'paint', i * 0.022, 1.262, face + 0.008, 0.018, height, 0.021);
          plate(chest, 'light', i * 0.022, 1.262, face + 0.02, 0.008, height - 0.012, 0.006);
        }
      } else if (d.core === 'Nursery') {
        for (const i of [-1, 0, 1]) {
          const h = i === 0 ? 0.093 : 0.068;
          pivot(chest, 'light', i * 0.036, 1.262, face + 0.006, 0.012, h, 'y');
          for (const end of [-1, 1])
            pivot(chest, 'trim', i * 0.036, 1.262 + (end * h) / 2, face + 0.006, 0.016, 0.015, 'y');
        }
      } else if (d.core === 'Orbital') {
        pivot(chest, 'light', 0, 1.262, face + 0.002, 0.051, 0.009, 'z');
        pivot(chest, 'frame', 0, 1.262, face + 0.01, 0.044, 0.012, 'z');
        pivot(chest, 'light', 0, 1.262, face + 0.018, 0.018, 0.013, 'z');
        for (let i = 0; i < 3; i++) {
          const angle = (i * 2 * Math.PI) / 3;
          pivot(
            chest,
            'trim',
            Math.sin(angle) * 0.049,
            1.262 + Math.cos(angle) * 0.049,
            face + 0.012,
            0.012,
            0.019,
            'z'
          );
        }
      }
      continue;
    }
    pivot(chest, 'light', 0, 1.262, z + s * (rear ? 0.061 : 0.032), 0.07, 0.01, 'z');
    pivot(chest, 'glass', 0, 1.262, z + s * (rear ? 0.067 : 0.038), 0.057, 0.012, 'z');
    for (const i of [-1, 1])
      plate(
        chest,
        'trim',
        i * 0.015,
        1.264,
        z + s * (rear ? 0.075 : 0.046),
        0.009,
        0.052,
        0.006,
        i * 0.44
      );
    plate(chest, 'trim', 0, 1.258, z + s * (rear ? 0.076 : 0.047), 0.032, 0.007, 0.006);
  }
  // Leave a narrow floating bearing inside the torso for spine flexion.
  pivot('Spine1', 'frame', 0, 1.126, -0.013, 0.06, 0.077, 'y');
  for (let i = 0; i < 4; i++)
    pivot(
      i < 2 ? 'Spine' : 'Spine1',
      i % 2 ? 'titanium' : 'frame',
      0,
      1.005 + i * 0.032,
      -0.01,
      0.096 + i * 0.002,
      0.036,
      'y'
    );
  loft(
    'Hips',
    'frame',
    [0, 0.907, -0.01],
    [
      [-0.083, 0.05, 0.063],
      [-0.022, (0.146 * d.hips) / 100, 0.106],
      [0.038, (0.153 * d.hips) / 100, 0.109],
      [0.053, (0.137 * d.hips) / 100, 0.097],
    ],
    'y',
    0.7,
    16,
    0,
    'start'
  );
  loft(
    'Hips',
    'paint',
    [0, 0.907, -0.01],
    [
      [0.053, (0.137 * d.hips) / 100, 0.097],
      [0.061, (0.143 * d.hips) / 100, 0.105],
      [0.08, (0.139 * d.hips) / 100, 0.105],
      [0.087, 0.105, 0.096],
    ],
    'y',
    0.7,
    16,
    0,
    'end'
  );
  for (const s of [-1, 1]) {
    const side = s === 1 ? 'Left' : 'Right';
    const arm = side + 'Arm',
      fore = side + 'ForeArm',
      hand = side + 'Hand',
      upper = side + 'UpLeg',
      leg = side + 'Leg',
      foot = side + 'Foot';
    const a = d.arms / 100,
      l = d.legs / 100,
      b = d.boots / 100;
    const x = s * 0.101;
    // Extend a rigid spindle from the torso out to the moving arm.
    const inner = 0.13 * w,
      outer = 0.155 + sockets.LeftShoulder;
    pivot(chest, 'frame', (s * (inner + outer)) / 2, 1.317, -0.012, 0.055 * a, outer - inner);
    pivot(chest, 'titanium', s * (outer - 0.043), 1.317, -0.012, 0.061 * a, 0.024);
    pivot(
      'Hips',
      'frame',
      (s * (0.101 + sockets.LeftUpLeg)) / 2,
      0.867,
      -0.006,
      0.054 * l,
      0.101 + sockets.LeftUpLeg
    );
    // Shoulder bearings and tapered sleeves share the same elbow centre.
    pivot(arm, 'frame', s * 0.185, 1.337, -0.026, 0.075 * a, 0.114);
    // Along the arm, +Y in the bind pose becomes the outside of the shoulder.
    // Keep the inner bearing diameter fixed as the outer silhouette changes.
    const bastion = d.shoulders === 'Bastion';
    const sweep = d.shoulders === 'Sweep';
    if (sweep || bastion) {
      const profile: Ring[] = bastion
        ? [
            [0.163, 0.079, 0.076],
            [0.184, 0.103, 0.103],
            [0.239, 0.103, 0.103],
            [0.262, 0.082, 0.079],
          ]
        : [
            [0.161, 0.081, 0.081, 0],
            [0.198, 0.095, 0.118, -0.03],
            [0.223, 0.093, 0.109, -0.024],
            [0.263, 0.08, 0.078],
          ];
      if (s < 0) profile.reverse();
      loft(
        arm,
        'paint',
        [0, 1.337, -0.026],
        profile.map(([along, u, v, z = 0]) => [along * s, u * a, v * a, z * a]),
        'x',
        bastion ? 0.36 : 0.88
      );
      if (bastion) {
        plate(arm, 'frame', s * 0.212, 1.337 + 0.105 * a, -0.026, 0.052, 0.016 * a, 0.153 * a);
        for (const i of [-1, 0, 1])
          plate(
            arm,
            'light',
            s * 0.212,
            1.337 + 0.114 * a,
            -0.026 + i * 0.04 * a,
            0.031,
            0.006 * a,
            0.018 * a
          );
      } else {
        plate(arm, 'trim', s * 0.211, 1.337 + 0.094 * a, -0.058, 0.022, 0.014 * a, 0.118 * a);
      }
    } else {
      pivot(arm, 'paint', s * 0.222, 1.337, -0.026, 0.092 * a, 0.093);
    }
    pivot(arm, 'trim', s * 0.268, 1.337, -0.026, 0.081 * a, 0.028);
    pivot(arm, 'frame', s * 0.314, 1.337, -0.024, 0.048 * a, 0.118);
    pivot(arm, 'titanium', s * 0.304, 1.337, -0.024, 0.058 * a, 0.019);
    pivot(fore, 'frame', s * 0.38, 1.333, -0.024, Math.min(0.063 * a, 0.067), 0.114 * a, 'z');
    pivot(fore, 'trim', s * 0.38, 1.333, -0.024, 0.043 * a, 0.126 * a, 'z');
    pivot(fore, 'glass', s * 0.38, 1.333, -0.024, 0.028 * a, 0.135 * a, 'z');
    pivot(fore, 'frame', s * 0.422, 1.335, -0.02, 0.041 * a, 0.071);
    const sleeve: Ring[] = [
      [-0.075, 0.062 * a, 0.064 * a],
      [-0.065, 0.068 * a, 0.071 * a],
      [0.06, 0.057 * a, 0.062 * a],
      [0.073, 0.05 * a, 0.055 * a],
    ];
    if (s < 0) {
      sleeve.reverse();
      for (const ring of sleeve) ring[0] *= -1;
    }
    loft(fore, 'trim', [s * 0.519, 1.335, -0.02], sleeve, 'x');
    // Follow the sleeve's rounded square cross section around the entire cuff.
    loft(
      fore,
      'paint',
      [s * 0.466, 1.335, -0.02],
      [
        [-0.019, 0.071 * a, 0.074 * a],
        [-0.014, 0.077 * a, 0.08 * a],
        [0.014, 0.077 * a, 0.08 * a],
        [0.019, 0.071 * a, 0.074 * a],
      ],
      'x'
    );
    pivot(fore, 'glass', s * 0.612, 1.335, -0.02, 0.047 * a, 0.052);
    pivot(fore, 'light', s * 0.607, 1.335, -0.02, 0.051 * a, 0.009);
    const tool = s === 1 ? d.left : d.right;
    const twoHanded = gear.hand === 'pickaxe' || gear.hand === 'shovel';
    if (twoHanded || (s < 0 && gear.hand)) {
      // Stow workshop attachments on the occupied wrists. The forward fist
      // mirrors the rear grip, with its own articulated wrist and no second shaft.
      pivot(hand, 'frame', s * 0.655, 1.335, -0.014, 0.049, 0.065);
      // A padded palm and four articulated fingers close around the 44 mm shaft.
      plate(hand, 'trim', s * 0.684, 1.354, -0.009, 0.077, 0.046, 0.109);
      for (let i = 0; i < 4; i++) {
        const z = -0.048 + i * 0.026;
        plate(hand, 'titanium', s * 0.742, 1.347, z, 0.032, 0.067, 0.022);
        plate(hand, 'frame', s * 0.728, 1.305, z, 0.058, 0.027, 0.022);
        plate(hand, 'trim', s * 0.701, 1.305, z, 0.019, 0.022, 0.021);
      }
      plate(hand, 'frame', s * 0.676, 1.316, 0.026, 0.032, 0.055, 0.036);
      plate(hand, 'titanium', s * 0.692, 1.302, 0.043, 0.035, 0.024, 0.023);
      if (s < 0) {
        if (gear.hand === 'nutrient_can') {
          plate(hand, 'paint', -0.748, 1.335, 0.122, 0.18, 0.145, 0.188);
          plate(hand, 'glass', -0.748, 1.411, 0.121, 0.105, 0.02, 0.137);
          plate(hand, 'light', -0.748, 1.424, 0.118, 0.062, 0.01, 0.1);
          pivot(hand, 'titanium', -0.753, 1.335, 0.259, 0.029, 0.112, 'z', 0.014);
          pivot(hand, 'trim', -0.753, 1.335, 0.329, 0.015, 0.046, 'z', 0.06);
          pivot(hand, 'light', -0.753, 1.335, 0.353, 0.049, 0.009, 'z');
        } else {
          pivot(hand, 'frame', -0.712, 1.335, 0.116, 0.022, 0.56, 'z');
          pivot(hand, 'paint', -0.712, 1.335, 0.238, 0.026, 0.28, 'z');
          for (const z of [-0.15, 0.084, 0.39])
            pivot(hand, 'light', -0.712, 1.335, z, 0.026, 0.014, 'z');
          // Two nested sleeves use the unused finger tracks of the closed fist.
          const slide = 'RightHandIndex1';
          pivot('RightHandRing1', 'trim', -0.712, 1.335, 0.349, 0.019, 0.55, 'z');
          pivot(slide, 'light', -0.712, 1.335, 0.77, 0.025, 0.015, 'z');
          pivot(slide, 'titanium', -0.712, 1.335, 0.56, 0.016, 0.516, 'z');
          pivot(slide, 'frame', -0.712, 1.335, 0.798, 0.029, 0.059, 'z');
          if (gear.hand === 'pickaxe') {
            pivot(slide, 'titanium', -0.712, 1.335, 0.881, 0.022, 0.144, 'z');
            loft(
              slide,
              'titanium',
              [-0.712, 1.335, 0.96],
              [
                [-0.23, 0.004, 0.004, -0.071],
                [-0.13, 0.022, 0.026, -0.019],
                [0, 0.036, 0.04],
                [0.13, 0.028, 0.032, -0.013],
                [0.173, 0.05, 0.009, -0.034],
              ],
              'x',
              0.55
            );
            plate(slide, 'paint', -0.712, 1.335, 0.96, 0.09, 0.084, 0.098);
          } else {
            loft(
              slide,
              'titanium',
              [-0.712, 1.335, 0.772],
              [
                [0, 0.024, 0.02],
                [0.062, 0.044, 0.104],
                [0.181, 0.029, 0.103],
                [0.235, 0.007, 0.047],
              ],
              'z',
              0.45
            );
            plate(slide, 'paint', -0.68, 1.335, 0.86, 0.04, 0.052, 0.155);
            plate(hand, 'trim', -0.712, 1.335, -0.16, 0.039, 0.159, 0.036);
          }
        }
      }
    } else if (tool === 'Bare') {
      plate(hand, 'frame', s * 0.68, 1.335, -0.014, 0.104, 0.059, 0.101);
      plate(hand, 'trim', s * 0.678, 1.361, -0.014, 0.08, 0.025, 0.084);
      for (let j = 0; j < 4; j++) {
        const finger = side + 'Hand' + ['Index', 'Middle', 'Ring', 'Pinky'][j],
          z = 0.019 - j * 0.022;
        plate(finger + 1, 'titanium', s * 0.741, 1.341, z, 0.041, 0.023, 0.019);
        plate(finger + 2, 'frame', s * 0.776, 1.341, z, 0.032, 0.021, 0.019);
        plate(finger + 3, 'trim', s * 0.799, 1.341, z, 0.023, 0.018, 0.017);
      }
      plate(side + 'HandThumb1', 'frame', s * 0.68, 1.321, 0.034, 0.053, 0.029, 0.033);
      plate(side + 'HandThumb2', 'trim', s * 0.709, 1.314, 0.051, 0.042, 0.026, 0.026);
    } else {
      pivot(hand, 'frame', s * 0.678, 1.337, -0.014, 0.064, 0.098);
      if (tool === 'Clamp')
        for (const j of [-1, 1]) {
          plate(hand, 'paint', s * 0.76, 1.337 + j * 0.061, -0.014, 0.154, 0.033, 0.074);
          plate(hand, 'trim', s * 0.825, 1.337 + j * 0.045, -0.014, 0.035, 0.063, 0.075);
        }
      if (tool === 'Scanner')
        for (let i = 0; i < 3; i++)
          pivot(
            hand,
            i === 1 ? 'light' : 'paint',
            s * (0.73 + i * 0.025),
            1.337,
            -0.014,
            0.072,
            0.023
          );
      if (tool === 'Auger')
        for (let i = 0; i < 7; i++)
          pivot(
            hand,
            i % 2 ? 'paint' : 'titanium',
            s * (0.731 + i * 0.023),
            1.337,
            -0.014,
            0.072 - 0.009 * i,
            0.024
          );
    }
    for (let i = 0; i < 4; i++) {
      const y = 1.19 + i * 0.023;
      plate(chest, 'frame', s * 0.11 * w, y, -0.016 - 0.107 * f, 0.04, 0.01, 0.023, -s * 0.27);
    }
    if (gear.armor) {
      plate(chest, 'titanium', s * 0.129 * w, 1.25, 0.083 * f, 0.073 * w, 0.173, 0.058, -s * 0.19);
      plate(
        chest,
        'paint',
        s * 0.133 * w,
        1.255,
        0.083 * f + 0.031,
        0.054 * w,
        0.116,
        0.024,
        -s * 0.19
      );
      plate(
        chest,
        'light',
        s * 0.133 * w,
        1.255,
        0.083 * f + 0.045,
        0.036 * w,
        0.014,
        0.009,
        -s * 0.19
      );
    }
    if (gear.back === 'glide_wings') {
      const baseZ = -0.12 - 0.14 * f;
      pivot(chest, 'frame', s * 0.123, 1.316, baseZ + 0.045, 0.048, 0.14, 'z');
      // Telescoping airfoils unfold behind the shoulders, clear of both arms.
      const span = gear.gliding ? 1.03 : 0.114;
      for (let j = 0; j < 3; j++) {
        const length = span * (1 - j * 0.16);
        const y = 1.36 - j * 0.085;
        const z = baseZ - 0.021 * j;
        plate(
          chest,
          j === 1 ? 'paint' : 'trim',
          s * (0.119 + length / 2),
          y,
          z,
          length,
          0.092,
          0.036,
          s * 0.103
        );
        plate(
          chest,
          'light',
          s * (0.119 + length * 0.97),
          y + length * 0.048,
          z,
          0.026,
          0.069,
          0.042,
          s * 0.103
        );
      }
    } else if (gear.back === 'jetpack' || gear.back === 'jetpack_mk2') {
      const advanced = gear.back === 'jetpack_mk2';
      const x = s * 0.143 * w,
        z = -0.066 - 0.14 * f;
      pivot(chest, 'frame', x, 1.236, z, 0.062, 0.338, 'y');
      pivot(chest, advanced ? 'titanium' : 'paint', x, 1.274, z, 0.068, 0.234, 'y', 0.063);
      pivot(chest, 'light', x, 1.137, z, 0.066, 0.018, 'y');
      pivot(chest, 'trim', x, 1.077, z, 0.075, 0.082, 'y', 0.05);
      pivot(chest, 'light', x, 1.033, z, 0.056, 0.012, 'y');
      if (advanced)
        for (const y of [1.236, 1.307]) pivot(chest, 'paint', x, y, z, 0.073, 0.029, 'y');
    } else if (d.pack === 'Jets') {
      pivot(chest, 'trim', s * 0.146 * w, 1.242, -0.016 - 0.14 * f, 0.052, 0.266, 'y', 0.06);
      pivot(chest, 'frame', s * 0.146 * w, 1.097, -0.016 - 0.14 * f, 0.045, 0.038, 'y');
      pivot(chest, 'light', s * 0.146 * w, 1.074, -0.016 - 0.14 * f, 0.036, 0.014, 'y');
    } else if (d.pack === 'Relay') {
      pivot(chest, 'frame', s * 0.132 * w, 1.377, -0.016 - 0.13 * f, 0.012, 0.368, 'y');
      pivot(chest, 'light', s * 0.132 * w, 1.561, -0.016 - 0.13 * f, 0.014, 0.025, 'y');
    }
    // The collar and ceramic share one perimeter with no internal end caps.
    // Recess the dark bearing inside the collar, clear of its visible bevel.
    pivot(upper, 'frame', x, 0.829, -0.006, 0.065 * l, 0.148, 'y');
    loft(
      upper,
      'trim',
      [x, 0.665, -0.003],
      [
        [-0.126, 0.055 * l, 0.061 * l],
        [-0.081, 0.065 * l, 0.069 * l],
        [0.046, 0.077 * l, 0.089 * l],
        [0.059, 0.075 * l, 0.086 * l],
      ],
      'y',
      0.7,
      16,
      0,
      'start'
    );
    loft(
      upper,
      'paint',
      [x, 0.665, -0.003],
      [
        [0.059, 0.075 * l, 0.086 * l],
        [0.065, 0.081 * l, 0.091 * l],
        [0.092, 0.081 * l, 0.091 * l],
        [0.107, 0.072 * l, 0.077 * l],
      ],
      'y',
      0.7,
      16,
      0,
      'end'
    );
    pivot(upper, 'frame', x, 0.56, -0.003, 0.056 * l, 0.117, 'y');
    pivot(leg, 'frame', x, 0.48, -0.003, 0.069 * l, 0.152 * l);
    pivot(leg, 'titanium', x, 0.48, -0.003, 0.051 * l, 0.163 * l);
    pivot(leg, 'glass', x, 0.48, -0.003, 0.033 * l, 0.17 * l);
    plate(leg, 'trim', x, 0.482, 0.055 * l, 0.105 * l, 0.116, 0.058 * l);
    loft(
      leg,
      'paint',
      [x, 0.31, -0.002],
      [
        [-0.112, 0.052 * l, 0.056 * l],
        [-0.078, 0.053 * l, 0.066 * l],
        [0.057, 0.074 * l, 0.085 * l, -0.012],
        [0.096, 0.062 * l, 0.066 * l],
        [0.12, 0.045 * l, 0.052 * l],
      ]
    );
    plate(leg, 'frame', x, 0.328, -0.071 * l, 0.064 * l, 0.143, 0.043 * l);
    plate(leg, 'light', x, 0.328, -0.094 * l, 0.009 * l, 0.073, 0.006 * l);
    pivot(leg, 'frame', x, 0.161, -0.002, 0.048 * l, 0.094, 'y');
    pivot(leg, 'titanium', x, 0.185, 0.002, 0.058 * l, 0.014, 'y');
    plate(
      foot,
      'frame',
      x,
      sole.bottom + sole.thickness / 2,
      sole.center,
      2 * sole.halfWidth * b,
      sole.thickness,
      2 * sole.halfLength * b
    );
    plate(foot, 'trim', x, 0.075, 0.068, 0.138 * b, 0.074, 0.232 * b);
    plate(foot, 'glass', x, 0.113, 0.007, 0.121 * b, 0.081, 0.134 * b);
    plate(foot, 'paint', x, 0.118, 0.068 + 0.065 * b, 0.114 * b, 0.03, 0.068 * b);
    plate(foot, 'light', x, 0.063, 0.059 - 0.119 * b, 0.061 * b, 0.009, 0.012 * b);
    if (d.finish === 'Lichen' || d.finish === 'Carbon' || d.finish === 'Hazard') {
      for (let i = 0; i < 5; i++) {
        const hazard = d.finish === 'Hazard',
          carbon = d.finish === 'Carbon';
        if (!sweep && !bastion)
          plate(
            arm,
            carbon ? 'titanium' : hazard ? 'frame' : 'trim',
            s * (0.189 + i * 0.016),
            1.337 + 0.089 * a,
            -0.024,
            0.01,
            0.011,
            0.066,
            s * (hazard ? 0.5 : 0.1)
          );
        plate(
          leg,
          carbon ? 'frame' : hazard ? 'glass' : 'trim',
          x + s * 0.054 * l,
          0.291 + i * 0.019,
          -0.047 * l,
          0.026 * l,
          hazard ? 0.011 : 0.006,
          0.034 * l,
          s * (hazard ? 0.55 : carbon ? -0.2 : Math.sin(i))
        );
      }
    }
  }
  for (const batch of batches.values())
    VertexData.ComputeNormals(batch.positions, batch.indices, batch.normals, {
      useRightHandedSystem: true,
    });
  const paint = batches.get('paint');
  if (paint?.uvs) {
    const copies = new Map<string, number>();
    for (const { index, vertex, u, v } of splits) {
      const key = vertex + '_' + u + '_' + v;
      let copy = copies.get(key);
      if (copy === undefined) {
        copy = paint.positions.length / 3;
        copies.set(key, copy);
        for (const values of [paint.positions, paint.normals])
          values.push(...values.slice(vertex * 3, vertex * 3 + 3));
        for (const values of [paint.joints, paint.weights])
          values.push(...values.slice(vertex * 4, vertex * 4 + 4));
        paint.rim?.push(paint.rim[vertex]);
        paint.uvs.push(u, v);
      }
      paint.indices[index] = copy;
    }
  }
  return batches;
}

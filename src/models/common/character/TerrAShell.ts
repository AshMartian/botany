import type { EquipmentId } from '@/models/inventory/Equipment';
import { sole } from './TerrABoot';
import type { Frame } from './Workshop';
export { fittedFrame, type Frame } from './Workshop';
import { shellKit, type Ring } from './ShellKit';
export type { Surface } from './ShellKit';
import { helmet } from './Helmet';
import { abdomen, backpack, breastplate, chestRise, pelvis } from './Chassis';
import { boot, greave, jointDrive, pauldron, thigh, upperArm, vambrace } from './LimbPlates';
import { hardpoints, socketFace } from './Hardpoints';
// Lateral socket travel in bind-space metres. Keep a small overlap at
// each bearing. A thick limb still needs clearance on a narrow chassis.
export function socketOffsets(d: Frame) {
  const spacing = Math.max(
    (0.124 * d.width * d.taper) / 10000 + (0.075 * d.arms) / 100 - 0.18,
    (0.192 * d.width) / 100 + (0.092 * d.arms) / 100 - 0.18,
    (0.153 * d.hips) / 100 + (0.074 * d.arms) / 100 - 0.19,
    (0.16 * d.head) / 100 + ((d.shoulders === 'Bastion' ? 0.122 : 0.092) * d.arms) / 100 - 0.18
  );
  const shoulder = Math.max(spacing - 0.021, spacing + 0.00115 * (d.span - 100));
  const hip =
    Math.max(
      (0.101 * d.hips) / 100,
      (Math.max(0.091, d.greave === 'Bulwark' ? 0.00088 * d.calf : 0.00074 * d.calf) * d.legs) /
        100 +
        0.01,
      (0.072 * d.boots) / 100 + 0.02
    ) - 0.101;
  return { LeftShoulder: shoulder, RightShoulder: -shoulder, LeftUpLeg: hip, RightUpLeg: -hip };
}

export function coatings(d: Frame) {
  return {
    paint: [d.paint, d.metal / 100, (d.finish === 'Carbon' ? 0.52 : 0.365) * (2 - d.polish / 100)],
    trim: [d.trim, 0.15, 0.4 * (2 - d.polish / 100)],
    frame: [d.frame, 0.31, 0.47],
    light: [d.light, 0.04, 0.23],
    glass: [d.glass, 0.38, 0.14],
    titanium: [d.titanium, 0.58, 0.32],
  } as const;
}

export interface Fittings {
  hand?: EquipmentId;
  back?: EquipmentId;
  armor?: EquipmentId;
  gliding?: boolean;
}
export function fabricate(d: Frame, bones: Map<string, number>, gear: Fittings = {}) {
  const kit = shellKit(d, bones),
    { region, loft, pivot, plate } = kit;
  const chest = 'Spine2',
    w = d.width / 100,
    f = d.depth / 100;
  const chestId = bones.get(chest);
  if (chestId === undefined) throw Error('Missing Terr-A joint ' + chest);
  const sockets = socketOffsets(d);
  const twoHanded = gear.hand === 'pickaxe' || gear.hand === 'shovel' || gear.hand === 'auger';
  // Slide oversized wrist flares into the vambrace while both hands are
  // occupied. Keep the recipe and the elbow diameter for the next rebuild.
  const fitted = twoHanded && d.arms * d.cuff > 13000 ? { ...d, cuff: 13000 / d.arms } : d;
  helmet(kit, d);
  // The neck bearing is hidden with the helmet in the eye render pass.
  // It stays on Spine2, retaining the complete body in third person/shadows.
  region('head');
  pivot(chest, 'frame', 0, 1.378, -0.02, 0.085, 0.038, 'y');
  region('chest');
  if (d.torso === 'Collar') {
    loft(
      chest,
      'paint',
      [0, 1.245, -0.016],
      [
        [-0.129, (0.108 * w * d.taper) / 100, 0.087 * f],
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
        [0.04, 0.192 * w, 0.137 * f, 0.0003 * (d.breast - 100)],
        [0.095, 0.174 * w, 0.121 * f],
        [0.129, 0.128 * w, 0.098 * f],
      ]
    );
  } else breastplate(kit, d);
  region('back');
  if (d.dorsal !== 'Cell') backpack(kit, d);
  for (const s of [-1, 1]) {
    const rear = s === -1;
    if (rear ? d.dorsal !== 'Cell' : d.torso !== 'Collar' && d.core === 'Standard') continue;
    region(rear ? 'back' : 'chest');
    const z =
      -0.016 +
      s * 0.13 * f +
      (rear
        ? -0.00046 * (d.backDepth - 100)
        : d.torso === 'Collar'
          ? 0.0003 * (d.breast - 100)
          : chestRise(d) + 0.012);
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

  region('waist');
  if (d.spine === 'Bands') {
    // Leave a narrow floating bearing inside the torso for spine flexion.
    pivot('Spine1', 'frame', 0, 1.126, -0.013, 0.06, 0.077, 'y');
    for (let i = 0; i < 4; i++)
      pivot(
        i < 2 ? 'Spine' : 'Spine1',
        i % 2 ? 'trim' : 'frame',
        0,
        1.005 + i * 0.032,
        -0.01,
        ((0.096 + i * 0.002) * d.waistWidth) / 100,
        0.036,
        'y'
      );
  } else abdomen(kit, d);
  region('pelvis');
  if (d.basin === 'Ring') {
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
  } else pelvis(kit, d);
  // Shape just the fairing. Keep the drive axle and joint origins fixed.
  if (d.hipDepth !== 100 || d.hipRise !== 100) {
    for (const { parts, positions } of kit.batches.values()) {
      for (let i = parts.length - 1; i >= 0 && parts[i] === 'pelvis'; i--) {
        const y = i * 3 + 1;
        positions[y] += 0.00085 * (d.hipRise - 100);
        positions[y + 1] = -0.01 + ((positions[y + 1] + 0.01) * d.hipDepth) / 100;
      }
    }
  }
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
    region('chest');
    pivot(chest, 'frame', (s * (inner + outer)) / 2, 1.317, -0.012, 0.055 * a, outer - inner);
    pivot(chest, 'titanium', s * (outer - 0.043), 1.317, -0.012, 0.061 * a, 0.024);
    if (d.torso !== 'Collar') {
      // Exposed annular bearings telescope with custom socket spacing.
      pivot(chest, 'frame', s * (outer - 0.026), 1.321, -0.018, 0.079 * a, 0.037);
      pivot(chest, 'titanium', s * (outer - 0.037), 1.321, -0.018, 0.081 * a, 0.009);
      pivot(chest, 'trim', s * (outer - 0.016), 1.321, -0.018, 0.082 * a, 0.006);
    }
    region('pelvis');
    pivot(
      'Hips',
      'frame',
      (s * (0.101 + sockets.LeftUpLeg)) / 2,
      0.867,
      -0.006,
      0.054 * l,
      0.101 + sockets.LeftUpLeg
    );
    region('shoulder');
    // Shoulder bearings and tapered sleeves share the same elbow centre.
    pivot(arm, 'frame', s * 0.185, 1.337, -0.026, 0.066 * a, 0.108);
    // Along the arm, +Y in the bind pose becomes the outside of the shoulder.
    // Keep the inner bearing diameter fixed as the outer silhouette changes.
    const bastion = d.shoulders === 'Bastion';
    const sweep = d.shoulders === 'Sweep';

    if (!sweep && !bastion && d.shoulders !== 'Round') {
      pauldron(kit, d, s, arm);
    } else {
      const span = d.shoulderWidth / 100;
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
          profile.map(([along, u, v, z = 0]) => [
            (0.211 + (along - 0.211) * span) * s,
            u * a,
            v * a,
            z * a,
          ]),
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
        pivot(arm, 'paint', s * 0.222, 1.337, -0.026, 0.092 * a, 0.093 * span);
      }
      pivot(arm, 'trim', s * (0.222 + 0.046 * span), 1.337, -0.026, 0.081 * a, 0.028);
    }
    region('arm');
    pivot(arm, 'frame', s * 0.314, 1.337, -0.024, 0.048 * a, 0.118);

    if (d.sleeve === 'Barrel') {
      pivot(arm, 'trim', s * 0.304, 1.337, -0.024, 0.058 * a, 0.019);
    } else upperArm(kit, d, s, arm);
    region('forearm');
    const e = (a * d.elbow) / 100;
    jointDrive(kit, arm, fore, [s * 0.38, 1.333, -0.024], 'z', e, s);
    pivot(fore, 'frame', s * 0.422, 1.335, -0.02, 0.041 * a, 0.071);

    if (d.gauntlet === 'Sleeve') {
      const sleeve: Ring[] = [
        [-0.075, 0.062 * a, 0.064 * a],
        [-0.065, 0.068 * a, 0.071 * a],
        [0.06, (0.057 * a * fitted.cuff) / 100, (0.062 * a * fitted.cuff) / 100],
        [0.073, (0.05 * a * fitted.cuff) / 100, (0.055 * a * fitted.cuff) / 100],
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
    } else vambrace(kit, fitted, s, fore);
    pivot(fore, 'glass', s * 0.612, 1.335, -0.02, 0.047 * a, 0.052);
    pivot(fore, 'light', s * 0.607, 1.335, -0.02, 0.051 * a, 0.009);
    region('hand');
    const tool = s === 1 ? d.left : d.right;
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
        if (gear.hand === 'scanner' || gear.hand === 'survey_controller') {
          // A compact instrument sits within the closed palm, clear of the cuff.
          plate(hand, 'frame', -0.745, 1.335, 0.084, 0.1, 0.084, 0.16);
          plate(hand, 'paint', -0.748, 1.335, 0.09, 0.083, 0.069, 0.142);
          plate(hand, 'glass', -0.748, 1.378, 0.094, 0.067, 0.008, 0.1);
          plate(hand, 'light', -0.748, 1.383, 0.094, 0.051, 0.004, 0.071);
          pivot(hand, 'titanium', -0.748, 1.335, 0.19, 0.025, 0.05, 'z');
          pivot(hand, 'light', -0.748, 1.335, 0.218, 0.019, 0.006, 'z');
        } else if (gear.hand === 'nutrient_can') {
          plate(hand, 'paint', -0.748, 1.335, 0.122, 0.18, 0.145, 0.188);
          plate(hand, 'glass', -0.748, 1.411, 0.121, 0.105, 0.02, 0.137);
          plate(hand, 'light', -0.748, 1.424, 0.118, 0.062, 0.01, 0.1);
          pivot(hand, 'titanium', -0.753, 1.335, 0.259, 0.029, 0.112, 'z', 0.014);
          pivot(hand, 'trim', -0.753, 1.335, 0.329, 0.015, 0.046, 'z', 0.06);
          pivot(hand, 'light', -0.753, 1.335, 0.353, 0.049, 0.009, 'z');
        } else {
          pivot(hand, 'frame', -0.712, 1.335, 0.16, 0.022, 0.472, 'z');
          pivot(hand, 'paint', -0.712, 1.335, 0.238, 0.026, 0.28, 'z');
          for (const z of [-0.069, 0.084, 0.39])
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
          } else if (gear.hand === 'auger') {
            pivot(slide, 'paint', -0.712, 1.335, 0.842, 0.052, 0.084, 'z');
            pivot(slide, 'light', -0.712, 1.335, 0.878, 0.054, 0.009, 'z');
            pivot(slide, 'frame', -0.712, 1.335, 0.944, 0.021, 0.128, 'z');
            kit.pipe(
              slide,
              'titanium',
              Array.from({ length: 49 }, (_, i) => {
                const phase = (i * Math.PI) / 8;
                return [
                  -0.712 + 0.026 * Math.cos(phase),
                  1.335 + 0.026 * Math.sin(phase),
                  0.892 + 0.0022 * i,
                ];
              }),
              0.011,
              6
            );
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
            plate(hand, 'trim', -0.712, 1.335, -0.074, 0.039, 0.128, 0.036);
          }
        }
      }
    } else if (tool === 'Bare') {
      plate(hand, 'frame', s * 0.68, 1.335, -0.014, 0.104, 0.059, 0.101);
      plate(hand, 'trim', s * 0.678, 1.361, -0.014, 0.08, 0.025, 0.084);

      if (d.fingers === 'Knuckle')
        for (let j = 0; j < 4; j++)
          plate(hand, 'paint', s * 0.708, 1.373, 0.019 - j * 0.022, 0.046, 0.017, 0.018);
      if (d.fingers === 'Servo')
        for (let j = 0; j < 3; j++)
          kit.pipe(
            hand,
            'titanium',
            [
              [s * 0.644, 1.352, -0.017 * j],
              [s * 0.667, 1.379, -0.017 * j],
              [s * 0.712, 1.372, -0.017 * j],
            ],
            0.006
          );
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

    region('back');
    if (d.dorsal === 'Cell')
      for (let i = 0; i < 4; i++) {
        const y = 1.19 + i * 0.023;
        plate(chest, 'frame', s * 0.11 * w, y, -0.016 - 0.107 * f, 0.04, 0.01, 0.023, -s * 0.27);
      }
    region('chest');
    if (gear.armor) {
      const face = socketFace(kit, 'chest', chestId, [s * 0.119 * w, 1.263, 0], 'z', 1);
      const front = face();
      const z = Number.isFinite(front) ? front - 0.024 : 0.083 * f;
      plate(chest, 'titanium', s * 0.119 * w, 1.263, z, 0.059 * w, 0.113, 0.058, -s * 0.19);
      plate(chest, 'paint', s * 0.119 * w, 1.263, z + 0.029, 0.048 * w, 0.086, 0.015, -s * 0.19);
      plate(chest, 'light', s * 0.119 * w, 1.263, z + 0.039, 0.036 * w, 0.014, 0.009, -s * 0.19);
    }
    region('back');
    const flight =
      gear.back === 'glide_wings' || gear.back === 'jetpack' || gear.back === 'jetpack_mk2';
    const hinge = s * 0.105 * w;
    const rear = flight ? socketFace(kit, 'back', chestId, [hinge, 1.29, 0], 'z', -1)() : 0;
    const seat = -Math.max(0.115 * f, Number.isFinite(rear) ? rear : 0);
    if (gear.back === 'glide_wings') {
      const baseZ = Math.min(-0.12 - 0.14 * f, seat - 0.05);
      plate(chest, 'frame', hinge, 1.316, (baseZ + seat) / 2, 0.095, 0.082, seat - baseZ + 0.042);
      pivot(chest, 'frame', s * 0.123, 1.316, baseZ + 0.017, 0.048, 0.074, 'z');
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
        z = Math.min(-0.066 - 0.14 * f, seat - 0.046);
      plate(chest, 'frame', hinge, 1.29, (z + seat) / 2, 0.086, 0.123, seat - z + 0.045);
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

    region('thigh');
    if (d.quad === 'Band') {
      // The collar and ceramic share one perimeter with no internal end caps.
      // Recess the dark bearing inside the collar, clear of its visible bevel.
      pivot(upper, 'frame', x, 0.829, -0.006, 0.065 * l, 0.148, 'y');
      loft(
        upper,
        'trim',
        [x, 0.665, -0.003],
        [
          [-0.126, (0.055 * l * d.thighTaper) / 100, (0.061 * l * d.thighTaper) / 100],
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
    } else thigh(kit, d, s, upper);
    pivot(upper, 'frame', x, 0.56, -0.003, 0.042 * l, 0.127, 'y');
    region('shin');
    const joint = (l * d.knee) / 100;
    jointDrive(kit, upper, leg, [x, 0.48, -0.003], 'x', joint, s);
    if (d.greave === 'Collar') {
      plate(leg, 'trim', x, 0.482, 0.055 * l, 0.105 * l, 0.116, 0.058 * l);
      loft(
        leg,
        'paint',
        [x, 0.31, -0.002],
        [
          [-0.112, (0.052 * l * d.ankle) / 100, (0.056 * l * d.ankle) / 100],
          [-0.078, 0.053 * l, 0.066 * l],
          [0.057, (0.074 * l * d.calf) / 100, (0.085 * l * d.calf) / 100, -0.012],
          [0.096, 0.062 * l, 0.066 * l],
          [0.12, 0.045 * l, 0.052 * l],
        ]
      );
      plate(leg, 'frame', x, 0.328, -0.071 * l, 0.064 * l, 0.143, 0.043 * l);
      plate(leg, 'light', x, 0.328, -0.094 * l, 0.009 * l, 0.073, 0.006 * l);
    } else greave(kit, d, s, leg);
    pivot(leg, 'frame', x, 0.161, -0.002, 0.048 * l, 0.094, 'y');
    pivot(leg, 'titanium', x, 0.185, 0.002, 0.058 * l, 0.014, 'y');
    region('foot');
    if (d.shoe === 'Pad') {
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
      plate(
        foot,
        'paint',
        x,
        0.118 + 0.00025 * (d.toe - 100),
        0.068 + 0.065 * b,
        0.114 * b,
        (0.03 * d.toe) / 100,
        0.068 * b
      );
      plate(foot, 'light', x, 0.063, 0.059 - 0.119 * b, 0.061 * b, 0.009, 0.012 * b);
    } else boot(kit, d, s, foot);
    if (d.finish === 'Lichen' || d.finish === 'Carbon' || d.finish === 'Hazard') {
      for (let i = 0; i < 5; i++) {
        const hazard = d.finish === 'Hazard',
          carbon = d.finish === 'Carbon';
        region('shoulder');
        if (d.shoulders === 'Round')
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
        region('shin');
        if (d.greave === 'Collar')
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

  // Fittings are appended last, so their pigment can change without rebuilding geometry.
  for (const surface of kit.batches.values()) surface.fittingStart = surface.parts.length;
  hardpoints(kit, d, bones, gear.hand);
  return kit.finish();
}

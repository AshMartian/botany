import { bendTrunk, treeLimb } from '../biology/TreeLimb';
import { lightGrove, type Emitter } from '../biology/GroveLight';
import { hostTrees, type Arbor } from '../biology/ClimbingVines';
import { glasshouseFloor, wetBank } from '../biology/ForestFloor';
import { registerGrowLight } from './GrowLamps';
import { type PBRMaterial, type TransformNode, Vector3 } from '@babylonjs/core';
import alea from 'alea';
import { Layer } from '../biology/OrganicLayer';

const tau = 2 * Math.PI;
const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
const offset = (origin: Vector3, angle: number, r: number, rise: number) =>
  v(origin.x + r * Math.sin(angle), origin.y + rise, origin.z + r * Math.cos(angle));
const ground = Vector3.Zero();
const moss = 0.12;
const barkShades = ['#69513f', '#635046', '#816e57', '#58443a'];
const cortex = '#d4cfa3';
const jade = '#608958';
const lime = '#9eb260';
const teal = '#5a9476';
const amber = '#f4ab4a';

/** A mature, generated canopy on the legacy 11 m glasshouse footprint. +Z is the path. */
export function buildMyceliumDome(root: TransformNode, prefix: string): void {
  const wood = new Layer(),
    leaf = new Layer(),
    glass = new Layer(),
    gold = new Layer(),
    sap = new Layer();
  const lamps: Emitter[] = [];
  const random = alea('mycelium-v1-' + prefix);
  const tauStep = tau / 12;
  const skirt = 3.1;
  const vault = (angle: number, t: number) =>
    offset(ground, angle, 10.25 * Math.cos(t), skirt + 9.45 * Math.sin(t));
  // Moss bed, root-bound retaining lip and an uninterrupted 3 m entrance.
  wood.ring(ground, 10.58, '#574138', 64);
  wood.ring(v(0, moss, 0), 10.49, '#476330', 64);
  wood.stitch(0, 64);
  // Thick insulated curb and bronze compression strip under the glass.
  // Follow the portal cut-out, keeping the entrance clear.
  const ring = Array.from({ length: 61 }, (_, i) =>
    offset(ground, 0.16 + (i * (tau - 0.32)) / 60, 10.31, 0.273)
  );
  wood.vein(
    ring,
    ring.map(() => 0.223),
    '#998c76',
    8
  );
  const seal = ring.map((p) => p.add(v(0, 0.228, 0)));
  wood.vein(
    seal,
    seal.map(() => 0.057),
    '#6d5446',
    6
  );
  for (const y of [moss, skirt]) {
    for (let i = 0; i <= 60; i++)
      glass.point(
        offset(ground, 0.16 + (i * (tau - 0.32)) / 60, 10.25, y),
        '#93dbc5',
        1,
        i / 60,
        y / 13
      );
  }
  glass.stitch(0, 61, false);
  for (let row = 0; row <= 14; row++) {
    const first = glass.count;
    for (let j = 0; j < 60; j++)
      glass.point(
        vault((j * tau) / 60, (1.49 * row) / 14),
        '#92dccd',
        1,
        j / 60,
        skirt / 13 + row / 19
      );
    glass.wrap(first);
    if (row) glass.stitch(first - 61, 61, false);
  }
  // At the path, curled stalks brace the free edges of the glazing.
  const portal = [offset(ground, -0.16, 10.25, moss)];
  for (let i = 0; i <= 8; i++) {
    const angle = -0.16 + i * 0.04;
    portal.push(offset(ground, angle, 10.25, skirt - 0.31 * (angle / 0.16) ** 6));
  }
  portal.push(offset(ground, 0.16, 10.25, moss));
  wood.vein(
    portal,
    portal.map(() => 0.117),
    cortex,
    7
  );
  // Twelve ivory mycelial buttresses grow into forked petal vaults. Secondary
  // veins run from one rib to the next and rejoin at the crown.
  for (let i = 0; i < 12; i++) {
    const a = (i + 0.5) * tauStep;
    const nodes = [offset(ground, a, 10.25, moss)];
    for (let j = 0; j <= 10; j++) nodes.push(vault(a, j * 0.149));
    wood.vein(
      nodes,
      [0.39, 0.24, 0.175, 0.137, 0.111, 0.105, 0.1, 0.09, 0.088, 0.08, 0.08, 0.12],
      cortex,
      6
    );
    for (const sign of [-1, 1]) {
      const path = [nodes[1]];
      for (let k = 1; k <= 6; k++) {
        const t = k / 6;
        path.push(vault(a + sign * tauStep * 0.5 * t, 0.76 * t * t));
      }
      wood.vein(path, [0.15, 0.111, 0.091, 0.075, 0.063, 0.049, 0.044], cortex);
      sap.vein(
        [
          offset(ground, a + sign * 0.14, 10.25, moss),
          offset(ground, a + sign * 0.06, 10.25, 0.75),
          nodes[1],
        ],
        [0.065, 0.05, 0.055],
        teal
      );
    }
    const spire = Array.from({ length: 7 }, (_, j) => vault(a + (tauStep * j) / 6, 0.76));
    sap.vein(
      spire,
      spire.map(() => 0.038),
      teal
    );
  }

  // Fungal gills, luminous margins and a russet velvet pileus.
  function mushroom(base: Vector3, h: number, r: number, cap: string, roof = false) {
    const center = base.add(v(0, h, 0));
    if (!roof) lamps.push({ x: center.x, z: center.z, power: Math.min(0.72, r * 1.55) });
    const n = roof ? 32 : 9;
    if (!roof)
      wood.vein(
        [base, base.add(v(0, h * 0.5, 0.075 * r)), center],
        [0.32 * r, 0.14 * r, 0.22 * r],
        cortex,
        6
      );
    const underside = gold.count;
    gold.ring(center.add(v(0, -0.12 * r, 0)), r * 0.19, amber, n);
    gold.ring(center.add(v(0, -0.19 * r, 0)), r * 0.94, amber, n);
    gold.ring(center.add(v(0, -0.1 * r, 0)), r, amber, n);
    gold.stitch(underside, n);
    gold.stitch(underside + n, n);
    if (roof) gold.underside(underside, n, center.add(v(0, -0.22 * r, 0)), amber);
    const start = wood.count;
    wood.ring(center.add(v(0, -0.1 * r, 0)), r, cap, n, 0.77);
    wood.ring(center.add(v(0, 0.16 * r, 0)), r * 0.76, cap, n);
    wood.ring(center.add(v(0, 0.27 * r, 0)), r * 0.27, '#edb555', n);
    wood.stitch(start, n);
    wood.stitch(start + n, n);
    wood.lid(center.add(v(0, 0.3 * r, 0)), cap, n);
  }
  mushroom(v(0, 12.55, 0), 0, 1.54, '#d55736', true);
  for (const side of [-1, 1]) {
    mushroom(v(side * 2.61, moss, 8.98), 1.22, 0.676, '#ec693d');
    mushroom(v(side * 3.65, moss, 9.03), 0.81, 0.446, '#cf4738');
  }

  // Three sections arch around a raised midrib. Staggered edges turn
  // from a cupped base into a rolling tip, in the solid part of the atlas.
  function blade(base: Vector3, a: number, len: number, lift: number, color: string) {
    const twist = Math.cos(1.72 * a + base.x + base.z);
    const start = leaf.point(base, color, 0.27, 0.88, 0.01);
    for (const t of [0.21, 0.53, 0.78]) {
      const arc = Math.sin(t * Math.PI);
      const mid = offset(base, a + twist * 0.34 * t, len * t, lift * t + 0.3 * len * arc);
      for (const side of [-1, 0, 1]) {
        const width = len * 0.163 * arc * (1 + 0.15 * side * twist);
        const point = offset(
          mid,
          a + Math.PI * 0.5,
          side * width,
          side ? width * (side * twist * (t - 0.44) - 0.24) : width * 0.22
        );
        leaf.point(point, color, (0.46 + 0.61 * t) * (side ? 0.91 : 1.17), 0.88 + side * 0.095, t);
      }
      if (t > 0.21) leaf.stitch(leaf.count - 6, 3, false);
    }
    const end = leaf.point(offset(base, a + twist * 0.34, len, lift), color, 1.25, 0.88, 0.99);
    for (let i = 0; i < 2; i++)
      leaf.indices.push(start, start + 1 + i, start + 2 + i, end, end - 2 + i, end - 3 + i);
  }
  // Each spray bends and rolls as it opens. The trunk and each branch
  // remain in the same frame the vine solver uses for attachment.
  const foliage = alea('sprays/' + prefix);
  function spray(
    center: Vector3,
    a: number,
    len: number,
    pitch: number,
    color: string,
    tile: number,
    light: number,
    low = false
  ) {
    const across = v(Math.cos(a), 0, -Math.sin(a));
    const normal = offset(ground, a, -Math.sin(pitch), Math.cos(pitch));
    const width = len * (low ? 0.31 : 0.5);
    const twist = (foliage() - 0.5) * 1.36;
    const roll = (foliage() - 0.5) * (low ? 0.38 : 1.69);
    const bend = (low ? 0.81 : 0.42) + 0.46 * foliage();
    const flip = foliage() > 0.5 ? 1 : -1;
    for (const t of [0, 0.46, 1]) {
      const mid = offset(
        center,
        a + 0.18 * t * twist,
        len * t * Math.cos(pitch),
        len * t * (Math.sin(pitch) + bend * (1 - t))
      );
      const angle = roll + twist * (t - 0.3);
      const axis = across.scale(Math.cos(angle)).addInPlace(normal.scale(Math.sin(angle)));
      for (const sign of [-1, 1]) {
        const pt = mid.add(axis.scale(width * sign * (t === 0 ? 0.64 : 1)));
        // Reserve space for wind and the facets between glass panels.
        pt.y = Math.max(moss, Math.min(skirt + 9.26, pt.y));
        const tRoof = Math.max(0, pt.y + 0.12 - skirt) / 9.45;
        const limit = 10.12 ** 2 * (1 - tRoof * tRoof);
        const radial = pt.x * pt.x + pt.z * pt.z;
        if (radial > limit) {
          const scale = Math.sqrt(limit / radial);
          pt.x *= scale;
          pt.z *= scale;
        }
        const u = 0.375 * ((tile % 2) + 0.5 + 0.487 * sign * flip);
        const v = 0.5 * ((tile >> 1) + 0.002 + 0.986 * t);
        leaf.point(pt, color, light * (0.36 + 0.92 * t), u, v);
      }
      if (t) leaf.stitch(leaf.count - 4, 2, false);
    }
  }
  function crown(center: Vector3, r: number, color: string, count = 10) {
    const phase = foliage() * tau;
    const variant = Math.floor(3 * foliage());
    for (let k = 0; k < count; k++) {
      const a = phase + k * 2.39996;
      const pitch = -0.54 + (k + foliage()) * (1.92 / count);
      const len = r * (0.99 + 0.51 * foliage());
      const light = (0.74 + k * (0.708 / count)) * (0.82 + 0.31 * foliage());
      spray(center, a, len, pitch, color, k % 5 ? variant : (variant + 1) % 3, light);
    }
  }
  const shades = ['#879d53', '#749352', '#548761', '#9fb35b', '#ad903c'];
  const arbors: Arbor[] = [];
  hostTrees.set(root, arbors);
  const aboveFloor = (p: Vector3) => v(p.x, p.y - 0.135, p.z);
  function tree(base: Vector3, h: number, r: number, branches: number) {
    const angle = random() * tau;
    const bark = barkShades[Math.floor(random() * barkShades.length)];
    const lean = (t: number) => offset(base, angle + 0.9 * t, 0.072 * h * t, h * t);
    const a = lean(0.3),
      b = lean(0.54),
      tip = lean(0.96);
    const w = h * 0.026;
    const trunk = bendTrunk(
      [base.add(v(0, -0.067, 0)), lean(0.037), lean(0.122), a, b, lean(0.74), tip],
      angle
    );
    const arbor: Arbor = {
      points: trunk.map(aboveFloor),
      radii: [w * 1.69, w * 1.23, w * 1.08, w, w * 0.76, w * 0.52, w * 0.28],
      branches: [],
    };
    arbors.push(arbor);
    const leader = { points: trunk, radii: arbor.radii };
    wood.vein(trunk, arbor.radii, bark, h > 5.5 ? 12 : 8);
    // Flared roots and forked field threads return to the soil.
    for (let k = 0; k < 5; k++) {
      const yaw = angle + (tau * k) / 5;
      const heel = offset(base, yaw, w * 2.5, w * 0.55);
      const end = offset(base, yaw, w * 4.75, -0.006);
      const arch = offset(base, yaw + 0.1, 1.35 * w, 1.29 * w);
      wood.vein(
        [base.add(v(0, w * 2.8, 0)), arch, heel, end],
        [w * 0.52, w * 0.59, w * 0.37, 0.021],
        bark,
        h > 5.5 ? 5 : 4
      );
      if (k % 2 === 0 && !(end.z > -0.6 && Math.abs(end.x) < 2.56)) {
        const fork = offset(end, yaw + 0.44, 0.56, 0.022);
        sap.vein([end, fork], [0.035, 0.026], teal, 4);
        for (const sign of [-1, 1])
          sap.vein([fork, offset(fork, yaw + sign * 0.51, 0.63, -0.013)], [0.026, 0.008], teal, 4);
      }
    }
    const hue = Math.floor(random() * shades.length);
    for (let k = 0; k < branches; k++) {
      const yaw = angle + k * 2.4 + Math.sin(2.87 * k + angle) * 0.26;
      const start =
        k % 3 ? Vector3.Lerp(b, tip, (k % 4) * 0.048) : Vector3.Lerp(a, b, (k % 5) * 0.1);
      const sway = 0.44 * Math.sin(yaw * 3 + k);
      const elbow = offset(start, yaw + sway, r * 0.6, h * (k % 3 ? 0.08 : 0.19));
      const end = offset(elbow, yaw - 0.21, r * 0.43, h * (0.13 + 0.12 * random()));
      const limb = treeLimb(wood, leader, {
        base: start,
        tip: end,
        width: w * 0.6,
        taper: w * 0.087,
        phase: yaw + k,
        sides: branches === 8 ? 8 : h > 5.5 ? 6 : 5,
        steps: branches === 8 ? 8 : h > 5.5 ? 6 : 4,
        color: bark,
      });
      arbor.branches.push({ points: limb.points.map(aboveFloor), radii: limb.radii });
      const fork = limb.points[limb.points.length - 3];
      const split = offset(fork, yaw + 1.24, r * 0.44, h * 0.098);
      treeLimb(wood, limb, {
        base: fork,
        tip: split,
        width: w * 0.24,
        taper: w * 0.059,
        phase: yaw + 2.17,
        sides: h > 5.5 ? 4 : 3,
        steps: 3,
        color: bark,
      });
      // Fewer overlapping sprays on short twigs pay for the rounded joins.
      crown(end, r * (0.66 + random() * 0.21), shades[(hue + k) % shades.length]);
      crown(split, r * 0.54, shades[hue], h > 5.5 ? 5 : 4);
    }
    crown(tip, r * 0.94, shades[hue], 10);
  }
  tree(v(-0.5, moss, -1.32), 9.83, 1.98, 8);
  for (let i = 0; i < 6; i++) {
    const a = ((i + 0.5) * tau) / 6;
    tree(offset(ground, a, 4.45 + random() * 0.44, moss), 6.03 + random() * 1.96, 1.35, 5);
  }
  for (let i = 0; i < 11; i++) {
    const a = ((i + 1) * tau) / 12;
    tree(offset(ground, a, 7.55, moss), 3.47 + random() * 1.83, 0.94, 4);
  }
  // Ferns, clusters of fruiting bodies and a clear positive-Z walking lane.
  for (let i = 0; i < 119; i++) {
    const a = i * 2.39996,
      r = 2.35 + Math.sqrt(random()) * 6.67;
    const p = offset(ground, a, r, moss);
    if (p.z > 0 && Math.abs(p.x) < 1.92) continue;
    for (let k = 0; k < 9; k++) {
      const size = 0.42 + random() * 0.6;
      const rise = size * (0.24 + random() * 0.84);
      const angle = a + 2.4 * k;
      if (k === 2 || k === 7) blade(p, angle, size, rise, k === 2 ? jade : lime);
      else
        spray(
          p,
          angle,
          Math.hypot(size, rise),
          Math.atan2(rise, size),
          k % 4 ? jade : lime,
          i % 3 ? 3 : 0,
          1.04,
          true
        );
    }
    if (i % 4 === 0) {
      mushroom(p, 0.39 + random() * 0.48, 0.23 + 0.102 * Math.cos(i), '#d17134');
      mushroom(offset(p, a, 0.43, 0), 0.37, 0.179, '#ad4e30');
    }
  }
  // Reclaimed timber sleepers and low grasses at the edge of the path.
  // Reserve the opaque part of the atlas for solid materials.
  for (let j = 0; j < 19; j++) {
    const p = v(0.105 * Math.sin(j * 0.52), moss + 0.026, 10.05 - 0.475 * j);
    const corners = [
      [0.932, 0.22],
      [1.01, 0.164],
      [1.01, -0.163],
      [0.94, -0.219],
      [-0.92, -0.221],
      [-1.017, -0.149],
      [-1.017, 0.157],
      [-0.965, 0.22],
    ];
    const first = wood.count;
    const shade = ['#916044', '#86705a', '#92785f', '#886547'][j % 4];
    for (const [x, z] of corners)
      wood.point(
        p.add(v(x * 1.018, -0.044, z * 1.04)),
        shade,
        0.41,
        64 + z * 0.73 + j * 0.365,
        x * 0.74 + 0.03 + j * 0.443
      );
    for (const [x, z] of corners) {
      wood.point(
        p.add(v(x, 0, z)),
        shade,
        0.94 + random() * 0.14,
        64 + z * 0.7 + j * 0.365,
        x * 0.72 + j * 0.443
      );
    }
    // Top with clipped corners and a dark edge set into the moss.
    for (let i = 1; i < corners.length - 1; i++)
      wood.indices.push(first + 8, first + 9 + i, first + 8 + i);
    wood.stitch(first, corners.length);
    if (j % 3 === 0)
      for (const sign of [-1, 1]) {
        const q = p.add(v(sign * 1.096, -0.007, 0));
        sap.vein([q.add(v(0, 0, 0.105)), q.add(v(0, 0, -0.105))], [0.021, 0.021], teal, 4);
      }
  }
  for (let k = 0; k < 520; k++) {
    const sign = k % 2 ? 1 : -1;
    const p =
      k < 148
        ? v(sign * (1.16 + random() * 0.74), moss, 1 + random() * 8.61)
        : offset(ground, k * 2.39996, 1 + 8.68 * Math.sqrt(random()), moss);
    if (p.z > 0 && Math.abs(p.x) < 1.12) continue;
    const hue = k % 3 ? '#83984b' : '#9fb25a';
    const dry = 1 - wetBank(p.x, p.z, true);
    if (dry < 0.12) continue;
    // Spend extra vertices on the curved ribbon at the path edge. A
    // single triangle suffices for the shorter grass beneath the ferns.
    const near = k < 148;
    for (let j = 0; j < (near ? 4 : 2); j++) {
      const a = 2.4 * j + k * 0.56,
        u = 0.009 + random() * 0.008;
      const c = offset(p, a, random() * 0.093, -0.01);
      const reach = 0.032 + random() * 0.137;
      const height = dry * (0.094 + random() * 0.18);
      leaf.point(offset(c, a + Math.PI / 2, u, 0), hue, 0.29, 0.8, 0.03);
      leaf.point(offset(c, a - Math.PI / 2, u, 0), hue, 0.34, 0.95, 0.03);
      if (near) {
        const mid = offset(c, a, reach * 0.29, height * 0.69);
        leaf.point(offset(mid, a + 1.31, u * 0.73, 0), hue, 0.83, 0.82, 0.56);
        leaf.point(offset(mid, a - 1.83, u * 0.73, 0), hue, 0.72, 0.936, 0.56);
        leaf.stitch(leaf.count - 4, 2, false);
      }
      const tip = leaf.point(offset(c, a + 0.06, reach, height), hue, 1.23, 0.894, 0.97);
      leaf.indices.push(tip - 2, tip, tip - 1);
    }
  }
  // Fan the path out to a small observation deck in front of the old tree.
  const pad = wood.count;
  wood.ring(v(0, moss - 0.02, 0.463), 1.212, '#4b3529', 20);
  wood.ring(v(0, moss + 0.032, 0.463), 1.168, '#594532', 20);
  wood.stitch(pad, 20);
  wood.lid(v(0, moss + 0.033, 0.463), '#493525', 20);
  // Each chord sits above the recessed backing. Orient the timber grain
  // down the length of the boards and stagger cuts in the shared bark tile.
  for (let row = -4; row <= 4; row++) {
    const i = wood.count;
    for (const rise of [0, 0.018]) {
      const w = rise ? 0.115 : 0.124;
      const corners = [
        [-1, w],
        [1, w],
        [1, -w],
        [-1, -w],
      ];
      for (const [side, offset] of corners) {
        const z = row * 0.25 + offset;
        const x = side * (Math.sqrt(1.142 ** 2 - z * z) - rise * 0.55);
        wood.point(
          v(x, moss + 0.034 + rise, 0.463 + z),
          row % 2 ? '#987655' : '#a58264',
          rise ? 1.08 : 0.49,
          64 + z + row * 0.37 + rise,
          x * 0.75 + row * 0.13
        );
      }
    }
    wood.stitch(i, 4);
    wood.indices.push(i + 4, i + 6, i + 5, i + 4, i + 7, i + 6);
  }
  for (const side of [-1, 1]) {
    const q = v(side * 1.067, moss, 0.499);
    lamps.push({ x: q.x, z: q.z, power: 1 });
    const post = (y: number) => q.add(v(0, y, 0));
    wood.vein(
      [q, post(0.08), post(0.11), post(0.47), post(0.504)],
      [0.139, 0.119, 0.085, 0.076, 0.114],
      '#76573f',
      12
    );
    wood.vein([post(0.612), post(0.641), post(0.678)], [0.128, 0.112, 0.024], '#745134', 12);
    gold.vein([post(0.501), post(0.55), post(0.617)], [0.104, 0.107, 0.086], amber, 12);
  }
  const floor = glasshouseFloor(
    root,
    prefix,
    moss,
    arbors.map((tree) => tree.points[0])
  );
  const timber = wood.finish(root, prefix, 'wood');
  const leaves = leaf.finish(root, prefix, 'leaf');
  glass.finish(root, prefix, 'glass');
  const emitters = gold.finish(root, prefix, 'gold').material as PBRMaterial;
  registerGrowLight(root, emitters);
  sap.finish(root, prefix, 'sap');
  lightGrove(root, arbors, lamps, [floor, timber, leaves], emitters);
}

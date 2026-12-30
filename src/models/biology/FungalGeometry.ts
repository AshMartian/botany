import { bendTrunk, treeLimb } from './TreeLimb';
import { lightGrove, lightGrowth, type Emitter } from './GroveLight';
import { hostTrees, type Arbor } from './ClimbingVines';
import { forestFloor } from './ForestFloor';
import { airlock } from './Airlock';
import { fuseBuds, budAngles } from './Fusion';
import {
  domeProfile,
  wallRadius,
  archWidth,
  shellSegments,
  budCenter,
  budStart,
  domeShape,
  ramp,
} from './DomeProfile';
import { Membrane } from './Membrane';
import { PBRMaterial, Color3, TransformNode, Vector3 } from '@babylonjs/core';
import alea from 'alea';
import { Layer } from './OrganicLayer';
import { canopySites, plantingBeds, inAisle, inGardenPath } from './GroundPlan';
import { gardenThreshold } from './Garden';
import { lineage, type Habitat, type Lineage } from './Biosphere';

const tau = Math.PI * 2;
const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
const zero = Vector3.Zero();
const polar = (p: Vector3, a: number, r: number, h = 0) =>
  p.add(v(Math.sin(a) * r, h, Math.cos(a) * r));
const tone = (h: number, s = 0.68, value = 0.94) =>
  Color3.FromHSV((h + 360) % 360, s, value).toHexString();
function child(root: TransformNode, suffix: string, at = zero) {
  const node = new TransformNode(root.name + '_' + suffix, root.getScene());
  node.parent = root;
  node.position.copyFrom(at);
  return node;
}
export function bulb(layer: Layer, p: Vector3, w: number, h: number, color: string, n = 8) {
  for (let i = 0; i <= 5; i++) {
    const a = Math.PI * (i / 5 - 0.5);
    layer.ring(p.add(v(0, h * Math.sin(a), 0)), w * Math.cos(a), color, n, 0.5 + i * 0.15);
    if (i) layer.stitch(layer.count - n * 2, n);
  }
}
// Folded, pointed blades rather than flat crossed quads.
export function petal(
  l: Layer,
  p: Vector3,
  a: number,
  r: number,
  lift: number,
  width: number,
  color: string,
  tip: string
) {
  const curl = Math.sin(3 * a + p.x * 5 + p.z * 4);
  const fold = Math.cos(2 * a - p.y * 3.1 + p.z);
  // Smooth the pigment transition across the curved blade. Its length
  // and width are the UV axes even on vertical or dangling leaves.
  const start = Color3.FromHexString(color).toLinearSpace();
  const end = Color3.FromHexString(tip).toLinearSpace();
  for (let k = 0; k <= 5; k++) {
    const t = k / 5;
    const arch = Math.sin(Math.PI * t);
    const w = width * arch ** (0.76 + fold * 0.19) * (0.91 + 0.2 * t);
    const mid = polar(p, a + 0.32 * curl * t, t * r, lift * t + r * (0.31 + 0.15 * curl) * arch);
    const tint = Color3.Lerp(start, end, t * t);
    for (const side of [-1, 0, 1]) {
      const edge = side * w * (1 + side * 0.12 * curl);
      const rise = side
        ? (0.61 * fold * (2 * t - 1) + 0.16 * Math.sin(a + 9 * t)) * edge
        : 0.28 * w;
      const value = (0.47 + t * 0.67) * (side ? 0.9 + 0.14 * side * curl : 1.2);
      const i = l.point(
        polar(mid, a + Math.PI / 2 + 0.32 * t * curl, edge, rise),
        color,
        1,
        0.5 + side * 0.49,
        t
      );
      l.colors[i * 4] = tint.r * value;
      l.colors[i * 4 + 1] = tint.g * value;
      l.colors[i * 4 + 2] = tint.b * value;
    }
    if (k) l.stitch(l.count - 6, 3, false);
  }
}

export function mushroom(l: Layer, p: Vector3, size: number, a: number, color: string) {
  const phase = p.x * 3.4 + p.z * 6.1 + a * 1.32;
  const stem = size * (0.67 + 0.12 * Math.sin(phase));
  const q = polar(p, a, size * 0.14, stem);
  l.vein(
    [
      p,
      polar(p, a + 0.41, size * 0.053, stem * 0.36),
      polar(p, a - 0.26, size * 0.12, stem * 0.78),
      q,
    ],
    [0.104 * size, 0.071 * size, 0.049 * size, 0.069 * size],
    '#ceb794',
    6
  );
  const first = l.count;
  const capRadius = size * (0.332 + 0.046 * Math.cos(phase));
  const n = size > 0.53 ? 20 : 12;
  for (const [i, [r, y]] of [
    [0.12, -0.03],
    [0.79, -0.059],
    [1, -0.055],
    [0.96, 0.017],
    [0.69, 0.132],
    [0.31, 0.203],
    [0.005, 0.226],
  ].entries()) {
    for (let j = 0; j < n; j++) {
      const angle = (tau * j) / n;
      const ripple = 0.069 * Math.sin(3 * angle + phase) + 0.04 * Math.cos(5 * angle - phase);
      const grain = Math.cos(angle * (n / 2) + phase * 0.2);
      const tilt = 0.092 * Math.sin(phase) * Math.sin(angle) * r;
      const pos = polar(
        q,
        angle,
        r * capRadius * (1 + ripple),
        size * (y + tilt + r * ripple * 0.36)
      );
      l.point(
        pos,
        i < 2 ? '#ad906d' : color,
        (i < 2 ? 0.54 + grain * 0.18 : i === 2 ? 0.79 : 0.54 + i * 0.108) *
          (1 + 1.38 * ripple + 0.036 * grain)
      );
    }
    if (i) l.stitch(l.count - 2 * n, n);
  }
  l.capFinish(first, q, capRadius, phase);
}
export function buildBed(root: TransformNode) {
  const mat = new Layer(),
    glow = new Layer(),
    rand = alea(root.name);
  bulb(mat, v(0, 0.16, 0), 1.32, 0.16, '#67442b', 28);
  for (let i = 0; i < 24; i++) {
    const a = i * 2.4;
    const p = polar(zero, a, 0.25 + rand() * 0.82, 0.21);
    mushroom(mat, p, 0.34 + rand() * 1.04, a, i % 2 ? '#af7141' : '#7e5332');
    const end = polar(zero, a, 1.6, 0.025);
    glow.vein([p, polar(zero, a - 0.15, 1.2, 0.19), end], [0.07, 0.056, 0.016], '#d6bd93');
  }
  mat.finish(root, root.name, 'tissue');
  glow.finish(root, root.name + '_strands', 'tissue');
}
// A bounded generation of pollinated flowers grows between the older plants.
// Each successful seed set replaces this single batch, keeping draw calls fixed.
export function floweringCohort(root: TransformNode, h: Habitat, walks: readonly number[] = []) {
  const rand = alea(root.name + '/cohort/' + h.cycles);
  const l = new Layer();
  for (let i = 0; i < 25; i++) {
    const angle = i * 2.39996;
    const base = polar(zero, angle, 1.6 + rand() * 4.3);
    if (inAisle(base)) continue;
    const skip = walks.some(
      (a) =>
        base.x * Math.sin(a) + base.z * Math.cos(a) > 0 &&
        Math.abs(base.x * Math.cos(a) - base.z * Math.sin(a)) < 1.5
    );
    const bud = polar(base, angle, 0.26, 0.62 + rand() * 0.6);
    // Screen the entire spread before emitting the plant, including leaves
    // whose stem sits just beyond the end of the walking route.
    if (
      skip ||
      inAisle(bud) ||
      inGardenPath(base.x, base.z, 0.26) ||
      inGardenPath(bud.x, bud.z, 0.21)
    )
      continue;
    for (let j = 0; j < 4; j++)
      petal(
        l,
        base,
        angle + j * 2.4,
        0.22,
        bud.y * (0.31 + j * 0.072),
        0.041,
        '#355735',
        '#8a9a56'
      );
    l.vein(
      [
        base,
        polar(base, angle + 0.3, 0.072, bud.y * 0.32),
        polar(base, angle + 0.48, 0.195, bud.y * 0.72),
        bud,
      ],
      [0.024, 0.019, 0.014, 0.01],
      '#5c683c',
      5
    );
    const r = 0.082 + rand() * 0.094;
    for (let j = 0; j < h.petals; j++) {
      const a = angle + (tau * j) / h.petals;
      petal(
        l,
        bud,
        a,
        r,
        r * (0.31 + 0.22 * Math.cos(a * 3)),
        r * 0.38,
        tone(h.bloomHue + rand() * 15, 0.41, 0.72),
        tone(h.bloomHue + 36, 0.28, 0.83)
      );
      petal(
        l,
        bud,
        a + 0.2,
        r * 0.6,
        r * 0.78,
        r * 0.21,
        tone(h.bloomHue - 36, 0.46, 0.68),
        '#ffeda4'
      );
    }
    bulb(l, bud, r * 0.24, r * 0.31, '#c59448', 7);
  }
  const mesh = l.finish(root, root.name + '_cohort', 'tissue');
  lightGrowth(mesh);
  return mesh;
}
const reserved = (x: number, y: number, z: number) =>
  (z > 4.09 && Math.abs(x) < 1.95) || (y < 2.09 && inGardenPath(x, z));
const clipped = (p: Vector3) => reserved(p.x, p.y, p.z);
export function buildForest(root: TransformNode, genes: Lineage, glass = false) {
  const rand = alea(root.name + '/grove');
  const trunkBases: Vector3[] = [];
  const lamps: Emitter[] = [];
  const arbors: Arbor[] = [];
  const shape = alea(root.name + '/branch habit');
  // Approximate overhead occlusion once per canopy. Accumulate above
  // each metre cell, then sample the field on all four vertex batches.
  const cover = new Float32Array(20 * 20 * 12);
  const cell = (x: number, y: number, z: number) =>
    Math.floor(x + 10) + 20 * Math.floor(z + 10) + 400 * Math.max(0, Math.min(11, Math.floor(y)));
  const trees = child(root, 'canopy'),
    flowers = child(root, 'flowers'),
    fungi = child(root, 'fungi');
  const trunks = new Layer(),
    leaves = new Layer(),
    blooms = new Layer(),
    caps = new Layer();
  const pigment = genes.hue,
    flower = tone(pigment + 115, 0.39, 0.68);
  // Distinct frond silhouettes per branch. The tip twists and droops
  // under its own weight. All dimensions are in the mature dome frame.
  function crown(p: Vector3, r: number, count: number) {
    const phase = rand() * tau;
    const variant = p.y < 0.4 ? (shape() < 0.6 ? 3 : 0) : Math.floor(shape() * 3);
    const baseHue = [85, 119, 78, 105][variant] + 6 * Math.sin(pigment / 57);
    const hang = 0.47 + 0.86 * shape();
    for (let k = 0; k < count; k++) {
      const a = phase + k * 2.39996,
        pitch = ((k + rand()) / count) * 2.04 - 0.57;
      const len = r * (0.87 + 0.48 * rand()),
        roll = rand() * 2.3 - 1.15;
      const twist = (shape() - 0.5) * 1.4;
      const across = v(Math.cos(a), 0, -Math.sin(a));
      const normal = polar(zero, a, -Math.sin(pitch), Math.cos(pitch));
      const color = tone(baseHue + rand() * 24 - 12, 0.33 + rand() * 0.28, 0.52 + rand() * 0.28);
      const start = leaves.indices.length;
      let coversBed = false;
      const width = len * (variant === 3 ? 0.29 : 0.41);
      const tile = (variant + (k % 6 === 0 ? 1 : 0)) % 4;
      const flip = shape() < 0.5 ? 1 : -1;
      for (let row = 0; row <= 3; row++) {
        const t = row / 3;
        const mid = polar(
          p,
          a,
          len * t * Math.cos(pitch),
          len * t * (Math.sin(pitch) + hang * (1 - t))
        );
        mid.addInPlace(across.scale(0.119 * len * twist * t * t));
        const angle = roll + twist * t * (0.5 + t);
        const axis = across.scale(Math.cos(angle)).addInPlace(normal.scale(Math.sin(angle)));
        for (const s of [-1, 1]) {
          const pt = mid.add(axis.scale(s * width * (0.89 + 0.14 * Math.sin(Math.PI * t))));
          pt.y = Math.min(9.86 + Math.sin(a * 3) * 0.24, Math.max(0.025, pt.y));
          const scale = Math.min(1, (wallRadius(pt.y + 0.12) - 0.28) / Math.hypot(pt.x, pt.z));
          pt.x *= scale;
          pt.z *= scale;
          if (pt.y < 2.12 && inGardenPath(pt.x, pt.z)) coversBed = true;
          if (pt.y < 1.8 && plantingBeds.some((b) => Math.hypot(pt.x - b.x, pt.z - b.z) < 1.13))
            coversBed = true;
          const u = ((tile % 2) + 0.5 + 0.489 * flip * s) * 0.5;
          const v = ((tile >> 1) + 0.002 + t * 0.987) * 0.5;
          leaves.point(pt, color, (0.53 + t * 0.83) * (0.74 + 0.057 * pt.y), u, v);
        }
        if (row) leaves.stitch(leaves.count - 4, 2, false);
      }
      if (coversBed) leaves.indices.length = start;
      else {
        const mid = polar(p, a, len * 0.45 * Math.cos(pitch), len * 0.45 * Math.sin(pitch));
        cover[cell(mid.x, mid.y, mid.z)] += width * len;
      }
    }
  }
  if (!glass) {
    for (const { x, z } of canopySites(genes)) {
      const base = v(x, 0, z);
      const d = Math.hypot(x, z);
      trunkBases.push(base);
      const h = (8.95 - 0.093 * d * d) * (0.78 + 0.24 * rand());
      const bark = tone(29 + rand() * 12, 0.36, 0.32 + 0.16 * rand());
      const bend = rand() * tau;
      const lean = 0.065 + shape() * 0.077;
      const twist = (shape() - 0.5) * 3.7;
      const girth = (0.027 + shape() * 0.013) * h;
      const stalk = (t: number) =>
        polar(base, bend + twist * t, lean * h * t * (1 + 0.14 * Math.sin(8 * t)), h * t);
      const stations = [0, 0.035, 0.092, 0.17, 0.25, 0.34, 0.44, 0.55, 0.66, 0.78, 0.89, 1];
      const tree: Arbor = {
        points: bendTrunk(stations.map(stalk), bend),
        radii: stations.map(
          (t) => girth * (0.1 + 0.91 * (1 - t) ** 0.85 + 1.08 * Math.exp(-t * 36))
        ),
        branches: [],
      };
      arbors.push(tree);
      trunks.vein(tree.points, tree.radii, bark, 9);
      // Each buttress rises from the same curved trunk, then narrows into soil.
      for (let j = 0; j < 5; j++) {
        const yaw = bend + (tau * (j + shape() * 0.28)) / 5;
        const distance = girth * (2.8 + 1.2 * shape());
        const nodes = [
          tree.points[2],
          polar(base, yaw, girth * 0.76, 0.26),
          polar(base, yaw + 0.14, girth * 1.6, 0.085),
          polar(base, yaw - 0.19, distance, 0.003),
        ];
        trunks.vein(nodes, [0.46 * girth, 0.65 * girth, 0.36 * girth, 0.002], bark, 5);
      }
      for (let j = 0; j < 6; j++) {
        const yaw = bend + j * 2.4 + 0.5 * (shape() - 0.5);
        const fork = stalk(0.29 + j * 0.108 + shape() * 0.045);
        const curvature = (shape() - 0.5) * 1.35;
        const span = h * (0.157 + shape() * 0.076);
        const lift = h * (0.13 + shape() * 0.119);
        const end = polar(fork, yaw + curvature, span, lift);
        const branch = treeLimb(trunks, tree, {
          base: fork,
          tip: end,
          width: h * 0.019,
          taper: h * 0.003,
          phase: yaw + curvature * 3,
          sides: 6,
          steps: 6,
          color: bark,
        });
        const elbow = branch.points[4];
        tree.branches.push(branch);
        crown(end, 1.24 + rand() * 0.83, 15);
        const twig = polar(elbow, yaw - 1, 0.1 * h, 0.062 * h);
        treeLimb(trunks, branch, {
          base: elbow,
          tip: twig,
          width: Math.min(0.054, branch.radii[4] * 0.82),
          taper: 0.009,
          phase: yaw - 1.25,
          sides: 4,
          steps: 3,
          color: bark,
        });
        crown(twig, 1.12, 8);
        if (j % 3 === 0) {
          const length = Math.min(end.y - 0.3, 1.2 + rand() * 3.5);
          const vine = Array.from({ length: 15 }, (_, k) =>
            polar(end, yaw + k * 0.56, 0.19 * Math.sin(0.25 * k), (-length * k) / 14)
          );
          trunks.vein(
            vine,
            vine.map((_, k) => 0.027 - k * 0.0015),
            '#63622f',
            4
          );
          for (let k = 1; k < 15; k++)
            petal(
              blooms,
              vine[k],
              k * 2.4,
              0.12 + 0.24 * rand(),
              -0.26,
              0.07,
              '#40542a',
              '#759447'
            );
        }
      }
      crown(stalk(1), 1.78, 22);
    }
    for (let i = 0; i < 72; i++) {
      const base = polar(zero, i * 2.39996, 1.7 + 5.06 * rand(), 0.16);
      if (!inAisle(base)) crown(base, 0.78 + rand() * 1.37, 12);
    }
  }
  for (let i = 0; i < (glass ? 48 : 102); i++) {
    const a = 2.4 * i,
      p = polar(zero, a, 1.3 + rand() * (glass ? 6.8 : 4.95));
    if (glass ? p.z > 0 && Math.abs(p.x) < 1.6 : inAisle(p)) continue;
    const size = 0.32 + rand() * 0.69;
    if (i % 3 === 0) {
      lamps.push({ x: p.x, z: p.z, power: size * 0.42 });
      for (let k = 0; k < 3; k++)
        mushroom(
          caps,
          polar(p, k * 2.4, 0.26),
          size * (0.47 + rand() * 0.48),
          k,
          tone(29 + 12 * Math.sin(pigment / 57 + k), 0.52, 0.41 + rand() * 0.26)
        );
      continue;
    }
    const bud = polar(p, a, 0.18, size);
    blooms.vein(
      [p, polar(p, a + 0.48, 0.046, size * 0.29), polar(p, a + 0.24, 0.13, size * 0.72), bud],
      [0.022, 0.018, 0.012, 0.008],
      '#506638',
      5
    );
    const bract = tone(pigment + 100 + shape() * 42, 0.29 + shape() * 0.18, 0.64 + shape() * 0.16);
    for (let k = 0; k < 7; k++) {
      petal(
        blooms,
        p,
        a + k * 2.4,
        0.31 + rand() * 0.27,
        0.15 + rand() * 0.56,
        0.046 + 0.039 * shape(),
        '#305632',
        '#768a44'
      );
      petal(
        blooms,
        bud,
        a + (k * tau) / 7,
        (0.11 + 0.08 * shape()) * size,
        (0.025 + rand() * 0.09) * size,
        0.051 * size,
        glass ? flower : bract,
        '#d6bb93'
      );
    }
    bulb(blooms, bud, 0.029 * size, 0.034 * size, '#c59646', 6);
  }
  if (trunks.count) {
    // Keep trailing vines and broad roots outside the planting pockets.
    // Bend the stem together with the leaves to avoid severing the vine.
    const constrain = (p: number[]) => {
      for (let i = 0; i < p.length; i += 3) {
        if (p[i + 1] < 2.06)
          for (const bed of plantingBeds) {
            const x = p[i] - bed.x,
              z = p[i + 2] - bed.z;
            const d2 = x * x + z * z;
            if (d2 < 1.02 * 1.02) {
              const scale = 1.02 / Math.sqrt(d2 || 1);
              p[i] = bed.x + x * scale;
              p[i + 2] = bed.z + z * scale;
            }
          }
        const limit = wallRadius(p[i + 1] + 0.11) - 0.15;
        const d2 = p[i] * p[i] + p[i + 2] * p[i + 2];
        if (d2 > limit * limit) {
          const k = limit / Math.sqrt(d2);
          p[i] *= k;
          p[i + 2] *= k;
        }
      }
    };
    for (const layer of [trunks, blooms, caps]) constrain(layer.positions);
    // Train the climbing supports in exactly the same local frame.
    for (const tree of arbors)
      for (const axis of [tree, ...tree.branches]) {
        const points = axis.points.flatMap((p) => [p.x, p.y, p.z]);
        constrain(points);
        axis.points = axis.points.map((_, i) => Vector3.FromArray(points, 3 * i));
      }
    // Reserve the swept volume of both seals and the connecting chamber,
    // including during the vertical growth animation of the canopy.
    for (const layer of [trunks, leaves, blooms, caps]) {
      const { indices, positions } = layer;
      let n = 0;
      for (let i = 0; i < indices.length; i += 3) {
        let encroaches = false;
        for (let j = i; j < i + 3; j++) {
          const k = 3 * indices[j];
          if (reserved(positions[k], positions[k + 1], positions[k + 2])) encroaches = true;
        }
        if (!encroaches) {
          indices[n++] = indices[i];
          indices[n++] = indices[i + 1];
          indices[n++] = indices[i + 2];
        }
      }
      indices.length = n;
    }
    for (let i = cover.length - 401; i >= 0; i--) cover[i] += cover[i + 400];
    for (const l of [trunks, leaves, blooms, caps]) {
      for (let i = 0; i < l.count; i++) {
        const x = l.positions[i * 3],
          y = l.positions[i * 3 + 1],
          z = l.positions[i * 3 + 2];
        const c = cell(x, y + 0.36, z);
        const overhead =
          (cover[c] * 4 + cover[c - 1] + cover[c + 1] + cover[c + 20] + cover[c - 20]) * 0.125;
        const shade = (0.68 + 0.32 * Math.exp(-0.12 * overhead)) * (0.58 + 0.42 * ramp(0, 0.48, y));
        for (let j = 0; j < 3; j++) l.colors[4 * i + j] *= shade;
      }
    }
    trunks.finish(trees, root.name + '_trees', 'wood');
    leaves.finish(trees, root.name + '_fronds', 'frond').metadata = { decorative: true };
  }
  for (const mesh of [
    blooms.finish(flowers, root.name + '_bloom', 'tissue'),
    caps.finish(fungi, root.name + '_caps', 'tissue'),
  ]) {
    mesh.metadata = { decorative: true };
    if (glass) lightGrowth(mesh);
  }
  return { trees, flowers, fungi, trunkBases, arbors, lamps };
}

// Mycelial cords are anchored to the soil, independently of the expanding
// shell. Side branches fork off the same points as their parent strand.
function rootFan(parent: TransformNode, seed: string) {
  const layer = new Layer();
  const rand = alea(seed + '/mycelial cords');
  for (let i = 0; i < 33; i++) {
    const a = (tau * (i + rand() * 0.8)) / 33;
    const r = 1.66 + rand() * 2.47;
    const phase = rand() * tau;
    const path = Array.from({ length: 15 }, (_, j) => {
      const t = j / 14;
      const turn = 0.11 * Math.sin(phase + t * 7) + 0.036 * Math.sin(phase + 18 * t);
      return polar(
        zero,
        a + turn,
        0.05 + r * t,
        0.013 + 0.27 * (1 - t) ** 8 + 0.014 * Math.sin(t * 5 + phase) ** 2
      );
    });
    const diameter = 0.046 + rand() * 0.044;
    const color = i % 4 ? '#c6a574' : '#9c774e';
    layer.root(
      path,
      path.map((_, j) => 0.002 + diameter * (1 - j / 14) ** 1.7),
      color,
      5
    );
    for (let j = 3; j < 12; j += 2) {
      const dir = a + (rand() < 0.5 ? 1 : -1) * (0.52 + 0.88 * rand());
      const length = 0.27 + 0.84 * rand();
      const twig = Array.from({ length: 6 }, (_, k) =>
        polar(
          path[j],
          dir + 0.22 * Math.sin(k + j),
          (length * k) / 5,
          ((0.008 - path[j].y) * k) / 5
        )
      );
      layer.root(twig, [0.024, 0.021, 0.015, 0.012, 0.008, 0.001], color, 4);
      layer.root(
        [twig[2], polar(twig[2], dir - 0.76, 0.17), polar(twig[2], dir - 0.95, 0.32)],
        [0.013, 0.009, 0.001],
        '#b89365',
        3
      );
    }
  }
  for (let i = 1; i < layer.positions.length; i += 3)
    layer.positions[i] = Math.max(0, layer.positions[i]);
  const mesh = layer.finish(parent, parent.name + '_fan', 'tissue');
  mesh.metadata = { decorative: true };
  return mesh;
}

// Each buttress starts inside the skin and fans out into fine, grounded
// filaments. Neighbouring fans share a scalloped web at the soil line.
function rhizoids(root: TransformNode, genes: Lineage) {
  const fibers = new Layer();
  const rand = alea(root.name + '/rhizoids');
  const count = genes.lobes * 4;
  const margin = 0.24;
  const step = (tau - 2 * margin) / count;
  const foot = (i: number) => margin + step * (i + 0.14 * Math.sin(i * 13.91));
  const bone = tone(36 + 9 * Math.sin((genes.hue * Math.PI) / 180), 0.24, 0.77);
  for (let i = 0; i < count; i++) {
    const a = foot(i);
    const nearBud = budAngles.some((b) => Math.cos(a - b) > 0.88);
    const reach = nearBud ? 0.51 : 0.68 + rand() * 1.52;
    const height = 0.26 + rand() ** 2 * 0.37;
    const lean = step * (rand() - 0.5) * 0.72;
    const path = Array.from({ length: 9 }, (_, k) => {
      const t = k / 8;
      const y = height * (1 - t) ** 3 + 0.012 * (1 - t);
      return polar(
        zero,
        a + lean * Math.sin(Math.PI * t) + t * t * 0.042,
        wallRadius(y) - 0.023 + reach * (0.34 * t + 0.66 * t ** 3),
        y
      );
    });
    fibers.root(path, [0.002, 0.027, 0.052, 0.064, 0.059, 0.038, 0.024, 0.013, 0.001], bone, 6);
    for (let j = 0; j < 4; j++) {
      const start = path[2 + j];
      const angle = a + (j % 2 ? 1 : -1) * (0.43 + rand());
      const r = nearBud ? 0.36 : 0.38 + rand() * 1.23;
      const strand = Array.from({ length: 6 }, (_, k) => {
        const t = k / 5;
        return polar(
          start,
          angle + 0.26 * Math.sin(k + i),
          t * r,
          (0.009 - start.y) * (1 - (1 - t) ** 3)
        );
      });
      fibers.root(strand, [0.023, 0.029, 0.018, 0.013, 0.006, 0.001], j % 2 ? bone : '#90704e', 4);
    }
    const sag = 0.03 + rand() ** 2 * 0.11;
    for (let k = 0; k <= 10; k++) {
      const t = k / 10;
      const angle = a + (foot(i + 1) - a) * t;
      const arc = Math.sin(Math.PI * t);
      const rise = 0.27 + arc * sag;
      fibers.point(
        polar(zero, angle, 7.75 - 0.12 * arc, 0.015 + sag * arc ** 0.56),
        '#866e56',
        0.61
      );
      fibers.point(polar(zero, angle, 7.68 - 0.075 * arc, 0.126 + arc * sag), bone, 0.91);
      fibers.point(polar(zero, angle, wallRadius(rise) - 0.018, rise), bone);
      if (k) fibers.stitch(fibers.count - 6, 3, false);
    }
  }
  for (let i = 1; i < fibers.positions.length; i += 3)
    fibers.positions[i] = Math.max(0, fibers.positions[i]);
  return fibers.finish(root, root.name, 'tissue');
}

// Sample in latitude for an even silhouette all the way to the pole.
// The lower rings terminate on the same ellipse as the door folds.
function vault(root: TransformNode, g: Lineage) {
  const { equator, polarRadius, archHeight } = domeProfile;
  const skin = new Layer();
  const n = shellSegments;
  const rows = 56;
  const start = Math.asin(-equator / polarRadius);
  const arch = Math.asin((archHeight - equator) / polarRadius);
  for (let k = 0; k <= rows; k++) {
    const theta =
      k < 14
        ? start + (arch - start) * Math.sin((k * Math.PI) / 28)
        : arch + (Math.PI / 2 - arch) * ((k - 14) / (rows - 14));
    const y = Math.max(0, equator + polarRadius * Math.sin(theta));
    const r = wallRadius(y);
    const gap = k >= 14 ? 0 : Math.asin(archWidth(y) / r);
    for (let j = 0; j <= n; j++) {
      const a = gap + ((tau - 2 * gap) * j) / n;
      skin.point(
        polar(zero, a, r, y),
        '#e7dec5',
        1,
        (3 * a) / tau + g.hue / 360,
        y / (equator + polarRadius)
      );
    }
    if (k) skin.stitch(skin.count - 2 * (n + 1), n + 1, false);
  }
  const mesh = skin.finish(root, root.name, 'film');
  const veins = new Membrane(mesh.material as PBRMaterial, true);
  const normals = new Float32Array(skin.positions.length);
  const vertical = (domeProfile.radius / polarRadius) ** 2;
  for (let i = 0; i < skin.positions.length; i += 3)
    v(skin.positions[i], (skin.positions[i + 1] - equator) * vertical, skin.positions[i + 2])
      .normalize()
      .toArray(normals, i);
  mesh.setVerticesData('normal', normals);
  const skirt = rhizoids(root, g);
  return { veins, skirt, growShell: fuseBuds(mesh, true), growRoots: fuseBuds(skirt) };
}
export function portal(parent: TransformNode, angle: number, height = 0) {
  const arch = child(parent, 'aperture');
  arch.rotation.y = angle;
  arch.position.y = height;
  const l = new Layer();
  // The lip follows the wall in depth, including the elevated walkway.
  const archHeight = domeProfile.archHeight * (height ? domeProfile.deckArchScale : 1);
  for (let j = 0; j < 3; j++) {
    const path: Vector3[] = [],
      radii: number[] = [];
    for (let i = 0; i <= 40; i++) {
      const t = (Math.PI * i) / 40;
      const x = (domeProfile.archHalfWidth + j * 0.145) * Math.cos(t);
      const y = (archHeight + j * 0.103) * Math.sin(t);
      const z = Math.sqrt(wallRadius(height + y) ** 2 - x * x);
      path.push(v(x, y, z + 0.09 * Math.sin((Math.PI * j) / 2)));
      radii.push((0.158 - 0.031 * j) * (0.68 + 0.93 * Math.cos(t) ** 4));
    }
    l.vein(path, radii, ['#937456', '#d3bd93', '#af9872'][j], 9);
  }
  for (let i = 1; i < l.positions.length; i += 3) l.positions[i] = Math.max(0, l.positions[i]);
  if (height) {
    const deck = v(0, -0.14, 6.62);
    l.ring(deck, 1.71, '#644933', 24);
    l.ring(deck.add(v(0, 0.13, 0)), 1.65, '#876f50', 24);
    l.stitch(l.count - 48, 24);
    l.lid(deck.add(v(0, 0.13, 0)), '#896d52', 24);
  }
  l.finish(arch, arch.name, 'tissue');
  return arch;
}
export interface BudNeighbor {
  angle: number;
  distance: number;
  growth: number;
  parent?: boolean;
  child?: boolean;
}

export function buildLivingDome(root: TransformNode, genes = lineage(root.name)) {
  const bell = child(root, 'mantle');
  const { veins, skirt, growShell, growRoots } = vault(bell, genes);
  const doors = portal(bell, 0);
  const lock = airlock(doors);
  const brood = budAngles.map((a, i) => {
    const bud = child(bell, 'bud' + i, polar(zero, a, 9.63, 0.11));
    const caps = new Layer();
    for (let j = 0; j < 9; j++)
      mushroom(
        caps,
        polar(zero, a + (Math.PI / 2) * (j % 2 ? 1 : -1), 1.03 + 0.22 * Math.sin(j)),
        0.23 + j * 0.038,
        a + j * 2.4,
        '#ac8050'
      );
    caps.finish(bud, bud.name, 'tissue').metadata = { decorative: true };
    return bud;
  });
  const pods = [-1, 0, 1].map((s, i) => {
    const y = s ? 1.62 : 3.56,
      x = s * 1.53;
    const pod = child(bell, 'pod' + i, v(x, y, Math.sqrt(wallRadius(y) ** 2 - x * x)));
    const l = new Layer();
    bulb(l, v(0, 0.025, 0.09), 0.176, 0.304, '#df9f42', 16);
    // An amber seed suspended inside a split, ridged husk.
    for (let k = 0; k < 9; k++) {
      const a = (tau * k) / 9;
      const path = Array.from({ length: 9 }, (_, j) => {
        const t = j / 8;
        return polar(
          v(0, 0, 0.02 + 0.07 * Math.sin(t * Math.PI)),
          a + 0.53 * t,
          0.212 * Math.sin(t * Math.PI) ** 0.64,
          0.84 * t - 0.42
        );
      });
      l.vein(
        path,
        [0.018, 0.05, 0.061, 0.046, 0.033, 0.036, 0.051, 0.035, 0.008],
        k % 2 ? '#915126' : '#d39649',
        5
      );
    }
    l.finish(pod, pod.name, 'tissue');
    return pod;
  });
  const base = new Layer();
  base.ring(zero, wallRadius(0), '#3a2519', 96);
  base.ring(v(0, 0.11, 0), wallRadius(0.11), '#655839', 96);
  base.stitch(0, 96);
  base.lid(v(0, 0.11, 0), '#69603c', 96);
  const floor = base.finish(bell, root.name + '_floor', 'tissue');
  forestFloor(floor);
  const growSoil = fuseBuds(floor, false, true);
  const fan = rootFan(root, root.name);
  fan.setEnabled(false);
  const grove = child(root, 'grove', v(0, 0.11, 0));
  const forest = buildForest(grove, genes);
  // A fork cut by the airlock can still shade the grove, but cannot
  // provide a continuous climbing route.
  hostTrees.set(
    root,
    forest.arbors
      .filter((tree) => !tree.points.some(clipped))
      .map((tree) => ({
        ...tree,
        branches: tree.branches.filter((branch) => !branch.points.some(clipped)),
      }))
  );
  lightGrove(root, forest.arbors, forest.lamps, [floor, ...grove.getChildMeshes()]);
  function grow(
    progress: number,
    clock: number,
    neighbors: readonly BudNeighbor[] = [],
    linked = false,
    bornFromBud = false
  ) {
    const parent = neighbors.find((n) => n.parent);
    const child = bornFromBud || !!parent;
    if (child) progress = Math.max(progress, budStart);
    const form = domeShape(progress, child);
    veins.growth = progress;
    veins.neck = form.neck;
    const breath = linked ? 0 : 0.006 * veins.health * Math.sin(clock * 1.8);
    bell.scaling.set(form.width, form.height * (1 + breath), form.width);
    const shift = parent ? (parent.distance - budCenter) * (1 - form.travel) : 0;
    const angle = parent?.angle ?? 0;
    bell.position.set(shift * Math.sin(angle), -form.depth, shift * Math.cos(angle));
    // The forest starts after the daughter settles. Keep the outermost
    // plants inside the skin while the floor is still widening.
    grove.setEnabled(progress >= gardenThreshold);
    grove.scaling.set(form.width, form.height, form.width);
    grove.position.y = 0.11 * form.height;
    for (const mesh of [skirt, floor]) mesh.scaling.set(form.foot, 1, form.foot);
    const reach = 0.42 + 0.38 * ramp(0, 0.065, progress) + 0.44 * ramp(0.065, 0.31, progress);
    fan.setEnabled(!child && progress < 0.56);
    fan.scaling.set(
      reach,
      (0.12 + 0.88 * ramp(0, 0.15, progress)) * (1 - ramp(0.43, 0.56, progress)),
      reach
    );
    doors.setEnabled(form.opening > 0.001);
    doors.scaling.setAll(Math.max(0.001, form.opening));
    doors.position.z = wallRadius(0) * (1 - form.opening);
    const ages = budAngles.map((a, i) => {
      let age = Math.min(1, Math.max(0, (progress - 0.64 - i * 0.14) / 0.22));
      for (const n of neighbors) {
        if (Math.cos(a - n.angle) <= 0.65) continue;
        // A daughter takes over the lobe at its original reach. A separate
        // planting retracts the lobe gradually as its crown reaches us.
        if (n.parent || n.child) return 0;
        const clearance = n.distance - budCenter - domeProfile.radius * domeProfile.budScale;
        const reach = domeProfile.radius * domeShape(n.growth, false).width;
        age *= 1 - ramp(0, 2, reach - clearance);
      }
      return age;
    });
    growShell(ages, form.neck, form.opening);
    growSoil(ages);
    growRoots(ages);
    brood.forEach((bud, i) => {
      const size = Math.max(0, (ages[i] - 0.72) / 0.28);
      bud.setEnabled(size > 0.005);
      bud.scaling.setAll(Math.max(0.001, size));
    });
  }
  return { bell, folds: lock.folds, lock, brood, pods, forest, veins, grow, fan, doors };
}
export type LivingModel = ReturnType<typeof buildLivingDome>;
export const models = new WeakMap<TransformNode, LivingModel>();

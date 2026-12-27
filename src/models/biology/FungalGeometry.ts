import { Color3, TransformNode, Vector3 } from '@babylonjs/core';
import alea from 'alea';
import { Layer } from './OrganicLayer';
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
function bulb(layer: Layer, p: Vector3, w: number, h: number, color: string, n = 8) {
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
  for (let k = 0; k <= 4; k++) {
    const t = k / 4,
      w = width * Math.sin(Math.PI * t);
    const mid = polar(p, a, t * r, lift * t + r * 0.33 * Math.sin(t * Math.PI));
    for (const side of [-1, 0, 1])
      l.point(
        polar(mid, a + Math.PI / 2, side * w, side ? 0 : w * 0.48),
        k > 2 ? tip : color,
        0.5 + t * 0.65
      );
    if (k) l.stitch(l.count - 6, 3, false);
  }
}
function mushroom(l: Layer, p: Vector3, size: number, a: number, color: string) {
  const q = polar(p, a, size * 0.18, size * 0.76);
  l.vein(
    [p, polar(p, a + 0.5, size * 0.065, size * 0.44), q],
    [0.115 * size, 0.058 * size, 0.085 * size],
    '#ffcf9e'
  );
  for (const [i, [r, y]] of [
    [0.055, 0],
    [0.38, -0.06],
    [0.32, 0.09],
    [0.17, 0.21],
    [0.002, 0.25],
  ].entries()) {
    l.ring(q.add(v(0, y * size, 0)), r * size, i < 2 ? '#ffab6c' : color, 10);
    if (i) l.stitch(l.count - 20, 10);
  }
}
export function buildBed(root: TransformNode) {
  const mat = new Layer(),
    glow = new Layer(),
    rand = alea(root.name);
  bulb(mat, v(0, 0.16, 0), 1.32, 0.16, '#6c4354', 28);
  for (let i = 0; i < 24; i++) {
    const a = i * 2.4;
    const p = polar(zero, a, 0.25 + rand() * 0.82, 0.21);
    mushroom(mat, p, 0.34 + rand() * 1.04, a, i % 2 ? '#c7639b' : '#844cb7');
    const end = polar(zero, a, 1.6, 0.025);
    glow.vein([p, polar(zero, a - 0.15, 1.2, 0.19), end], [0.07, 0.056, 0.016], '#6bffca');
  }
  mat.finish(root, root.name, 'tissue');
  glow.finish(root, root.name, 'glow');
}
// A bounded generation of pollinated flowers grows between the older plants.
// Each successful seed set replaces this single batch, keeping draw calls fixed.
export function floweringCohort(root: TransformNode, h: Habitat) {
  const rand = alea(root.name + '/cohort/' + h.cycles);
  const l = new Layer();
  for (let i = 0; i < 25; i++) {
    const angle = i * 2.39996;
    const base = polar(zero, angle, 1.6 + rand() * 4.3);
    if (base.z > 0 && Math.abs(base.x) < 1.5) continue;
    const bud = polar(base, angle, 0.26, 0.78 + rand() * 0.74);
    l.vein([base, polar(base, angle + 0.8, 0.12, 0.42), bud], [0.041, 0.03, 0.022], '#74ac62', 4);
    const r = 0.21 + rand() * 0.19;
    for (let j = 0; j < h.petals; j++) {
      const a = angle + (tau * j) / h.petals;
      petal(
        l,
        bud,
        a,
        r,
        r * 0.53,
        0.13,
        tone(h.bloomHue + rand() * 15),
        tone(h.bloomHue + 36, 0.48)
      );
      petal(l, bud, a + 0.2, r * 0.6, r * 0.78, 0.075, tone(h.bloomHue - 36), '#ffeda4');
    }
    bulb(l, bud, 0.082, 0.19, '#ffb662', 6);
  }
  return l.finish(root, root.name + '_cohort', 'tissue');
}
export function buildForest(root: TransformNode, genes: Lineage, glass = false) {
  const rand = alea(root.name + '/grove');
  const trees = child(root, 'canopy'),
    flowers = child(root, 'flowers'),
    fungi = child(root, 'fungi');
  const trunks = new Layer(),
    leaves = new Layer(),
    blooms = new Layer(),
    caps = new Layer();
  const pigment = genes.hue,
    flower = tone(pigment + 115);
  // Reserve a path along local +Z. Taller plants prefer the centre.
  if (!glass)
    for (let i = 0; i < 14; i++) {
      const a = 0.62 + ((tau - 1.24) * (i + rand() * 0.6)) / 14;
      const d = i % 3 ? 4.7 + rand() * 0.9 : 2.25 + rand();
      const base = polar(zero, a, d);
      const h = (7.8 - d * 0.67) * (0.76 + rand() * 0.22);
      const stalk = (t: number) => polar(base, a + t * 2.8, 0.1 * h * t, h * t);
      trunks.vein(
        [base, stalk(0.18), stalk(0.51), stalk(0.77), stalk(1)],
        [0.074 * h, 0.04 * h, 0.028 * h, 0.022 * h, 0.016 * h],
        tone(pigment + 115, 0.43, 0.52),
        8
      );
      for (let j = 0; j < 4; j++) {
        const yaw = a + j * 2.4,
          fork = stalk(0.44 + j * 0.12),
          end = polar(fork, yaw, 0.16 * h, 0.19 * h);
        trunks.vein(
          [fork, polar(fork, yaw, 0.085 * h, 0.04 * h), end],
          [0.021 * h, 0.014 * h, 0.006 * h],
          '#b07d77'
        );
        for (let k = 0; k < 9; k++) {
          const angle = yaw + k * 2.4,
            r = (0.15 + rand() * 0.1) * h;
          petal(
            leaves,
            end,
            angle,
            r,
            (rand() - 0.3) * r,
            0.25 * r,
            tone(148 + rand() * 42, 0.79, 0.56),
            tone(83 + rand() * 65, 0.64, 0.88)
          );
        }
        if (j % 2) {
          const thread = Array.from({ length: 12 }, (_, k) =>
            polar(end, k * 0.81, 0.18 * Math.sin(k * 0.4), (-0.25 * k * h) / 5)
          );
          trunks.vein(
            thread,
            thread.map((_, k) => 0.032 - 0.0018 * k),
            '#59975d'
          );
          for (let k = 1; k < 12; k++)
            petal(leaves, thread[k], k * 2.4, 0.42, -0.24, 0.12, '#458559', '#c1dc64');
        }
      }
    }
  for (let i = 0; i < (glass ? 48 : 102); i++) {
    const a = 2.4 * i,
      p = polar(zero, a, 1.3 + rand() * (glass ? 6.8 : 4.95));
    if (p.z > 0 && Math.abs(p.x) < 1.6) continue;
    const size = 0.45 + rand() * 0.88;
    if (i % 3 === 0) {
      for (let k = 0; k < 3; k++)
        mushroom(
          caps,
          polar(p, k * 2.4, 0.26),
          size * (0.47 + rand() * 0.48),
          k,
          tone(pigment + k * 23)
        );
      continue;
    }
    const bud = polar(p, a, 0.18, size);
    blooms.vein([p, polar(p, a + 0.4, 0.06, size * 0.55), bud], [0.04, 0.023, 0.015], '#63a066', 4);
    for (let k = 0; k < 7; k++) {
      petal(
        blooms,
        p,
        a + k * 2.4,
        0.31 + rand() * 0.27,
        0.15 + rand() * 0.56,
        0.115,
        '#347768',
        '#9bc359'
      );
      petal(
        blooms,
        bud,
        a + (k * tau) / 7,
        0.18 * size,
        (0.06 + rand() * 0.17) * size,
        0.083 * size,
        flower,
        '#ffe3a6'
      );
    }
    bulb(blooms, bud, 0.085, 0.13, '#ffb445', 5);
  }
  if (trunks.count) {
    trunks.finish(trees, root.name + '_trees', 'tissue');
    leaves.finish(trees, root.name + '_fronds', 'tissue');
  }
  blooms.finish(flowers, root.name + '_bloom', 'tissue');
  caps.finish(fungi, root.name + '_caps', 'tissue');
  return { trees, flowers, fungi };
}

// A bell-shaped polyp with an upturned, scalloped mantle. Angular noise is
// periodic so the translucent wall and its branching circulation meet exactly.
function vault(root: TransformNode, g: Lineage, small = false) {
  const skin = new Layer(),
    fibers = new Layer(),
    light = new Layer();
  const hue = g.hue,
    n = g.lobes * (small ? 5 : 10);
  const profile = [
    [7.35, 0.08],
    [7.66, 1.45],
    [8.1, 3.12],
    [8.48, 4.62],
    [8.4, 5.4],
    [9.48, 5.86],
    [9.65, 6.16],
    [9.1, 6.63],
    [8, 7.33],
    [6.7, 8.06],
    [5.33, 8.63],
    [3.52, 9.34],
    [2, 9.89],
    [0.86, 10.46],
    [0.35, 10.55],
  ];
  function point(a: number, k: number) {
    const [r, y] = profile[k];
    const curl = Math.sin(a * g.lobes + k * 0.23);
    const swell = Math.sin(a * 3 + 0.8) * 0.048 + Math.sin(a * 5 - 0.67) * 0.024;
    const edge = Math.exp(-(((k - 6) / 2.6) ** 2));
    const t = k / (profile.length - 1);
    return polar(
      v(t * t * 0.85, 0, -t * 0.34),
      a,
      r * (1 + swell + curl * (0.018 + 0.032 * edge)),
      y + edge * (curl * 0.32 + 0.43 * Math.sin(2 * a + 0.37)) + t * 0.21 * Math.sin(a * 3)
    );
  }
  const seam = small ? 0 : 0.19;
  for (let k = 0; k < profile.length; k++) {
    const l = k >= 5 && k <= 7 ? fibers : skin;
    const skip = k < 3 ? seam : 0;
    for (let j = 0; j <= n; j++) {
      const a = skip + ((tau - 2 * skip) * j) / n;
      l.point(
        point(a, k),
        k === 5 ? '#ffae86' : k === 6 ? tone(hue + 32, 0.56) : tone(hue, 0.5),
        0.88 + 0.1 * Math.cos(a * g.lobes)
      );
    }
    if (k) l.stitch(l.count - 2 * (n + 1), n + 1, false);
    if (k === 4 || k === 7) {
      const next = k === 4 ? fibers : skin;
      for (let j = 0; j <= n; j++) next.point(point((tau * j) / n, k), tone(hue, 0.54));
    }
  }
  const rand = alea(root.name);
  const rib = tone(hue + 45, 0.44, 0.91);
  for (let i = 0; i < g.lobes; i++) {
    const a = ((i + 0.5) * tau) / g.lobes;
    const meridian = profile.map((_, k) => point(a + 0.07 * Math.sin(k * 0.64), k));
    fibers.vein(
      meridian,
      profile.map((_, k) => 0.058 + 0.23 * Math.exp(-k * 0.71) + 0.045 * Math.sin(k * 0.53) ** 2),
      rib,
      7
    );
    if (!small)
      for (const side of [-1, 1]) {
        const base = meridian[0],
          fork = polar(base, a + side * 0.52, 1.14, 0.02);
        fibers.vein(
          [meridian[2], meridian[1], fork, polar(fork, a + side * 0.86, 1.11, -0.025)],
          [0.14, 0.22, 0.14, 0.015],
          rib,
          7
        );
        for (const start of [1, 3, 7, 9]) {
          const path = [meridian[start]];
          for (let j = 1; j <= 4; j++) {
            const k = start + j;
            path.push(
              point(
                a + 0.07 * Math.sin(k * 0.64) + (side * (j * 0.14 + rand() * 0.09) * tau) / g.lobes,
                k
              )
            );
          }
          light.vein(path, [0.056, 0.04, 0.029, 0.019, 0.006], tone(hue + 15, 0.54, 1), 4);
          fibers.vein(
            [path[1], point(a + side * 0.11, start + 2), path[3]],
            [0.026, 0.018, 0.005],
            rib,
            4
          );
        }
      }
  }
  // Pale lamellae below the lip and hanging chains of luminescent beads.
  for (let j = 0; j < n; j++) {
    const a = (tau * j) / n,
      q = point(a, 6);
    const mid = Vector3.Lerp(point(a, 4), q, 0.6).add(v(0, -0.2 - rand() * 0.37, 0));
    fibers.vein([point(a, 4), mid, q], [0.074, 0.105, 0.061], j % 2 ? '#ffbb8c' : '#ef7f75', 5);
    if (j % 3 === 1) {
      const tip = q.add(v(0.23 * Math.sin(a * 7), -0.36 - rand() * 1.68, 0.16 * Math.cos(a * 9)));
      light.vein([q, Vector3.Lerp(q, tip, 0.55), tip], [0.072, 0.025, 0.037], '#ffe1af', 5);
      bulb(light, tip, 0.111, 0.186, '#ffbf68', 6);
    }
  }
  // Fine radial lace between the primary vessels, with raised spore blisters.
  if (!small)
    for (let i = 0; i < g.lobes; i++) {
      const a = ((i + 0.5) * tau) / g.lobes;
      for (let j = 0; j < 4; j++) {
        const k = 7 + j,
          start = point(a + 0.07 * Math.sin(k * 0.64), k);
        const end = point(a + (tau / g.lobes) * 0.48, k + 1);
        const fork = Vector3.Lerp(start, end, 0.56).add(v(0.06, 0.14, 0.06));
        fibers.vein([start, fork, end], [0.055, 0.041, 0.012], rib, 4);
        light.vein([fork, point(a + (tau / g.lobes) * 0.35, k + 2)], [0.034, 0.007], '#96f7d0', 3);
        bulb(fibers, fork, 0.07 + rand() * 0.075, 0.065 + rand() * 0.13, rib, 6);
      }
      const root = point(a, 0);
      for (let j = 0; j < 5; j++) {
        const side = j % 2 ? 1 : -1;
        const heel = polar(root, a + side * rand(), 0.5 + rand() * 0.78, 0.16);
        const fork = polar(heel, a + side * rand() * 1.6, 0.44 + rand() * 0.63, -0.1);
        const tip = polar(fork, a + side * 1.31, 0.63 + rand() * 0.58, -0.017);
        const stain = tone(hue + rand() * 39, 0.45, 0.78);
        fibers.vein([point(a, 1), heel, fork, tip], [0.095, 0.12, 0.05, 0.014], stain, 5);
        light.vein([fork, polar(fork, a - side * 0.52, 0.73, -0.01)], [0.052, 0.012], '#9ef8cd', 4);
      }
    }
  const crown = v(0.85, 10.4, -0.34);
  for (let k = 0; k < g.lobes; k++)
    petal(
      fibers,
      crown,
      (k * tau) / g.lobes,
      0.67,
      0.55 + rand() * 0.64,
      0.21,
      rib,
      tone(hue + 28)
    );
  bulb(light, crown, 0.47, 0.62, '#ffe499');
  // Ground every root on the local support plane, including young scales.
  for (const layer of [skin, fibers, light])
    for (let i = 1; i < layer.positions.length; i += 3)
      layer.positions[i] = Math.max(0, layer.positions[i]);
  skin.finish(root, root.name, 'film');
  fibers.finish(root, root.name, 'tissue');
  light.finish(root, root.name, 'glow');
}
export function portal(parent: TransformNode, angle: number, height = 0) {
  const arch = child(parent, 'aperture');
  arch.rotation.y = angle;
  arch.position.y = height;
  const l = new Layer();
  for (let k = 0; k < 3; k++) {
    const path: Vector3[] = [];
    for (let j = 0; j <= 22; j++) {
      const t = (Math.PI * j) / 22;
      path.push(
        v((1.51 + 0.14 * k) * Math.cos(t), 3.3 * Math.sin(t), 7.48 + 0.47 * k + 0.44 * Math.sin(t))
      );
    }
    l.vein(
      path,
      path.map((_, i) => 0.119 + 0.07 * Math.cos(i * 0.28) ** 2),
      k === 1 ? '#ffad7d' : '#8fdfcc',
      7
    );
  }
  for (let i = 1; i < l.positions.length; i += 3) l.positions[i] = Math.max(0, l.positions[i]);
  if (height) {
    const deck = v(0, -0.14, 6.62);
    l.ring(deck, 1.71, '#584760', 18);
    l.ring(deck.add(v(0, 0.13, 0)), 1.65, '#906786', 18);
    l.stitch(l.count - 36, 18);
    l.lid(deck.add(v(0, 0.13, 0)), '#986d72', 18);
  }
  l.finish(arch, arch.name, 'glow');
  return arch;
}
export function buildLivingDome(root: TransformNode, genes = lineage(root.name)) {
  const bell = child(root, 'mantle');
  vault(bell, genes);
  const doors = portal(bell, 0);
  const folds = [-1, 1].map((s) => {
    const l = new Layer();
    for (let j = 0; j <= 12; j++) {
      const a = (j * Math.PI) / 24;
      l.point(v(0, 3.23 * Math.sin(a), 7.73), '#7adfdc');
      l.point(v(s * 1.53 * Math.cos(a), 3.23 * Math.sin(a), 7.82 + 0.26 * Math.sin(a)), '#a46599');
      if (j) l.stitch(l.count - 4, 2, false);
    }
    const mesh = l.finish(doors, doors.name + s, 'film');
    if (mesh.material) mesh.material.alpha = 0.72;
    return mesh;
  });
  const brood = [-1, 1].map((s) => {
    const bud = child(root, 'bud' + s, v(s * 7.15, 0, -4.6));
    vault(bud, genes, true);
    bud.scaling.setAll(0.29);
    return bud;
  });
  const pods = [-1, 0, 1].map((s, i) => {
    const pod = child(bell, 'pod' + i, v(s * 2.31, s ? 2.28 : 4.28, s ? 7.89 : 8.82));
    const l = new Layer();
    bulb(l, zero, 0.37, 0.59, '#ffbb32', 12);
    for (let j = 0; j < 7; j++)
      petal(l, v(0, -0.52, 0), (tau * j) / 7, 0.46, 0.8, 0.115, '#e46461', '#fff6ab');
    l.finish(pod, pod.name, 'gold');
    return pod;
  });
  const base = new Layer();
  // Umbilical cords run from the mantle to the ripening pods.
  const cords = new Layer();
  for (const s of [-1, 1]) {
    const start = v(s * 3.25, 5.24, 7.64);
    const end = v(s * 2.31, 2.28, 7.89);
    cords.vein(
      [start, v(s * 2.4, 4.51, 8.07), v(s * 2.13, 3.44, 8.1), end],
      [0.12, 0.09, 0.056, 0.091],
      '#b5efd6',
      6
    );
  }
  cords.vein(
    [v(0.12, 5.29, 8.48), v(-0.06, 4.83, 8.6), v(0, 4.28, 8.82)],
    [0.1, 0.06, 0.09],
    '#b5efd6',
    6
  );
  cords.finish(bell, root.name + '_cords', 'tissue');
  base.ring(v(0, 0, 0), 7.78, '#4b3035', 64);
  base.ring(v(0, 0.11, 0), 7.48, '#674348', 64);
  base.stitch(0, 64);
  base.lid(v(0, 0.11, 0), '#496548', 64);
  base.finish(bell, root.name + '_floor', 'tissue');
  const grove = child(root, 'grove', v(0, 0.11, 0));
  const forest = buildForest(grove, genes);
  return { bell, folds, brood, pods, forest };
}
export type LivingModel = ReturnType<typeof buildLivingDome>;
export const models = new WeakMap<TransformNode, LivingModel>();

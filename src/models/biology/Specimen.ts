import { Color3, PBRMaterial, TransformNode, Vector3 } from '@babylonjs/core';
import alea from 'alea';
import { ramp } from './DomeProfile';
import type { FlowerGenes } from './FlowerGenes';
import { Layer } from './OrganicLayer';

const tau = Math.PI * 2;
const turn = 2.399963;
const hue = (h: number, s: number, v: number) =>
  Color3.FromHSV((h + 720) % 360, s, v).toHexString();
const radial = (p: Vector3, a: number, r: number, y: number) =>
  new Vector3(p.x + r * Math.sin(a), p.y + y, p.z + r * Math.cos(a));

// Local axes keep the veins, stamens and seed head attached as a flower
// tilts towards the light. The plant is one mesh at every stage.
export function buildSpecimen(root: TransformNode, genes: FlowerGenes, age: number): TransformNode {
  const node = new TransformNode(root.name + '_specimen_' + genes.key, root.getScene());
  node.parent = root;
  const layer = new Layer();
  const random = alea(String(genes.shapeSeed));
  const phase = random() * tau,
    bias = random() - 0.5;
  const { petals, curl, form } = genes;
  const vine = form === 'vine',
    fan = form === 'fan';
  const ground = Vector3.Zero();
  const stem = hue(86 + 18 * bias, 0.51, 0.42);
  const leafHue = 108 + 32 * bias + 9 * Math.cos(genes.hue / 57);
  const height = 0.105 + (fan ? 1.13 : 1.24) * ramp(0, 0.67, age);
  const width = 0.012 + 0.018 * ramp(0.02, 0.54, age);
  const ripe = ramp(0.84, 1, age);

  function bead(p: Vector3, r: number, h: number, color: string, n = 6) {
    // Pollen and seeds only need two rings. Cap the ends without
    // generating duplicate zero-radius rings at both poles.
    if (n <= 6) {
      const start = layer.count;
      layer.ring(radial(p, 0, 0, -h * 0.39), r * 0.95, color, n, 0.55);
      layer.ring(radial(p, 0, 0, h * 0.44), r * 0.91, color, n, 1.08);
      layer.stitch(start, n);
      layer.lid(radial(p, 0, 0, h), color, n);
      layer.underside(start, n, radial(p, 0, 0, -h), color);
      return;
    }
    for (let i = 0; i <= 4; i++) {
      const a = Math.PI * (i / 4 - 0.5);
      layer.ring(radial(p, 0, 0, h * Math.sin(a)), r * Math.cos(a), color, n, 0.49 + i * 0.19);
      if (i) layer.stitch(layer.count - 2 * n, n);
    }
  }

  function leaf(origin: Vector3, a: number, length: number, pitch: number, scale: number) {
    if (length < 0.008) return;
    const twist = Math.sin(a + phase) * (0.18 + 0.39 * curl);
    const ridge: Vector3[] = [];
    for (let j = 0; j <= 8; j++) {
      const t = j / 8;
      const arch = Math.sin(Math.PI * t);
      const angle = a + twist * t;
      const mid = radial(
        origin,
        angle,
        length * t * Math.cos(pitch),
        length * (pitch * t + 0.24 * arch - 0.18 * t * t)
      );
      ridge.push(mid);
      const w = length * scale * arch ** 0.76 * (1 + 0.16 * Math.sin(7 * t + phase));
      for (let k = -2; k <= 2; k++) {
        const u = k / 2;
        const vein = Math.abs(u);
        const p = radial(
          mid,
          angle + Math.PI / 2,
          w * u,
          w * (u * twist * (2 * t - 1) - 0.34 * vein + 0.14 * u * Math.sin(17 * t + a))
        );
        layer.point(
          p,
          hue(leafHue - 22 * t + 9 * u, 0.53 + 0.1 * vein, 0.45 + 0.29 * t - 0.13 * vein),
          0.65 + 0.32 * t
        );
      }
      if (j) layer.stitch(layer.count - 10, 5, false);
    }
    layer.vein(
      ridge,
      ridge.map((_, i) => length * (0.012 - 0.00136 * i)),
      '#a2bf68',
      3
    );
  }

  function blossom(center: Vector3, az: number, r: number, stage: number, main = false) {
    const opening = ramp(0.53, 0.81, stage);
    const size = r * ramp(0.4, 0.62, stage);
    if (size < 0.016) {
      bead(center, 0.012, 0.027, hue(leafHue - 14, 0.53, 0.63));
      return;
    }
    const tilt = (main ? 0.77 : 0.91) * (0.44 + 0.56 * opening);
    const axis = new Vector3(
      Math.sin(az) * Math.sin(tilt),
      Math.cos(tilt),
      Math.cos(az) * Math.sin(tilt)
    );
    const right = new Vector3(Math.cos(az), 0, -Math.sin(az));
    const forward = Vector3.Cross(right, axis);
    const at = (a: number, d: number, h: number) =>
      center
        .add(right.scale(size * Math.sin(a) * d))
        .addInPlace(forward.scale(size * Math.cos(a) * d))
        .addInPlace(axis.scale(size * h));
    const pigment = genes.hue + Math.sin(az + phase) * 8;
    for (let i = 0; i < petals; i++) {
      const a = phase + (tau * i) / petals;
      const spread = ramp(0.52 + 0.05 * Math.sin(a * 3), 0.82, stage);
      const length = 0.9 + 0.12 * Math.sin(i * 3.7 + phase);
      const w = Math.min(0.46, 2.24 / petals);
      const ribbon: Vector3[] = [];
      for (let j = 0; j <= 8; j++) {
        const t = j / 8;
        const arch = Math.sin(t * Math.PI);
        const angle = a + curl * 0.43 * t + 0.08 * Math.sin(a * 2 + t);
        const dist = 0.034 + length * t * (spread + 0.14) + 0.14 * arch * (1 - spread);
        const rise =
          0.82 * (1 - spread) * t +
          spread *
            (0.31 * arch + t * (0.21 + 0.13 * Math.cos(i + phase)) - 0.47 * curl * t * t * t) -
          ripe * 0.13 * t;
        const breadth =
          w * (0.54 + 0.46 * t) * arch ** (0.45 + 0.46 * curl) * (0.49 + 0.51 * spread);
        const mid = at(angle, dist, rise);
        ribbon.push(mid);
        for (let side = -2; side <= 2; side++) {
          const u = side / 2;
          const folded =
            u * u * (0.27 + 0.23 * curl + 0.13 * Math.sin(16 * t + 3 * a)) +
            u * 0.15 * Math.cos(a * 4 + t * 3);
          const point = at(angle, dist, rise + folded * breadth)
            .addInPlace(right.scale(Math.cos(angle) * breadth * u * size))
            .subtractInPlace(forward.scale(Math.sin(angle) * breadth * u * size));
          const edge = Math.abs(u);
          const tint = hue(
            pigment + 10 * Math.sin(i + phase) + 24 * (t - 0.5),
            0.84 - 0.24 * t - 0.19 * edge,
            0.51 + 0.48 * ramp(0.04, 0.65, t)
          );
          layer.point(
            point,
            tint,
            (0.7 + 0.39 * t) * (1 + 0.24 * edge + 0.085 * Math.sin(t * 14 + u * 4))
          );
        }
        if (j) layer.stitch(layer.count - 10, 5, false);
      }
      if (main)
        layer.vein(
          ribbon,
          ribbon.map((_, j) => size * (0.014 - j * 0.0016)),
          hue(pigment + 24, 0.49, 0.91),
          3
        );
      if (i % 2 === 0) {
        const calyx = at(a, 0.18, -0.09);
        layer.vein(
          [center, calyx, at(a + 0.085, 0.36, 0.11 * (1 - spread) - 0.21 * spread)],
          [0.072 * size, 0.056 * size, 0.002 * size],
          stem,
          4
        );
      }
    }
    const head = at(0, 0, 0.055 + ripe * 0.16);
    bead(
      head,
      size * (0.153 + ripe * 0.068),
      size * (0.141 + ripe * 0.088),
      ripe > 0.6 ? '#743a29' : '#dc862f',
      10
    );
    if (opening < 0.06) return;
    for (let i = 0; i < (main ? 17 : 9); i++) {
      const a = i * turn + phase;
      const base = at(a, 0.104, 0.063);
      const tip = at(
        a,
        0.14 + 0.092 * Math.sin(i * 0.2) ** 2,
        0.08 + opening * (0.16 + 0.085 * Math.sin(i * 4))
      );
      layer.vein(
        [base, at(a + 0.21, 0.171, 0.135), tip],
        [0.011 * size, 0.009 * size, 0.006 * size],
        '#ffdaa2',
        3
      );
      bead(tip, 0.025 * size, 0.039 * size, '#ffc654', 5);
    }
    if (ripe > 0) {
      const count = main ? 23 : 11;
      for (let i = 0; i < count; i++) {
        const t = (i + 0.5) / count;
        const seed = at(
          i * turn + phase,
          0.195 * Math.sqrt(t),
          0.19 + ripe * 0.154 + 0.11 * Math.sqrt(1 - t)
        );
        bead(seed, 0.049 * size * ripe, 0.071 * size * ripe, i % 3 ? '#f2c36e' : '#d08742', 6);
      }
    }
  }

  const curve = (t: number) => {
    const radius = (vine ? 0.145 : 0.064) * Math.sin(Math.PI * t * 0.87) * ramp(0, 0.45, age);
    return radial(ground, phase + t * (vine ? 10 + curl * 6 : 2.7), radius, height * t);
  };
  const spine = Array.from({ length: 25 }, (_, i) => curve(i / 24));
  layer.vein(
    spine,
    spine.map((_, i) => width * (1.12 - (0.83 * i) / 24)),
    stem,
    8
  );
  for (let i = 0; i < 13; i++) {
    const t = i / 12;
    const growth =
      i < 2 ? 0.27 + 0.73 * ramp(0, 0.3, age) : ramp(0.02 + 0.28 * t, 0.31 + 0.25 * t, age);
    const length = growth * (0.23 + 0.21 * Math.sin(t * Math.PI)) * (fan ? 1.12 : vine ? 0.76 : 1);
    leaf(
      spine[2 + Math.floor(t * 18)],
      phase + i * turn,
      length,
      0.31 + 0.24 * Math.cos(i * 3.24) + 0.39 * t,
      fan ? 0.17 : vine ? 0.39 : 0.254
    );
  }
  for (let i = 0; i < (fan ? 4 : 3); i++) {
    const t = i / 3;
    const reach = ramp(0.16 + 0.08 * t, 0.59 + 0.06 * t, age);
    if (reach < 0.005) continue;
    const origin = spine[fan ? 3 + i : 9 + 4 * i];
    const yaw = fan ? (i % 2 ? 1 : -1) * Math.PI * 0.5 + phase * 0.02 : phase + i * turn;
    const span = fan ? (i < 2 ? 0.4 : 0.239) : vine ? 0.31 : 0.207;
    const arm = Array.from({ length: 10 }, (_, k) => {
      const u = k / 9;
      const run = span * reach * (1 - (1 - u) ** 1.73);
      const rise = reach * (fan ? 0.69 + 0.34 * t : 0.31 - 0.15 * t) * (u * 0.85 + 0.15 * u * u);
      return radial(origin, yaw + 0.17 * Math.sin(3 * u + phase), run, rise);
    });
    layer.vein(
      arm,
      arm.map((_, j) => width * (0.63 - 0.043 * j)),
      stem,
      6
    );
    for (let j = 0; j < 3; j++)
      leaf(arm[2 + j * 2], yaw + (j % 2 ? -1 : 1) * 1.42, reach * (0.21 - 0.037 * j), 0.48, 0.245);
    if (vine) {
      const tendril = Array.from({ length: 19 }, (_, j) => {
        const u = j / 18;
        return radial(
          arm[6],
          yaw + u * 11,
          0.086 * reach * Math.sin(u * Math.PI * 0.77),
          -0.39 * reach * u
        );
      });
      layer.vein(
        tendril,
        tendril.map((_, j) => 0.009 * reach * (1 - j / 20)),
        stem,
        4
      );
    }
    blossom(arm[9], yaw * 0.68, 0.165 + 0.023 * Math.sin(i + phase), age - 0.029 * i - 0.04);
  }
  blossom(spine[24], bias * 1.28, 0.291 + 0.035 * curl, age, true);
  // The widest genotype still fits its pocket beside the walking surface.
  for (let i = 0; i < layer.positions.length; i += 3) {
    const p = layer.positions,
      radius = Math.hypot(p[i], p[i + 2]);
    const scale = Math.min(genes.size, 0.842 / (radius || 1));
    p[i] *= scale;
    p[i + 1] = Math.max(0, p[i + 1] * genes.size);
    p[i + 2] *= scale;
  }
  const mesh = layer.finish(node, node.name + '_flower', 'tissue');
  mesh.metadata = { decorative: true, speciesKey: genes.key };
  mesh.isPickable = mesh.checkCollisions = false;
  mesh.receiveShadows = true;
  const material = mesh.material;
  if (material instanceof PBRMaterial) {
    material.roughness = 0.71;
    material.specularIntensity = 0.48;
  }
  mesh.onDisposeObservable.addOnce(() => material?.dispose(false, false));
  return node;
}

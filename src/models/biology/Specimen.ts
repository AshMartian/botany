import { bendTrunk, treeLimb } from './TreeLimb';
import { lightGrowth } from './GroveLight';
import { PlantPigments } from './PlantPigments';
import { hostTrees, vineTip, type Arbor, type Runner } from './ClimbingVines';
import { Color3, PBRMaterial, TransformNode, Vector3 } from '@babylonjs/core';
import alea from 'alea';
import { ramp } from './DomeProfile';
import { kindOf, originKinds, wildPlant, type FlowerGenes } from './FlowerGenes';
import { specimenHeight, trainCrown, type GrowingRoom } from './PlantSpace';
export { specimenHeight } from './PlantSpace';
import { Layer } from './OrganicLayer';

const tau = Math.PI * 2;
const turn = 2.399963;
const hue = (h: number, s: number, v: number) =>
  Color3.FromHSV((h + 720) % 360, s, v).toHexString();
const radial = (p: Vector3, a: number, r: number, y: number) =>
  new Vector3(p.x + r * Math.sin(a), p.y + y, p.z + r * Math.cos(a));

// One mesh per specimen. Close and distant meshes use the same axes and
// growth curves, so changing detail never rerolls a limb or a flower.
export function buildSpecimen(
  root: TransformNode,
  genes: FlowerGenes,
  age: number,
  distant = false,
  room?: GrowingRoom,
  runner?: Runner,
  ripeness = 0,
  woodland = false
): TransformNode {
  const { layer, paint, lowDetail, arbors } = growSpecimen(genes, age, {
    distant,
    room,
    runner,
    ripeness,
    woodland,
  });
  const node = new TransformNode(root.name + '_specimen_' + genes.key, root.getScene());
  node.parent = root;
  if (arbors.length) hostTrees.set(node, arbors);
  const mesh = layer.finish(node, node.name + '_flower', 'tissue');
  mesh.metadata = { decorative: true, speciesKey: genes.key, climbing: runner?.kind };
  mesh.isPickable = mesh.checkCollisions = false;
  mesh.receiveShadows = true;
  lightGrowth(mesh, !lowDetail);
  const material = mesh.material;
  if (material instanceof PBRMaterial) {
    paint?.apply(mesh, material);
    material.roughness = genes.pioneer === 'moss' ? 0.94 : 0.71;
    material.specularIntensity = genes.pioneer === 'moss' ? 0.18 : 0.48;
  }
  mesh.onDisposeObservable.addOnce(() => material?.dispose(false, false));
  return node;
}

// Trays share the specimen renderer but batch the resulting vertex data.
// The shape seed stays fixed as the stalk unfolds and across save reloads.
export function soySpecimen(age: number, variant: number) {
  const genes: FlowerGenes = {
    ...wildPlant('soy', variant, 'flower'),
    form: 'spire',
    size: 1,
    curl: 0.32,
    hue: 82,
  };
  return growSpecimen(genes, age, { soy: true, distant: true }).layer.vertexData();
}

function growSpecimen(
  genes: FlowerGenes,
  age: number,
  {
    distant,
    room,
    runner,
    ripeness = 0,
    woodland,
    soy,
  }: {
    distant: boolean;
    room?: GrowingRoom;
    runner?: Runner;
    ripeness?: number;
    woodland?: boolean;
    soy?: boolean;
  }
) {
  const lowDetail = distant || age < 0.22;
  const layer = new Layer();
  const paint = genes.art && new PlantPigments(layer, genes.art);
  const random = alea(String(genes.shapeSeed));
  const phase = random() * tau,
    bias = random() - 0.5;
  const { petals, curl, form } = genes;
  const kind = kindOf(genes);
  const ancestry = originKinds(genes);
  const woody = ancestry.includes('tree'),
    twining = ancestry.includes('vine'),
    capped = ancestry.includes('mushroom'),
    flowering = ancestry.includes('flower');
  const vine = kind === 'vine' || (form === 'vine' && !twining),
    fan = form === 'fan' && kind !== 'vine';
  const ground = Vector3.Zero();
  const stem = woody ? hue(27 + 16 * bias, 0.55, 0.51) : hue(86 + 18 * bias, 0.51, 0.42);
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

  // Hang a ripe cluster from a real node. The stalk and the fruit share
  // the specimen draw, and keep their attachment as branches are trained.
  function fruit(at: Vector3, a: number, scale: number) {
    if (!(ripeness > 0) || scale < 0.03) return;
    const stage = Math.min(1, ripeness);
    const r = scale * (0.043 + 0.054 * Math.sqrt(stage));
    const tint = 78 + (16 + 18 * Math.sin(phase + a) - 78) * stage;
    const origin = radial(at, a, r * 0.43, -r * 0.69);
    layer.vein([at, origin], [r * 0.11, r * 0.077], stem, 4);
    for (let i = 0; i < (lowDetail ? 1 : 3); i++) {
      const angle = a + i * turn;
      const end = radial(origin, angle, r * (lowDetail ? 0.24 : 0.88), -r * (0.8 + 0.51 * i));
      layer.vein([origin, end], [r * 0.089, r * 0.052], stem, 3);
      const start = layer.count;
      const size = r * (lowDetail ? 1.05 : 0.68 + 0.08 * Math.sin(a + i));
      bead(
        end,
        size,
        size * (1.09 + curl * 0.25),
        hue(tint + 4 * Math.sin(angle), 0.52 + stage * 0.31, 0.59 + 0.37 * stage),
        lowDetail ? 5 : 8
      );
      paint?.seed(start);
    }
  }

  // Offsetting small hummocks keeps the silhouette low. Short, softly
  // shaded shoots catch the light between longer, amber-tipped capsules.
  function moss() {
    const spread = 0.12 + 0.88 * ramp(0, 0.84, age);
    const pigment = 87 + 12 * Math.sin(phase) + 7 * Math.cos(genes.hue / 57);
    const sides = lowDetail ? 5 : 11,
      rows = lowDetail ? 2 : 4;
    for (let i = 0; i < 11; i++) {
      const a = phase + i * turn;
      const width = spread * (i === 0 ? 0.162 : 0.102 + 0.024 * Math.cos(a * 4));
      const p = radial(ground, a, spread * 0.214 * Math.sqrt(i / 10), 0);
      const h = spread * (0.124 - (0.051 * i) / 10 + 0.011 * Math.sin(a * 3));
      const base = layer.count;
      for (let j = 0; j <= rows; j++) {
        const t = j / rows;
        const r = width * Math.cos(t * 1.57);
        const color = hue(
          pigment + 11 * Math.sin(a) - t * 11,
          0.53 + 0.12 * Math.sin(a * 3),
          0.37 + 0.31 * t
        );
        const first = layer.count;
        for (let k = 0; k < sides; k++) {
          const yaw = (k * tau) / sides;
          const mottling = Math.sin(yaw * 3 + a + j * 0.7) * Math.cos(i + 5 * yaw);
          const q = radial(
            p,
            yaw,
            r * (1 + 0.076 * mottling),
            h * Math.sin(t * 1.57) * (1 + 0.051 * mottling)
          );
          layer.point(q, color, (0.34 + t * 0.72) * (1 + 0.21 * mottling), k / sides, t);
        }
        layer.wrap(first);
        if (j) layer.stitch(first - sides - 1, sides + 1, false);
      }
      if (!lowDetail) layer.fibreFinish(base, 'moss');
      paint?.blade(base, 'leaf', rows, sides / 2);
      if (!lowDetail) {
        const start = layer.count;
        const shoots = petals * 4 + 39;
        for (let k = 0; k < shoots; k++) {
          const yaw = a + k * turn;
          const t = Math.sqrt((k + 0.2) / shoots);
          const foot = radial(p, yaw, t * width, h * Math.sqrt(1 - t * t) * 0.91);
          const reach = spread * (0.015 + 0.009 * Math.cos(i + k) ** 2);
          const tip = radial(foot, yaw, reach * 0.51, reach);
          const color = hue(pigment + Math.sin(yaw) * 9, 0.63, 0.65 + 0.14 * Math.cos(k));
          const n = layer.point(radial(foot, yaw + Math.PI / 2, reach * 0.17, 0), color, 0.54);
          layer.point(radial(foot, yaw - Math.PI / 2, reach * 0.17, 0), color, 0.68);
          layer.point(tip, color, 1.18);
          layer.indices.push(n, n + 1, n + 2);
        }
        paint?.blade(start, 'leaf', shoots - 1, 1);
      }
      const open = ramp(0.49 + 0.016 * i, 0.78 + 0.016 * i, age);
      if (open > 0.04 && i % 2 === 0 && (!lowDetail || i <= 2)) {
        const tip = radial(p, a, 0.023 * open, h + (0.071 + 0.012 * Math.cos(a)) * open);
        const base = radial(p, a, 0, 0.88 * h);
        layer.vein([base, tip], [0.0038 * open, 0.0029 * open], '#a67935', 3);
        const start = layer.count;
        bead(tip, 0.007 * open, 0.013 * open, '#d3a74b', 4);
        paint?.seed(start);
      }
    }
  }

  function leaf(
    origin: Vector3,
    a: number,
    length: number,
    pitch: number,
    scale: number,
    accent = false
  ) {
    if (length < 0.008) return;
    const twist = Math.sin(a + phase) * (0.18 + 0.39 * curl);
    const first = layer.count;
    const ridge: Vector3[] = [];
    const steps = lowDetail ? 3 : accent ? 6 : 8;
    const across = lowDetail || accent ? 1 : 2;
    for (let j = 0; j <= steps; j++) {
      const t = j / steps;
      const arch = Math.sin(Math.PI * t);
      const angle = a + twist * t;
      const mid = radial(
        origin,
        angle,
        length * t * Math.cos(pitch),
        length * (pitch * t + 0.24 * arch - 0.18 * t * t)
      );
      ridge.push(mid);
      const w =
        length * scale * arch ** (accent ? 1.26 : 0.76) * (1 + 0.16 * Math.sin(7 * t + phase));
      for (let k = -across; k <= across; k++) {
        const u = k / across;
        const vein = Math.abs(u);
        const p = radial(
          mid,
          angle + Math.PI / 2,
          w * u,
          w * (u * twist * (2 * t - 1) - 0.34 * vein + 0.14 * u * Math.sin(17 * t + a))
        );
        layer.point(
          p,
          hue(
            (accent ? genes.hue + 14 * Math.sin(4 * a + phase) : leafHue) - 22 * t + 9 * u,
            0.53 + 0.1 * vein,
            (accent ? 0.52 : 0.44) + 0.29 * t - 0.13 * vein
          ),
          0.53 + 0.43 * t - 0.09 * Math.cos(a * 3)
        );
      }
      if (j) layer.stitch(layer.count - 2 * (2 * across + 1), 2 * across + 1, false);
    }
    paint?.blade(first, 'leaf', steps, across);
    if (!lowDetail && !accent)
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
      const first = layer.count;
      const ribbon: Vector3[] = [];
      const steps = lowDetail ? 3 : 8;
      const across = lowDetail ? 1 : 2;
      for (let j = 0; j <= steps; j++) {
        const t = j / steps;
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
        for (let side = -across; side <= across; side++) {
          const u = side / across;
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
        if (j) layer.stitch(layer.count - 2 * (2 * across + 1), 2 * across + 1, false);
      }
      paint?.blade(first, 'flower', steps, across);
      if (main && !lowDetail)
        layer.vein(
          ribbon,
          ribbon.map((_, j) => size * (0.014 - j * 0.0016)),
          hue(pigment + 24, 0.49, 0.91),
          3
        );
      if (!lowDetail && i % 2 === 0) {
        const calyx = at(a, 0.18, -0.09);
        layer.vein(
          [center, calyx, at(a + 0.085, 0.36, 0.11 * (1 - spread) - 0.21 * spread)],
          [0.072 * size, 0.056 * size, 0.002 * size],
          stem,
          4
        );
      }
    }
    const headStart = layer.count;
    const head = at(0, 0, 0.055 + ripe * 0.16);
    bead(
      head,
      size * (0.153 + ripe * 0.068),
      size * (0.141 + ripe * 0.088),
      ripe > 0.6 ? '#743a29' : '#dc862f',
      lowDetail ? 5 : 10
    );
    paint?.seed(headStart);
    if (lowDetail || opening < 0.06) return;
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
      const pollen = layer.count;
      bead(tip, 0.025 * size, 0.039 * size, '#ffc654', 5);
      paint?.seed(pollen);
    }
    if (ripe > 0) {
      const seeds = layer.count;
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
      paint?.seed(seeds);
    }
  }

  // Fluted stalks start with a flat ring at soil level even on a lean.
  function stalk(path: Vector3[], radius: (t: number) => number, color: string, sides: number) {
    const start = layer.count;
    path.forEach((p, index) => {
      const t = index / (path.length - 1);
      for (let i = 0; i < sides; i++) {
        const a = (tau * i) / sides;
        const fluting = Math.cos(7 * a + phase + t * 3);
        const fold = (0.05 + 0.18 * (1 - t) ** 4) * fluting;
        layer.point(
          radial(p, a, radius(t) * (1 + fold), 0),
          color,
          (0.46 + 0.54 * Math.sin(2.75 * t)) * (0.85 + 0.19 * fluting + 0.08 * Math.sin(a * 4 + t)),
          i / sides,
          t
        );
      }
      layer.wrap(layer.count - sides);
      if (index) layer.stitch(layer.count - 2 * (sides + 1), sides + 1, false);
    });
    layer.fibreFinish(start, kind === 'tree' ? 'bark' : 'root');
  }

  // A bell growing out from the stalk, with alternating raised gills
  // below the overhang and a rolled, lobed lip. Spores ripen on top.
  function cap(center: Vector3, r: number, az: number) {
    if (r < 0.008) return;
    const n = lowDetail ? 12 : r < 0.3 ? Math.max(18, petals * 2) : Math.max(24, petals * 4);
    const dome = 0.39 + 0.35 * curl;
    const section = lowDetail
      ? [
          [0.18, -0.24],
          [1, -0.07],
          [0.77, 0.28],
          [0.24, dome],
        ]
      : [
          [0.15, -0.24],
          [0.53, -0.08],
          [0.92, -0.14],
          [1, -0.07],
          [0.94, 0.07],
          [0.75, 0.29],
          [0.49, dome * 0.83],
          [0.22, dome],
        ];
    const surface = (angle: number, x: number, y: number) => {
      const ripple = Math.sin(angle * petals + az);
      return radial(
        center,
        angle,
        r *
          x *
          (1 + 0.05 * ripple + 0.036 * Math.sin(3 * angle + az) + 0.019 * Math.sin(7 * angle - az)),
        r * (y + x * (0.09 * Math.cos(angle + az) + 0.032 * ripple))
      );
    };
    const first = layer.count;
    section.forEach(([x, y], j) => {
      const gills = j < (lowDetail ? 1 : 3);
      const color = gills
        ? '#eed3ac'
        : hue(genes.hue + 24 * x, 0.74 - 0.44 * x ** 5, 0.95 - 0.43 * y);
      for (let i = 0; i < n; i++) {
        const a = (tau * i) / n;
        layer.point(
          surface(a, x, y + (gills && i % 2 ? 0.055 : 0)),
          color,
          gills
            ? i % 2
              ? 0.75
              : 0.32
            : 0.89 +
                0.19 * Math.sin(petals * a + az) +
                0.12 * Math.sin(3 * a) +
                0.09 * Math.cos(15 * a + x * 17)
        );
      }
      if (j) layer.stitch(layer.count - 2 * n, n);
    });
    layer.underside(first, n, radial(center, 0, 0, -0.25 * r), '#ceb487');
    layer.lid(radial(center, 0, 0, (dome + 0.03) * r), hue(genes.hue, 0.77, 0.74), n);
    layer.capFinish(first, center, r, az);
    paint?.cap(first, center, r);
    const spores = layer.count;
    if (ripe && !lowDetail)
      for (let i = 0; i < petals + 3; i++) {
        const x = 0.16 + 0.55 * Math.sqrt(i / (petals + 3));
        const y =
          x < 0.49
            ? dome * (1 - (0.17 * (x - 0.22)) / 0.27)
            : dome * 0.83 + ((0.29 - dome * 0.83) * (x - 0.49)) / 0.26;
        const size = r * ripe * (0.035 + 0.025 * Math.cos(i * 8));
        bead(surface(az + i * turn, x, y), size, size * 0.84, '#ffe4b1', 5);
      }
    paint?.seed(spores);
  }

  function streamer(origin: Vector3, yaw: number, length: number) {
    if (length < 0.035) return;
    const n = lowDetail ? 8 : 16;
    const points = Array.from({ length: n + 1 }, (_, i) => {
      const t = i / n;
      return radial(
        origin,
        yaw + t * (5 + curl * 9),
        length * 0.145 * Math.sin(t * 2.7),
        -t * length
      );
    });
    layer.vein(
      points,
      points.map((_, i) => length * (0.024 - (0.018 * i) / n)),
      hue(leafHue, 0.51, 0.45),
      lowDetail ? 3 : 5
    );
    for (let i = 1; i <= 4; i++)
      leaf(
        points[(i * n) / 4],
        yaw + i * turn,
        length * (0.31 - 0.033 * i),
        -0.14,
        0.36,
        i % 2 === 0
      );
    if (ripe)
      bead(points[n], 0.045 * length * ripe, 0.077 * length * ripe, hue(genes.hue, 0.74, 0.99), 5);
  }

  function spray(p: Vector3, a: number, r: number) {
    // In open woodland, broad sun leaves fill the gaps between twig tips.
    // Keep a whole whorl on the distant mesh so the canopy survives a zoom out.
    const canopy = woodland && kind === 'tree';
    const count = (canopy ? 9 : 4) + Math.floor(petals * 0.42);
    for (let i = 0; i < count; i += lowDetail && !canopy ? 2 : 1)
      leaf(
        p,
        a + i * turn,
        r * ((canopy ? 1.38 : 1) + 0.24 * Math.sin(i * 10 + a)),
        0.39 + 0.58 * Math.sin(i * 5 + a),
        canopy ? 0.37 : 0.28,
        canopy ? i % 4 === 0 : i % 3 !== 0
      );
  }

  // A woody parent gives even a low-growing offspring buttress roots.
  if (woody && !lowDetail && genes.pioneer !== 'moss') {
    const k = (kind === 'tree' ? 1 : 0.58) * ramp(0.06, 0.53, age);
    if (k > 0.02)
      for (let i = 0; i < 6; i++) {
        const a = phase + (i * tau) / 6;
        const span = (0.43 + 0.057 * Math.sin(7 * a)) * k;
        const curve = 0.24 * Math.sin(5 * a + phase);
        const root = Array.from({ length: 9 }, (_, j) => {
          const t = j / 8;
          return radial(
            ground,
            a + curve * Math.sin(4 * t) + 0.063 * Math.sin(9 * t + a),
            span * t,
            k * (0.29 * (1 - t) ** 3 + 0.024 * Math.sin(Math.PI * t))
          );
        });
        layer.root(
          root,
          root.map((_, j) => k * (0.005 + 0.106 * (1 - j / 8) ** 0.76)),
          stem,
          7
        );
        const end = radial(root[6], a - 0.68, 0.095 * k, 0);
        layer.root(
          [root[5], end, radial(end, a - 0.94, 0.08 * k, -0.019 * k)],
          [0.028 * k, 0.017 * k, 0.002 * k],
          stem,
          5
        );
      }
  }

  function mushroom() {
    const reach = 0.085 + 0.915 * ramp(0, 0.8, age);
    const n = lowDetail ? 5 : 12;
    const spine = Array.from({ length: n + 1 }, (_, i) => {
      const t = i / n;
      return radial(
        ground,
        phase + 2 * t,
        (0.084 + 0.12 * bias) * reach * Math.sin(t * Math.PI),
        t * 0.99 * reach
      );
    });
    stalk(
      spine,
      (t) => reach * (0.094 + 0.14 * (1 - t) ** 4 + 0.056 * t ** 5),
      woody ? stem : '#dec39b',
      lowDetail ? 6 : 24
    );
    const crown = spine[n];
    const r = 0.046 + (0.482 + 0.13 * bias) * ramp(0.11, 0.81, age);
    cap(crown, r, phase);
    if (flowering) blossom(radial(crown, 0, 0, r * (0.4 + 0.35 * curl)), bias, 0.31, age, true);
    for (let i = 0; i < 5; i++) {
      const a = phase + i * turn;
      if (twining && age > 0.18)
        streamer(radial(crown, a, r * 0.87, -0.07 * r), a, reach * (0.58 + 0.17 * Math.cos(a)));
      if (woody && age > 0.22) {
        const fork = spine[Math.floor(n * 0.37)];
        const tip = radial(fork, a, reach * 0.4, reach * (0.21 + 0.075 * Math.sin(a)));
        layer.vein(
          [fork, radial(fork, a - 0.2, 0.3 * reach, 0.054 * reach), tip],
          [reach * 0.058, reach * 0.036, 0.004],
          stem
        );
        spray(tip, a, reach * 0.225);
      }
    }
  }

  const arbors: Arbor[] = [];
  function tree() {
    const k = 0.035 + 0.965 * ramp(0, 0.85, age);
    const trunk = Array.from({ length: 17 }, (_, i) => {
      const t = i / 16;
      return radial(
        ground,
        phase + t * (2.4 + curl * 5),
        0.165 * k * Math.sin(Math.PI * t),
        3.55 * t * k
      );
    });
    bendTrunk(trunk, phase);
    const girth = (t: number) => k * (0.138 * (1 - t) + 0.021 + 0.085 * (1 - t) ** 8);
    const arbor: Arbor = { points: trunk, radii: trunk.map((_, i) => girth(i / 16)), branches: [] };
    arbors.push(arbor);
    stalk(trunk, girth, stem, lowDetail ? 6 : 18);
    spray(trunk[16], phase, 0.42 * k + 0.053);
    if (age < 0.16) return;
    for (let i = 0; i < 11; i++) {
      const t = i / 10;
      // Lower branches come in first. Leaves open before trailing runners
      // and bracket caps, so a sapling isn't a scaled-down mature tree.
      const limb = k * ramp(0.14 + 0.28 * t, 0.37 + 0.28 * t, age);
      if (limb < 0.02) continue;
      const graft = limb * ramp(0.31, 0.64, age);
      const a = phase + i * turn;
      const start = trunk[5 + i];
      const span = limb * (0.75 - (fan ? 0.13 : 0.32) * t + 0.12 * Math.sin(phase + i));
      const rise = limb * (0.77 - 0.45 * t + 0.17 * Math.sin(a));
      const tip = radial(start, a - 0.22 * Math.sin(3), span, rise);
      // Reduce the radial resolution alone. Vine routes use the same
      // attachment points as the close-up mesh at every growth stage.
      const first = layer.count;
      const branch = treeLimb(layer, arbor, {
        base: start,
        tip,
        width: limb * 0.076,
        taper: limb * 0.011,
        phase: a + curl * 4.1,
        steps: 9,
        sides: lowDetail ? 3 : 9,
        color: stem,
      });
      if (!lowDetail) layer.fibreFinish(first, 'bark');
      arbor.branches.push(branch);
      const elbow = branch.points[6];
      if (capped && i % 3 === 0) cap(tip, 0.41 * graft, a);
      else spray(tip, a, limb * (0.48 - 0.11 * t));
      if (!lowDetail && graft > 0.04) {
        const fork = radial(elbow, a + 1.46, 0.29 * graft, 0.2 * graft);
        treeLimb(layer, branch, {
          base: elbow,
          tip: fork,
          width: graft * 0.029,
          taper: graft * 0.009,
          phase: a + 1.46,
          steps: 4,
          sides: 4,
          color: stem,
        });
        spray(fork, a + 1.46, 0.29 * graft);
      }
      if (twining && i % 2 === 0) streamer(elbow, a, graft * (1.08 + 0.21 * Math.sin(i)));
      if (flowering && i % 3 === 1) blossom(tip, a, 0.36 * graft, age);
      if (i % 2 === 1) fruit(tip, a, graft);
    }
    if (capped)
      for (let i = 0; i < 3; i++)
        cap(
          radial(trunk[3 + i], phase + i * turn, 0.12 * k, 0),
          0.32 * k * ramp(0.32, 0.56, age),
          phase + i
        );
    if (flowering) blossom(trunk[16], bias, 0.41 * k, age, true);
  }

  // Paired seed leaves give way to alternate stems with three leaflets.
  // Pods hang from the same joints, so they follow the curved growing stem.
  function soybean(spine: Vector3[]) {
    const open = ramp(0, 0.23, age);
    for (const a of [phase, phase + Math.PI])
      leaf(spine[5], a, 0.21 * open, 0.72 - 0.5 * open, 0.4);
    for (let i = 0; i < 5; i++) {
      const growth = ramp(0.08 + 0.09 * i, 0.36 + 0.09 * i, age);
      if (growth < 0.04) continue;
      const a = phase + turn * i;
      const joint = spine[7 + 4 * i];
      const tip = radial(joint, a, 0.23 * growth, 0.11 * growth);
      layer.vein([joint, tip], [0.017 * growth, 0.011 * growth], stem, 4);
      for (const side of [-1, 0, 1])
        leaf(tip, a + side * 1.21, growth * (side ? 0.31 : 0.39), 0.33 + 0.06 * i, 0.36);
      const pod = ramp(0.65 + i * 0.04, 0.84 + i * 0.035, age);
      if (pod < 0.05) continue;
      const end = radial(tip, a, 0.09 * pod, -0.29 * pod);
      layer.vein(
        [tip, radial(tip, a, 0.09 * pod, -0.09 * pod), Vector3.Lerp(tip, end, 0.78), end],
        [0.012, 0.055, 0.047, 0.004].map((r) => r * pod),
        hue(85 - 39 * ripe, 0.67, 0.86),
        5
      );
    }
  }

  // Both a free-standing climber and the old flower forms start from
  // a single centre line. A climbing parent adds trailing stems to each arm.
  function herb() {
    // Keep the seed visible until the paired leaves can be seen above the rim.
    if (soy && age < 0.19) {
      const seed = 1 - ramp(0.08, 0.19, age);
      bead(new Vector3(0, 0.036 * seed, 0), 0.088 * seed, 0.072 * seed, '#f2cb79');
      if (age === 0) return;
    }
    const curve = (t: number) => {
      const radius = (vine ? 0.145 : 0.064) * Math.sin(Math.PI * t * 0.87) * ramp(0, 0.45, age);
      return radial(
        ground,
        phase + t * (vine ? 10 + curl * 6 : 2.7),
        radius,
        (kind === 'vine' ? height * 1.08 : height) * t
      );
    };
    const spine = Array.from({ length: 25 }, (_, i) => curve(i / 24));
    layer.vein(
      spine,
      spine.map((_, i) => width * (woody ? 2.45 : 1) * (1.12 - (0.83 * i) / 24)),
      stem,
      lowDetail ? 3 : 8
    );
    if (soy) return soybean(spine);
    const leafCount = kind === 'vine' ? petals : 13;
    for (let i = 0; i < leafCount; i++) {
      const t = i / (leafCount - 1);
      const growth =
        i < 2 ? 0.27 + 0.73 * ramp(0, 0.3, age) : ramp(0.02 + 0.28 * t, 0.31 + 0.25 * t, age);
      const length =
        growth * (0.23 + 0.21 * Math.sin(t * Math.PI)) * (fan ? 1.12 : vine ? 0.76 : 1);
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
      const span = fan ? (i < 2 ? 0.4 : 0.239) : twining || vine ? 0.31 : 0.207;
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
        lowDetail ? 3 : 6
      );
      for (let j = 0; j < 3; j++)
        leaf(
          arm[2 + j * 2],
          yaw + (j % 2 ? -1 : 1) * 1.42,
          reach * (0.21 - 0.037 * j),
          0.48,
          0.245
        );
      if (twining) {
        streamer(arm[9], yaw, reach * ((fan ? 0.59 : 0.39) + 0.16 * t));
        if (kind === 'vine') leaf(arm[9], yaw, 0.224 * reach, 0.42, 0.37, true);
      } else if (vine) {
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
      if (kind === 'vine' && !runner) fruit(arm[7], yaw, reach * 0.74);
      if (capped) cap(arm[6], reach * 0.186, yaw);
      if (woody) spray(arm[4], yaw, 0.179 * reach);
      if (flowering)
        blossom(arm[9], yaw * 0.68, 0.165 + 0.023 * Math.sin(i + phase), age - 0.029 * i - 0.04);
    }
    if (kind === 'vine') spray(spine[24], phase, 0.053 + 0.194 * ramp(0, 0.7, age));
    if (capped) cap(spine[22], 0.26 * ramp(0.3, 0.73, age), phase);
    if (flowering) blossom(spine[24], bias * 1.28, 0.291 + 0.035 * curl, age, true);
  }
  if (genes.pioneer === 'moss') moss();
  else if (kind === 'tree') tree();
  else if (kind === 'mushroom') mushroom();
  else herb();

  // Small basal fruiting bodies carry the cap trait across generations.
  if (capped && kind !== 'tree' && genes.pioneer !== 'moss')
    for (let i = 0; i < 3; i++) {
      const a = phase + i * turn;
      const k = ramp(0.14 + 0.07 * i, 0.67 + 0.07 * i, age);
      if (k < 0.04) continue;
      const h = k * (0.26 + 0.083 * i);
      const p = radial(ground, a, 0.242 * k, 0);
      const tip = radial(p, a, 0.122 * k, h);
      stalk(
        [
          p,
          radial(p, a - 0.25, 0.076 * k, h * 0.32),
          radial(p, a - 0.15, 0.115 * k, h * 0.63),
          tip,
        ],
        (t) => k * (0.036 + 0.033 * (1 - t) ** 3 + 0.021 * t ** 3),
        '#d8b895',
        lowDetail ? 4 : 7
      );
      cap(tip, h * 0.55, a);
    }

  const size = runner
    ? genes.size * 0.29
    : kind === 'tree'
      ? specimenHeight(genes) / 4
      : genes.size;
  const limit = kind === 'tree' ? 1.242 : 0.842;
  function train(p: number[]) {
    for (let i = 0; i < p.length; i += 3) {
      const radius = Math.hypot(p[i], p[i + 2]);
      const scale = Math.min(size, limit / (radius || 1));
      p[i] *= scale;
      p[i + 1] = Math.max(0, p[i + 1] * size);
      p[i + 2] *= scale;
    }
    if (room) trainCrown(p, room);
  }
  train(layer.positions);
  // Publish the same deformed skeleton as the rendered sapling.
  for (const arbor of arbors)
    for (const axis of [arbor, ...arbor.branches]) {
      const coords = axis.points.flatMap((p) => [p.x, p.y, p.z]);
      train(coords);
      axis.points = axis.points.map((_, i) => Vector3.FromArray(coords, 3 * i));
      axis.radii = axis.radii.map((r) => r * size);
    }
  // Only the rosette competes for ground space. Beyond it the support
  // defines the available surface and the direction of each new frond.
  if (runner) {
    const tip = vineTip(runner, age);
    if (tip.points.length >= 2 && tip.length > 0.012) {
      const skin = hue(73 + 11 * bias, 0.57, 0.55);
      const radii = tip.points.map(
        (_, i) =>
          (0.023 + 0.011 * genes.size) *
          (1 - 0.78 * ramp(tip.length - 0.37, tip.length, runner.lengths[i]))
      );
      layer.vein(tip.points, radii, skin, lowDetail ? 4 : 7);
      const spacing = alea(genes.shapeSeed, 'internodes');
      let next = runner.lengths[10],
        j = 0;
      for (let i = 10; i < tip.end; i++) {
        const s = runner.lengths[i];
        if (s < next) continue;
        next = s + 0.086 + 0.049 * genes.size + 0.23 * spacing() ** 2;
        j++;
        if (lowDetail && j % 2 === 0) continue;
        const p = runner.nodes[i],
          n = runner.normals[i];
        const open = ramp(0, 0.48, tip.length - s);
        if (open < 0.05) continue;
        const yaw = Math.atan2(n.x, n.z);
        const a = yaw + (j % 2 ? 1 : -1) * (0.69 + 0.35 * Math.cos(j + phase));
        const len = (0.337 + 0.116 * Math.sin(j * turn + phase)) * open * genes.size;
        const joint = p.add(n.scale(0.32 * len));
        const pitch = 0.17 + 0.47 * Math.cos(j * 3.7 + phase) + 0.97 * Math.min(0, n.y);
        layer.vein([p, joint], [0.017 * open, 0.009 * open], skin, 4);
        leaf(joint, a, len, pitch, 0.324, j % 5 === 0);
        if (!lowDetail) {
          if (j % 3 !== 2)
            leaf(joint, 2 * yaw - a, (0.68 + 0.24 * Math.cos(j * turn)) * len, pitch + 0.23, 0.26);
          if (runner.kind === 'membrane' && j % 2 === 0) {
            // Short paired holdfasts attach the runner to the membrane.
            const side = Vector3.Cross(n, runner.nodes[i + 1].subtract(p)).normalize();
            for (const sign of [-1, 1]) {
              const tip = p.add(side.scale(sign * 0.145 * open)).subtract(n.scale(0.105 * open));
              layer.vein(
                [p, Vector3.Lerp(p, tip, 0.55).add(n.scale(0.025)), tip],
                [0.018 * open, 0.012 * open, 0.006 * open],
                skin,
                4
              );
            }
          }
          if (j % 3 === 0) {
            const tendril = Array.from({ length: 14 }, (_, k) => {
              const u = k / 13;
              return radial(
                joint,
                yaw + 0.55 * Math.sin(9 * u),
                len * u * 0.8,
                len * (0.22 * Math.sin(8 * u) - 0.4 * u)
              );
            });
            layer.vein(
              tendril,
              tendril.map((_, k) => open * (0.009 - k * 0.00055)),
              skin,
              4
            );
          }
        }
        if (kind === 'vine' && j % 8 === 3 && joint.y > 0.24)
          fruit(joint, a, 0.73 * open * genes.size);
        const bud = joint.add(n.scale(len * 0.38));
        if (flowering && j % 6 === 1) blossom(bud, a, len * 0.4, open * age);
        if (capped && j % 7 === 4) cap(bud, len * 0.38, a);
      }
    }
  }
  return { layer, paint, lowDetail, arbors };
}

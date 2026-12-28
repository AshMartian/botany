import {
  Color3,
  Color4,
  CylinderParticleEmitter,
  ParticleSystem,
  Matrix,
  Mesh,
  PBRMaterial,
  Quaternion,
  TransformNode,
  Vector3,
  type Scene,
} from '@babylonjs/core';
import { Parts } from './IndustrialModels';
import { detailSurface } from '@/models/scene/SurfaceMaterials';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';

const iron = '#475565',
  dark = '#192632',
  rubber = '#121a22',
  brass = '#c48246',
  enamel = '#de5922',
  ivory = '#e6dccc',
  alloy = '#a7b5be',
  yellow = '#ffb82c',
  signal = '#51e4df';
const tau = Math.PI * 2;
const trackRadius = 0.33,
  straight = 2.05;
const trackLength = straight * 2 + tau * trackRadius;
const pads = 36;
type Point = [number, number, number];

function chassis(p: Parts) {
  p.casing([0, 0.64, -0.19], [1.66, 0.7, 2.9], 0.2, dark, 'steel');
  p.casing([0, 0.88, -0.24], [2.58, 0.17, 3.02], 0.12, iron, 'steel');
  p.casing([0, 1.035, -0.2], [2.45, 0.22, 2.92], 0.19, enamel);
  p.casing([0, 1.32, -0.72], [1.84, 0.56, 1.73], 0.17, ivory, 'enamel', 0.045);
  p.casing([0, 1.62, -0.78], [1.66, 0.11, 1.42], 0.11, iron, 'steel');
  p.casing([0, 1.69, -0.78], [1.55, 0.07, 1.37], 0.1, enamel);
  p.box([0, 1.3, -1.598], [1.32, 0.44, 0.051], rubber, 0, 'steel');
  for (let i = -3; i <= 3; i++)
    p.box([0, 1.3 + i * 0.051, -1.634], [1.26, 0.017, 0.042], iron, 0, 'steel');
  for (const x of [-0.44, 0, 0.44])
    p.box([x, 1.3, -1.658], [0.022, 0.38, 0.018], alloy, 0, 'steel');
  p.casing([0, 0.57, -1.62], [0.72, 0.25, 0.32], 0.06, iron, 'steel');
  p.ring([0, 0.57, -1.82], 0.24, 0.064, yellow);
  for (const s of [-1, 1]) {
    const x = s * 1.01;
    p.drum([s * 0.37, 1.74, -0.78], 0.32, 0.052, dark);
    p.ring([s * 0.37, 1.77, -0.78], 0.585, 0.042, alloy, 20);
    for (let i = 0; i < 10; i++)
      p.box([s * 0.37, 1.771, -0.78], [0.022, 0.014, 0.56], iron, (tau * i) / 20, 'steel');
    p.drum([s * 0.37, 1.794, -0.78], 0.11, 0.03, iron, 'steel', 12);
    p.box([x, 0.382, -0.18], [0.37, 0.49, 2.09], rubber, 0, 'steel');
    for (let k = -2; k <= 2; k++) {
      const z = (k * straight) / 4 - 0.18;
      p.strut(
        [s * 0.79, 0.383, z],
        [s * 1.22, 0.383, z],
        Math.abs(k) === 2 ? 0.3 : 0.24,
        rubber,
        16
      );
      p.strut([s * 1.21, 0.383, z], [s * 1.24, 0.383, z], 0.195, iron, 14);
      p.strut([s * 1.24, 0.383, z], [s * 1.266, 0.383, z], 0.121, enamel, 12, 'enamel');
      p.strut([s * 1.26, 0.383, z], [s * 1.295, 0.383, z], 0.074, alloy, 6);
    }
    p.casing([x, 1.269, -0.78], [0.38, 0.43, 1.93], 0.08, enamel);
    p.casing([x, 1.475, -0.81], [0.389, 0.072, 1.86], 0.08, iron, 'steel');
    p.box([x, 1.285, -1.75], [0.36, 0.22, 0.046], dark, 0, 'steel');
    p.box([x, 1.305, -1.781], [0.25, 0.087, 0.027], signal, 0, 'light');
    p.box([x, 1.211, -1.784], [0.198, 0.032, 0.026], yellow, 0, 'light');
    p.hose(
      [
        [x, 1.5, -1.5],
        [x, 1.68, -1.5],
        [x, 1.72, -1.435],
        [x, 1.72, -0.28],
        [x, 1.68, -0.215],
        [x, 1.5, -0.215],
      ],
      0.025,
      yellow
    );
    for (let k = -2; k <= 2; k++)
      p.box(
        [s * (0.55 + k * 0.164), 1.036, -1.672],
        [0.083, 0.184, 0.018],
        yellow,
        0,
        'enamel',
        s * 0.42
      );
    p.box([x, 0.88, -1.771], [0.31, 0.056, 0.041], '#ff4f2f', 0, 'light');
    p.strut([s * 0.69, 1.04, 0.94], [s * 0.69, 1.83, 0.06], 0.103, iron);
    p.strut([s * 0.69, 1.09, -0.06], [s * 0.69, 1.81, 0.05], 0.134, ivory, 12, 'enamel');
    p.hose(
      [
        [x, 1.29, 0.165],
        [x, 1.41, 0.32],
        [x, 1.66, 0.315],
        [s * 0.91, 1.815, 0.2],
        [s * 0.791, 1.815, 0.05],
      ],
      0.054,
      rubber
    );
    p.strut([s * 0.52, 1.8, 0.05], [s * 0.87, 1.8, 0.05], 0.201, iron, 16);
    p.strut([s * 0.87, 1.8, 0.05], [s * 0.91, 1.8, 0.05], 0.109, yellow, 8);
  }
}

function yoke(p: Parts) {
  p.strut([0, 0, -0.25], [0, 0, 1.33], 0.426, dark, 24);
  p.strut([0, 0, -0.305], [0, 0, -0.249], 0.342, iron, 16);
  p.strut([0, 0, -0.33], [0, 0, -0.305], 0.226, enamel, 12, 'enamel');
  p.strut([0, 0, -0.342], [0, 0, -0.33], 0.119, alloy, 8);
  for (let n = 0; n < 8; n++) {
    const z = n * 0.105 + 0.29;
    p.strut([0, 0, z], [0, 0, z + 0.039], 0.475, iron, 24);
  }
  p.strut([0, 0, 1.09], [0, 0, 1.29], 0.617, enamel, 32, 'enamel');
  p.strut([0, 0, 1.28], [0, 0, 1.42], 0.697, alloy, 32);
  for (const s of [-1, 1]) {
    p.strut([s * 0.51, 0, 0.005], [s * 0.51, 0, 0.91], 0.087, brass);
    p.strut([s * 0.51, 0, 0.91], [s * 0.51, 0, 1.19], 0.055, alloy);
    p.casing([s * 0.286, 0.386, 0.06], [0.326, 0.175, 0.401], 0.047, dark, 'steel');
    p.box([s * 0.286, 0.39, -0.151], [0.244, 0.064, 0.025], ivory, 0, 'light');
  }
}

// The lathe's +Y axis becomes the forward axle on the tilting cradle.
function cutter(p: Parts) {
  const radial = (a: number, r: number, y: number): Point => [r * Math.sin(a), y, r * Math.cos(a)];
  p.profile(
    [
      [-0.245, 0.68, dark],
      [-0.15, 0.813, iron],
      [-0.072, 0.933, enamel, 'enamel'],
      [0.116, 0.85, iron],
      [0.228, 0.44, alloy],
      [0.319, 0.27, enamel, 'enamel'],
    ],
    40
  );
  p.bolts(0.736, -0.157, 12, 0.058);
  p.ring([0, 0, 0], 2.99, 0.19, iron, 40);
  p.ring([0, -0.093, 0], 2.96, 0.054, alloy, 36);
  p.ring([0, 0.067, 0], 2.47, 0.099, dark, 32);
  for (let n = 0; n < 8; n++) {
    const a = (n * tau) / 8;
    p.box(radial(a, 1.063, 0), [0.24, 0.235, 0.913], n % 2 === 0 ? enamel : ivory, a, 'enamel');
    p.box(radial(a, 1.126, -0.126), [0.142, 0.032, 0.597], iron, a, 'steel');
    p.strut(radial(a, 1.475, -0.038), radial(a - 0.391, 0.824, 0.006), 0.07, brass);
    for (const r of [0.944, 1.223, 1.434])
      p.drum(radial(a, r, 0.149), 0.098, 0.123, alloy, 'steel', 6, 0.046);
    p.drum(
      radial(a, 1.127, -0.165),
      0.071,
      0.058,
      n === 0 ? signal : alloy,
      n === 0 ? 'light' : 'steel',
      6
    );
  }
  for (let n = 0; n < 32; n++) {
    const a = (n * tau) / 32;
    p.box(radial(a, 1.54, 0.044), [0.152, 0.277, 0.187], n % 4 === 0 ? yellow : dark, a, 'steel');
    p.box(radial(a + 0.019, 1.625, 0.079), [0.103, 0.27, 0.058], alloy, a - 0.32, 'steel');
  }
}

// Signed travel advances each shoe along a closed stadium path, including the return run.
function belt(t: number) {
  const arc = Math.PI * trackRadius;
  const at = ((t % trackLength) + trackLength) % trackLength;
  if (at < straight) return [0.383 + trackRadius, at - straight / 2, 0];
  if (at > straight + arc && at < 2 * straight + arc)
    return [0.383 - trackRadius, 1.5 * straight + arc - at, Math.PI];
  const angle =
    at <= straight + arc
      ? (at - straight) / trackRadius
      : Math.PI + (at - (2 * straight + arc)) / trackRadius;
  return [
    0.383 + trackRadius * Math.cos(angle),
    ((at <= straight + arc ? 1 : -1) * straight) / 2 + trackRadius * Math.sin(angle),
    angle,
  ];
}

/** Separate material batches for the three joints. Only the tread palette is streamed. */
export function buildBorerRig(scene: Scene, id: string) {
  const name = 'borer-' + id;
  const root = new TransformNode(name, scene);
  const cradle = new TransformNode(name + '-yoke', scene);
  cradle.parent = root;
  cradle.position.set(0, 1.8, 0.05);
  const axle = new TransformNode(name + '-axle', scene);
  axle.parent = cradle;
  axle.position.z = 1.65;
  axle.rotation.x = Math.PI / 2;
  const disc = new TransformNode(name + '-rotor', scene);
  disc.parent = axle;
  const palette = new Map<string, PBRMaterial>();
  function add(parent: TransformNode, model: (p: Parts) => void) {
    const parts = new Parts(true);
    model(parts);
    for (const [key, [head, ...more]] of parts.batches) {
      const mesh = new Mesh(parent.name + '-' + key, scene);
      (more.length ? head.merge(more) : head).applyToMesh(mesh);
      mesh.parent = parent;
      mesh.isPickable = false;
      mesh.metadata = { decorative: true, borerId: id };
      mesh.receiveShadows = true;
      let mat = palette.get(key);
      if (!mat) {
        mat = new PBRMaterial(name + '-' + key, scene);
        if (key === 'light') {
          mat.unlit = true;
          mat.albedoColor = Color3.White();
          mat.emissiveColor = new Color3(0.11, 0.17, 0.19);
        } else {
          mat.metallic = key === 'steel' ? 0.62 : 0.18;
          mat.roughness = key === 'steel' ? 0.47 : 0.53;
          detailSurface(mat, key === 'steel' ? 'alloy' : 'rover');
        }
        palette.set(key, mat);
      }
      mesh.material = mat;
      registerObjectShadow(mesh, true);
    }
  }
  add(root, chassis);
  add(cradle, yoke);
  add(disc, cutter);
  const shoeRoot = new TransformNode(name + '-tracks', scene);
  shoeRoot.parent = root;
  add(shoeRoot, (p) => {
    p.box([0, 0, 0], [0.528, 0.075, 0.16], dark, 0, 'steel');
    p.box([0, 0.045, 0], [0.49, 0.021, 0.049], iron, 0, 'steel');
  });
  const shoes = shoeRoot.getChildMeshes()[0] as Mesh;
  const matrices = new Float32Array(pads * 2 * 16);
  const translation = Vector3.Zero(),
    q = Quaternion.Identity(),
    m = Matrix.Identity(),
    scale = Vector3.One();
  let travel = 0;
  function cycle() {
    for (let i = 0; i < pads; i++) {
      const [y, z, angle] = belt(travel + (i * trackLength) / pads);
      Quaternion.RotationYawPitchRollToRef(0, angle, 0, q);
      for (let j = 0; j < 2; j++) {
        translation.set(j ? 1.01 : -1.01, y, z - 0.18);
        Matrix.ComposeToRef(scale, q, translation, m);
        m.copyToArray(matrices, (i * 2 + j) * 16);
      }
    }
  }
  cycle();
  shoes.thinInstanceSetBuffer('matrix', matrices, 16, false);
  let dust: ParticleSystem | undefined;
  let cutting = false;
  function setCutting(active: boolean) {
    if (active === cutting) return;
    cutting = active;
    if (!active) return dust?.stop();
    if (!dust) {
      // Babylon disposes an emitter's system with its mesh. A separate
      // texture handle keeps the player's shared dust image alive.
      const texture = scene.textures.find((t) => t.name.endsWith('smoke.png'))?.clone();
      if (!texture) return;
      dust = new ParticleSystem(name + '-spoil', 64, scene);
      dust.particleTexture = texture;
      dust.emitter = disc.getChildMeshes()[0];
      dust.particleEmitterType = new CylinderParticleEmitter(1.62, 0.18, 0.035, 0.64);
      dust.blendMode = ParticleSystem.BLENDMODE_STANDARD;
      dust.color1 = new Color4(0.83, 0.52, 0.32, 0.64);
      dust.color2 = new Color4(0.61, 0.36, 0.22, 0.52);
      dust.colorDead = new Color4(0.66, 0.42, 0.31, 0);
      dust.emitRate = 104;
      dust.minSize = 0.19;
      dust.maxSize = 0.62;
      dust.minEmitPower = 0.5;
      dust.maxEmitPower = 1.5;
      dust.minLifeTime = 0.28;
      dust.maxLifeTime = 0.61;
      dust.minAngularSpeed = -2;
      dust.maxAngularSpeed = 2;
      dust.gravity = new Vector3(0, -3.71, 0);
      dust.updateSpeed = 1 / 60;
    }
    dust.start();
  }
  root.onDisposeObservable.addOnce(() => palette.forEach((m) => m.dispose()));
  return {
    root,
    cradle,
    disc,
    setCutting,
    advance(distance: number) {
      if (!distance) return;
      travel = (travel + distance) % trackLength;
      cycle();
      shoes.thinInstanceBufferUpdated('matrix');
      if (distance > 0) disc.rotation.y = (disc.rotation.y + distance * 2.1) % tau;
    },
  };
}

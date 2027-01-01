import { foodModels } from './FoodModels';
import { airTerminal, carbonVault, solarMirror } from './PlanetIndustryModels';
import {
  Color3,
  CreateBoxVertexData,
  CreateCylinderVertexData,
  CreateSphereVertexData,
  CreateTorusVertexData,
  Matrix,
  Mesh,
  PBRMaterial,
  Quaternion,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import { detailSurface } from '@/models/scene/SurfaceMaterials';
import { ROVER_WHEEL_RADIUS } from '@/services/RoverVisualMotion';
import { SOY_POTS, SOY_SECONDS } from '../biology/Soy';
import { soySpecimen } from '../biology/Specimen';
import { registerGrowLight } from './GrowLamps';
import { ringSlots, type PlanterSpan } from '../biology/HomePlanters';

type XYZ = [number, number, number];
type Surface = 'enamel' | 'steel' | 'light' | 'leaf' | 'glass' | 'mirror';
const porcelain = '#e1dfd3',
  cool = '#a4b6be',
  ink = '#242e39',
  steel = '#566471';
const orange = '#ed702b',
  teal = '#087e88',
  signal = '#55e5f7',
  yellow = '#ffb63d';
const tau = Math.PI * 2;
const radial = (r: number, y: number, a: number): XYZ => [r * Math.sin(a), y, r * Math.cos(a)];
const rotation = (yaw = 0, pitch = 0, roll = 0) =>
  Quaternion.RotationYawPitchRoll(yaw, pitch, roll);

// Cache CPU buffers only. Hundreds of small fittings become one indexed mesh per
// finish. No temporary Babylon nodes, shared material lifetime or picking proxies.
const templates = new Map<string, Map<Surface, VertexData>>();
export class Parts {
  constructor(private readonly metricPanels: boolean) {}
  batches = new Map<Surface, VertexData[]>();
  add(data: VertexData, rgb: string, pos: XYZ, q: Quaternion, finish: Surface) {
    data.transform(Matrix.Compose(Vector3.One(), q, Vector3.FromArray(pos)));
    const tint = Color3.FromHexString(rgb).toLinearSpace();
    const count = (data.positions?.length ?? 0) / 3;
    const colors = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      // A small reduction in bounced light under downward-facing lips.
      const shade = 1 + Math.min(0, data.normals?.[3 * i + 1] ?? 0) * 0.25;
      colors.set([tint.r * shade, tint.g * shade, tint.b * shade, 1], i * 4);
    }
    data.colors = colors;
    if (!this.batches.has(finish)) this.batches.set(finish, []);
    this.batches.get(finish)?.push(data);
  }
  // Folded, clipped corners catch diagonal light. Generate hard edges with a
  // face-local metric unwrap so a small latch has the same grain as the lid.
  casing(
    pos: XYZ,
    [width, height, depth]: XYZ,
    bevel: number,
    color: string,
    finish: Surface = 'enamel',
    taper = 0
  ) {
    const v = new VertexData();
    const xy: number[] = [],
      uv: number[] = [],
      indices: number[] = [],
      normals: number[] = [];
    function ring(y: number, inset: number): XYZ[] {
      const x = width / 2 - inset,
        z = depth / 2 - inset;
      return [
        [x, y, z - bevel],
        [x, y, -z + bevel],
        [x - bevel, y, -z],
        [-x + bevel, y, -z],
        [-x, y, -z + bevel],
        [-x, y, z - bevel],
        [-x + bevel, y, z],
        [x - bevel, y, z],
      ];
    }
    const lower = ring(-height / 2, 0),
      upper = ring(height / 2, taper);
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8,
        k = xy.length / 3;
      const u = Math.hypot(lower[i][0] - lower[j][0], lower[i][2] - lower[j][2]) / 3;
      const h = height / 3;
      uv.push(0, h, 0, 0, u, 0, u, h);
      xy.push(...lower[i], ...upper[i], ...upper[j], ...lower[j]);
      indices.push(k, k + 1, k + 2, k, k + 2, k + 3);
    }
    for (const p of [...lower, ...upper]) {
      xy.push(...p);
      uv.push(p[0] / 3, (p[2] * Math.sign(p[1])) / 3);
    }
    for (let i = 1; i < 7; i++) indices.push(32, 32 + i, 33 + i, 40, 41 + i, 40 + i);
    VertexData.ComputeNormals(xy, indices, normals);
    v.positions = xy;
    v.indices = indices;
    v.normals = normals;
    v.uvs = uv;
    this.add(v, color, pos, rotation(), finish);
  }
  // Paint and stamped recesses use two triangles, without invisible back faces.
  marking(
    pos: XYZ,
    w: number,
    h: number,
    color: string,
    q: Quaternion,
    finish: Surface = 'enamel'
  ) {
    const v = new VertexData();
    v.positions = [w / 2, -h / 2, 0, -w / 2, -h / 2, 0, -w / 2, h / 2, 0, w / 2, h / 2, 0];
    v.normals = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
    v.indices = [0, 1, 2, 0, 2, 3];
    v.uvs = [w / 3, h / 3, 0, h / 3, 0, 0, w / 3, 0];
    this.add(v, color, pos, q, finish);
  }
  box(pos: XYZ, size: XYZ, color: string, yaw = 0, finish: Surface = 'enamel', roll = 0) {
    const [width, height, depth] = size;
    const data = CreateBoxVertexData({ width, height, depth });
    const { positions, normals, uvs } = data;
    if (this.metricPanels && positions && normals && uvs) {
      for (let i = 0, j = 0; i < positions.length; i += 3, j += 2) {
        const x = positions[i],
          y = positions[i + 1],
          z = positions[i + 2];
        const nx = normals[i],
          ny = normals[i + 1],
          nz = normals[i + 2];
        uvs[j] = (ny ? x : x * nz - z * nx) / 3;
        uvs[j + 1] = (ny ? z * ny : -y) / 3;
      }
    }
    this.add(data, color, pos, rotation(yaw, 0, roll), finish);
  }
  drum(pos: XYZ, r: number, h: number, color: string, finish: Surface = 'steel', n = 16, top = r) {
    this.add(
      CreateCylinderVertexData({
        height: h,
        diameterTop: 2 * top,
        diameterBottom: r * 2,
        tessellation: n,
      }),
      color,
      pos,
      rotation(),
      finish
    );
  }
  // Stacked profile rings share a boundary. Only close the two exposed ends.
  profile(stations: [number, number, string, Surface?][], segments = 32, x = 0, z = 0) {
    for (let i = 1; i < stations.length; i++) {
      const [bottom, r0] = stations[i - 1];
      const [top, r1, color, finish] = stations[i];
      const cap = (i === 1 ? Mesh.CAP_START : 0) + (i === stations.length - 1 ? Mesh.CAP_END : 0);
      this.add(
        CreateCylinderVertexData({
          height: top - bottom,
          diameterTop: 2 * r1,
          diameterBottom: 2 * r0,
          tessellation: segments,
          cap,
        }),
        color,
        [x, (top + bottom) / 2, z],
        rotation(),
        finish ?? 'steel'
      );
    }
  }
  strut(
    a: XYZ,
    b: XYZ,
    r: number,
    color: string,
    n = 8,
    finish: Surface = 'steel',
    cap = Mesh.CAP_ALL
  ) {
    const delta = Vector3.FromArray(b).subtractInPlace(Vector3.FromArray(a));
    const height = delta.length();
    const q = Quaternion.FromUnitVectorsToRef(
      Vector3.Up(),
      delta.normalize(),
      Quaternion.Identity()
    );
    this.add(
      CreateCylinderVertexData({ diameter: 2 * r, height, tessellation: n, cap }),
      color,
      [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
      q,
      finish
    );
  }
  // A continuous hose between two sockets. Parallel-transport the cross section
  // at bends, with open ends inside the housings and no intersecting elbow caps.
  hose(points: XYZ[], radius: number, color: string) {
    const positions: number[] = [],
      normals: number[] = [],
      uvs: number[] = [],
      indices: number[] = [];
    let axis = Vector3.Right(),
      length = 0;
    const path = points.map((v) => Vector3.FromArray(v));
    for (let i = 0; i < path.length; i++) {
      const tangent = path[Math.min(i + 1, path.length - 1)]
        .subtract(path[Math.max(i - 1, 0)])
        .normalize();
      if (Math.abs(Vector3.Dot(tangent, axis)) > 0.999)
        axis = Math.abs(tangent.y) < 0.8 ? Vector3.Up() : Vector3.Forward();
      const normal = Vector3.Cross(tangent, axis).normalize();
      axis = Vector3.Cross(normal, tangent);
      if (i) length += Vector3.Distance(path[i], path[i - 1]);
      for (let j = 0; j <= 8; j++) {
        const a = (tau * j) / 8;
        const n = axis.scale(Math.cos(a)).addInPlace(normal.scale(Math.sin(a)));
        positions.push(...path[i].add(n.scale(radius)).asArray());
        normals.push(...n.asArray());
        uvs.push(j / 8, length);
        if (i && j) {
          const k = i * 9 + j;
          indices.push(k - 10, k - 1, k, k - 10, k, k - 9);
        }
      }
    }
    const v = new VertexData();
    Object.assign(v, { positions, normals, uvs, indices });
    this.add(v, color, [0, 0, 0], rotation(), 'steel');
  }
  pipe(path: XYZ[], radius: number, color: string) {
    for (let i = 1; i < path.length; i++) this.strut(path[i - 1], path[i], radius, color);
    for (const p of path.slice(1, -1))
      this.add(
        CreateSphereVertexData({ segments: 2, diameter: 2.1 * radius }),
        color,
        p,
        rotation(),
        'steel'
      );
  }
  ring(pos: XYZ, diameter: number, tube: number, color: string, n = 12) {
    this.add(
      CreateTorusVertexData({ diameter, thickness: tube, tessellation: n }),
      color,
      pos,
      rotation(),
      'steel'
    );
  }
  bolts(radius: number, y: number, count: number, size = 0.04) {
    for (let i = 0; i < count; i++)
      this.drum(radial(radius, y, (tau * i) / count), size, size * 0.95, cool, 'steel', 6);
  }
}

function vessel(p: Parts) {
  // Pressure vessel with rolled collars, a dished shoulder and bolted manway.
  p.profile([
    [0, 1.2, ink],
    [0.05, 1.3, steel],
    [0.18, 1.3, ink],
    [0.24, 1.21, steel],
    [0.32, 1.19, teal, 'enamel'],
    [0.38, 1.18, ink],
    [1.35, 1.18, porcelain, 'enamel'],
    [1.39, 1.25, cool],
    [1.51, 1.25, ink],
    [1.55, 1.18, steel],
    [2.39, 1.18, porcelain, 'enamel'],
    [2.65, 1.18, teal, 'enamel'],
    [2.73, 1.18, porcelain, 'enamel'],
    [2.77, 1.23, cool],
    [2.87, 1.23, ink],
    [2.92, 1.18, steel],
    [3.02, 1.01, porcelain, 'enamel'],
    [3.09, 0.67, cool, 'enamel'],
    [3.1, 0.53, ink],
    [3.17, 0.53, steel],
    [3.2, 0.42, ink],
    [3.22, 0.39, cool],
  ]);
  p.bolts(0.475, 3.18, 10, 0.032);
  for (let i = 0; i < 8; i++) {
    const a = (tau * (i + 0.5)) / 8;
    p.box(radial(1.19, 1.56, a), [0.049, 2.48, 0.049], cool, a, 'steel');
    for (const y of [0.2, 1.45, 2.81])
      p.box(radial(1.245, y, a), [0.14, 0.17, 0.087], steel, a, 'steel');
    p.box(radial(1.19, 0.52, a), [0.23, 0.29, 0.09], ink, a);
    p.box(radial(1.24, 0.52, a), [0.14, 0.19, 0.022], orange, a);
  }
  for (const side of [-1, 1]) {
    const z = side * 1.23;
    p.box([0, 1.48, z], [0.34, 2.04, 0.16], ink);
    p.box([0, 1.48, z + side * 0.085], [0.2, 1.88, 0.025], steel);
    p.box([0, 1.38, z + side * 0.105], [0.062, 1.5, 0.018], signal, 0, 'light');
    for (let i = 0; i < 10; i++)
      p.box(
        [0.092, 0.72 + i * 0.167, z + side * 0.105],
        [i % 3 ? 0.04 : 0.09, 0.018, 0.019],
        porcelain
      );
    const x = side * 0.63;
    p.pipe(
      [
        [x, 0.42, side * 0.92],
        [x, 0.42, side * 1.19],
        [x, 2.68, side * 1.19],
        [x, 2.68, side * 0.91],
      ],
      0.058,
      orange
    );
    for (const y of [0.58, 1.45, 2.52]) p.drum([x, y, side * 1.19], 0.088, 0.106, ink, 'steel', 10);
    p.strut([side * 1.12, 0.55, 0], [side * 1.39, 0.55, 0], 0.132, ink, 12);
    p.strut([side * 1.35, 0.55, 0], [side * 1.407, 0.55, 0], 0.164, teal, 12, 'enamel');
  }
}

function junction(p: Parts) {
  p.profile(
    [
      [0, 0.4, ink],
      [0.12, 0.42, steel],
      [0.18, 0.32, ink],
      [0.25, 0.22, teal],
      [0.67, 0.22, porcelain, 'enamel'],
      [0.76, 0.26, steel],
      [0.81, 0.26, ink],
      [0.82, 0.13, signal, 'light'],
      [0.96, 0.085, steel],
      [1, 0.1, orange, 'enamel'],
    ],
    16
  );
  for (let i = 0; i < 4; i++) {
    const a = (i * tau) / 4;
    p.strut(radial(0.15, 0.45, a), radial(0.413, 0.45, a), 0.12, steel, 12);
    p.strut(radial(0.3, 0.45, a), radial(0.39, 0.45, a), 0.168, teal, 12, 'enamel');
    p.strut(radial(0.403, 0.45, a), radial(0.42, 0.45, a), 0.082, ink);
    p.strut([0, 0.98, 0], radial(0.292, 0.98, a), 0.021, orange);
  }
  p.ring([0, 0.98, 0], 0.58, 0.067, orange);
  p.bolts(0.34, 0.15, 8, 0.026);
}

const deck = (heading = 0) => rotation(heading, -Math.PI / 2);

function harvester(p: Parts) {
  p.profile(
    [
      [0, 1.45, ink],
      [0.15, 1.5, steel],
      [0.28, 1.24, cool],
      [0.35, 0.83, orange, 'enamel'],
      [1.36, 0.83, ink],
      [1.45, 0.89, steel],
      [1.52, 0.88, teal],
      [1.79, 0.71, porcelain, 'enamel'],
      [1.84, 0.48, ink],
      [1.91, 0.48, cool],
      [1.95, 0.36, ink],
    ],
    24
  );
  for (let i = 0; i < 16; i++) {
    const a = (i * tau) / 16;
    p.box(radial(0.857, 0.865, a), [0.138, 0.94, 0.122], i % 4 ? cool : orange, a);
    p.box(
      radial(0.923, 0.9, a),
      [0.044, 0.75, 0.018],
      i % 4 ? ink : signal,
      a,
      i % 4 ? 'steel' : 'light'
    );
  }
  for (const s of [-1, 1]) {
    const x = 1.12 * s;
    // Opposed sublimator heat exchangers, stepped caps and pressure lines.
    p.profile(
      [
        [0.194, 0.32, ink],
        [0.37, 0.31, steel],
        [0.427, 0.23, teal],
        [1.59, 0.23, ink],
        [1.69, 0.308, cool],
        [1.91, 0.308, porcelain, 'enamel'],
        [1.983, 0.194, cool],
        [2.007, 0.124, ink],
      ],
      12,
      x
    );
    for (let i = 0; i < 7; i++)
      p.drum([x, 0.502 + i * 0.168, 0], 0.32, 0.048, i % 3 ? cool : steel, 'steel', 10);
    p.hose(
      [
        [x, 1.962, 0],
        [x, 2.045, 0],
        [s * 1.08, 2.097, 0],
        [s * 1.01, 2.122, 0],
        [s * 0.727, 2.122, 0],
        [s * 0.641, 2.088, 0],
        [s * 0.611, 2.005, 0],
        [s * 0.611, 1.733, 0],
      ],
      0.068,
      orange
    );
    p.drum([s * 0.611, 1.829, 0], 0.118, 0.131, steel, 'steel', 8);
    p.strut([0, 1.49, s * 0.72], [0, 0.23, s * 1.22], 0.105, steel);
  }
  p.bolts(1.25, 0.271, 12);
  // Shuttered axial inlet with an overhanging motor hub.
  for (let i = 0; i < 8; i++) {
    const a = (i * tau) / 8;
    p.marking(radial(0.222, 1.953, a), 0.104, 0.205, cool, deck(a + 0.394), 'steel');
  }
  p.drum([0, 1.986, 0], 0.144, 0.083, orange, 'enamel', 10, 0.1);
}

export const soySockets = Array.from({ length: SOY_POTS }, (_, i) => {
  const outer = i < 9;
  const yaw = (i * tau) / (outer ? 9 : 5);
  const radius = outer ? 1.19 : 0.55;
  const [x, y, z] = radial(radius, outer ? 0.68 : 0.92, yaw);
  return { x, y, z, yaw, outer, radius };
});

function greenhouse(p: Parts) {
  p.profile([
    [0, 1.76, ink],
    [0.09, 1.87, steel],
    [0.28, 1.87, porcelain, 'enamel'],
    [0.35, 1.9, ink],
    [0.42, 1.84, cool],
    [0.44, 1.76, ink],
  ]);
  p.add(
    CreateSphereVertexData({ diameter: 3.66, slice: 0.5, segments: 18 }),
    '#94d6e3',
    [0, 0.42, 0],
    rotation(),
    'glass'
  );
  for (let i = 0; i < 8; i++) {
    const a = (tau * i) / 8;
    const arc = (t: number) => radial(1.837 * Math.cos(t), 0.42 + 1.837 * Math.sin(t), a);
    for (let j = 0; j < 8; j++)
      p.strut(arc((j * tau) / 32), arc(((j + 1) * tau) / 32), 0.036, porcelain, 6, 'enamel');
    p.box(radial(1.847, 0.29, a), [0.238, 0.385, 0.133], steel, a, 'steel');
    // Diffused strips sit beneath the ribs, clear of mature soy.
    const bar = (t: number) => radial(1.795 * Math.cos(t), 0.42 + 1.795 * Math.sin(t), a);
    p.strut(bar((4 * tau) / 32), bar((5 * tau) / 32), 0.032, '#fff0d2', 6, 'light');
    p.box(radial(1.922, 0.29, a), [0.132, 0.076, 0.025], signal, a, 'light');
  }
  p.drum([0, 2.22, 0], 0.34, 0.136, ink);
  p.drum([0, 2.316, 0], 0.356, 0.09, porcelain, 'enamel', 16, 0.235);
  p.drum([0, 1.24, 0], 0.085, 1.65, cool);
  p.drum([0, 1.91, 0], 0.47, 0.073, steel);
  p.drum([0, 1.862, 0], 0.42, 0.025, yellow, 'light');
  // The feed hopper stays fixed while the overhead picker swivels on the mast.
  p.drum([0, 0.79, 0.27], 0.063, 0.72, steel);
  p.drum([0, 1.162, 0.27], 0.067, 0.113, teal, 'enamel', 12, 0.122);
  p.drum([0, 1.221, 0.27], 0.105, 0.008, ink);
  p.ring([0, 0.57, 0], 2.4, 0.125, teal, 24);
  for (const { x, y: h, z } of soySockets) {
    p.drum([x, (h + 0.43) / 2, z], 0.245, h - 0.43, porcelain, 'enamel', 10, 0.283);
    p.drum([x, h, z], 0.29, 0.072, teal, 'enamel', 10);
    p.drum([x, h + 0.04, z], 0.245, 0.03, ink, 'steel', 10);
  }
}

// Cache only local CPU geometry, bounded to three shapes per growth step.
// Each placement transforms a copy, leaving the other trays and previews alone.
const soyShapes = new Map<number, VertexData>();
function cropShape(second: number, cup: number) {
  const variant = cup % 3;
  const key = second * 3 + variant;
  let shape = soyShapes.get(key);
  if (!shape) {
    shape = soySpecimen(second / (SOY_SECONDS - 1), variant);
    soyShapes.set(key, shape);
  }
  const { x, y, z, outer } = soySockets[cup];
  // Allow for the thickness of the curved supports inside the glass.
  const scale = (outer ? 0.46 : 0.45) + 0.018 * Math.sin(3.7 * cup);
  const frame = Matrix.Compose(
    new Vector3(scale, scale, scale),
    rotation(cup * 2.4),
    new Vector3(x, y + 0.064, z)
  );
  return shape.clone().transform(frame);
}

export function soyCanopy(root: TransformNode) {
  let mesh: Mesh | undefined;
  let key = '';
  return (progress: number | undefined, planted: number[]) => {
    if (progress === undefined) {
      if (mesh) mesh.isVisible = false;
      key = '';
      return;
    }
    const second = Math.min(SOY_SECONDS - 1, Math.floor(progress));
    const next = second + '/' + planted.join(',');
    if (key === next) return;
    key = next;
    if (!mesh) {
      mesh = new Mesh(root.name + '_soy', root.getScene());
      mesh.parent = root;
      mesh.metadata = { decorative: true };
      mesh.isPickable = mesh.checkCollisions = false;
      mesh.receiveShadows = true;
      const mat = new PBRMaterial(mesh.name + '_mat', root.getScene());
      mat.backFaceCulling = false;
      mat.twoSidedLighting = true;
      mat.roughness = 0.72;
      mat.emissiveColor = new Color3(0.027, 0.095, 0.011);
      registerGrowLight(root, mat);
      detailSurface(mat, 'leaf');
      mesh.material = mat;
      mesh.onDisposeObservable.addOnce(() => mat.dispose());
    }
    mesh.isVisible = true;
    const p = new Parts(false);
    for (const { x, y, z } of soySockets) p.drum([x, y + 0.057, z], 0.232, 0.014, '#70442d', 'leaf', 10);
    const [base, ...others] = p.batches.get('leaf')!;
    for (const i of planted) others.push(cropShape(second, i));
    base.merge(others).applyToMesh(mesh);
  };
}

function storage(p: Parts) {
  // Two independent 1.56 m transit cases on a forklift pallet. The gauge
  // service mounts its live controls against the bezels at z = ±1.11 m.
  p.casing([0, 0.11, 0], [3.5, 0.22, 2.2], 0.12, ink, 'steel');
  for (const x of [-0.85, 0.85]) {
    const accent = x < 0 ? orange : teal;
    p.casing([x, 0.727, 0], [1.52, 1.052, 2], 0.144, porcelain);
    p.casing([x, 1.217, 0], [1.563, 0.104, 2.054], 0.156, ink, 'steel');
    p.casing([x, 1.321, 0], [1.57, 0.144, 2.06], 0.16, cool, 'enamel', 0.076);
    p.box([x, 1.392, 0], [0.925, 0.043, 1.625], steel, 0, 'steel');
    for (let i = -3; i <= 3; i++)
      p.marking([x, 1.416, i * 0.21], 0.856, 0.068, ink, deck(), 'steel');
    for (const side of [-1, 1]) {
      const z = side * 1.015,
        face = rotation(side < 0 ? Math.PI : 0);
      p.box([x + 0.569 * side, 0.766, 0], [0.122, 1.134, 2.066], ink, 0, 'steel');
      p.box([x + 0.569 * side, 1.385, 0], [0.122, 0.07, 1.89], accent);
      p.box([x, 0.79, z], [0.808, 0.449, 0.17], steel, 0, 'steel');
      p.box([x, 0.79, side * 1.096], [0.71, 0.34, 0.016], ink);
      p.marking([x, 0.902, side * 1.106], 0.41, 0.027, signal, face, 'light');
      p.marking([x, 0.771, side * 1.106], 0.472, 0.06, cool, face);
      p.box([x, 0.479, z], [0.497, 0.069, 0.084], accent);
      p.marking([x, 0.357, side * 1.003], 0.34, 0.084, ink, face, 'steel');
      for (let i = 0; i < 7; i++)
        p.marking(
          [x - 0.117 + i * 0.039, 0.357, side * 1.006],
          i % 3 ? 0.011 : 0.026,
          0.069,
          porcelain,
          face
        );
      for (const sign of [-1, 1]) {
        // Recessed forks, locking dogs and enamel lift marks.
        const cx = x + sign * 0.568;
        p.marking([x + sign * 0.39, 0.112, side * 1.101], 0.323, 0.124, '#131922', face, 'steel');
        p.box([cx, 1.024, side * 1.052], [0.18, 0.334, 0.074], accent);
        p.box([cx, 1.046, side * 1.09], [0.084, 0.16, 0.038], cool, 0, 'steel');
        for (let i = 0; i < 3; i++)
          p.marking([cx, 0.36 + 0.076 * i, side * 1.036], 0.086, 0.033, yellow, face);
      }
      const end = rotation((side * Math.PI) / 2);
      p.marking([x + side * 0.762, 0.756, 0], 1.5, 0.687, steel, end, 'steel');
      for (let i = -3; i <= 3; i++) {
        p.box([x + side * 0.775, 0.757, i * 0.21], [0.06, 0.764, 0.069], cool, 0, 'steel');
      }
      p.marking([x + side * 0.763, 0.755, -0.525], 0.117, 0.562, accent, end);
    }
  }
}

function landing(p: Parts) {
  p.profile(
    [
      [0, 3.84, ink],
      [0.12, 4, steel],
      [0.22, 4, ink],
      [0.29, 3.71, cool],
      [0.3, 3.5, steel],
    ],
    40
  );
  // Deck panels, guidance paint and four recessed thrust grates. The lander
  // still has the original clear pad and the same .30 m support plane.
  for (let i = 0; i < 32; i++) {
    const a = (i * tau) / 32,
      face = deck(a);
    p.marking(radial(3.29, 0.307, a), 0.548, 0.137, i % 4 ? porcelain : yellow, face);
    p.marking(radial(2.39, 0.302, a), 0.024, 2.144, ink, face, 'steel');
    p.marking(radial(1.51, 0.305, a), 0.285, 0.049, ink, face, 'steel');
    if (i % 2 === 0) {
      p.box(radial(3.77, 0.294, a), [0.437, 0.062, 0.127], ink, a, 'steel');
      p.marking(radial(3.77, 0.327, a), 0.349, 0.066, signal, face, 'light');
    }
    if (i % 8 === 4) {
      const [x, , z] = radial(3.68, 0, a);
      p.drum([x, 0.337, z], 0.255, 0.14, steel, 'steel', 8, 0.202);
      p.drum([x, 0.607, z], 0.131, 0.51, ink, 'steel', 8, 0.098);
      p.drum([x, 0.891, z], 0.144, 0.12, orange, 'enamel', 8);
      p.drum([x, 0.997, z], 0.121, 0.11, signal, 'light', 8);
      p.drum([x, 1.055, z], 0.142, 0.031, steel, 'steel', 8);
      p.marking(radial(2.254, 0.306, a), 0.91, 0.859, ink, face, 'steel');
      for (let k = -3; k <= 3; k++)
        p.marking(radial(2.254 + k * 0.111, 0.308, a), 0.82, 0.048, cool, face, 'steel');
    }
    if (i % 4 === 2) {
      p.box(radial(2.91, 0.303, a), [0.28, 0.024, 0.217], ink, a, 'steel');
      p.marking(radial(2.91, 0.318, a), 0.184, 0.058, orange, face);
    }
  }
  for (const x of [-0.815, 0.815]) p.marking([x, 0.308, 0], 0.32, 2.36, porcelain, deck());
  p.marking([0, 0.308, 0], 1.312, 0.315, porcelain, deck());
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    for (const r of [1.884, 2.284, 2.684]) {
      for (const s of [-1, 1]) {
        const pt = radial(r, 0.311, a);
        pt[0] += s * 0.155 * Math.cos(a);
        pt[2] -= s * 0.155 * Math.sin(a);
        p.marking(pt, 0.347, 0.101, yellow, deck(a - s * 0.47));
      }
    }
  }
}

function excavator(p: Parts) {
  // Twin track units, suspended rollers, and a powered head above the live bit.
  for (const s of [-1, 1]) {
    p.box([s * 0.9, 0.28, 0], [0.52, 0.5, 2.28], ink, 0, 'steel');
    for (let j = -5; j <= 5; j++)
      for (const y of [0.04, 0.52])
        p.box([s * 0.9, y, j * 0.227], [0.555, 0.08, 0.178], steel, 0, 'steel');
    for (let j = -2; j <= 2; j++) {
      const z = j * 0.476;
      p.strut([s * 1.13, 0.285, z], [s * 1.206, 0.285, z], 0.195, steel, 12, 'steel', Mesh.CAP_END);
      p.strut(
        [s * 1.19, 0.285, z],
        [s * 1.237, 0.285, z],
        0.113,
        j % 2 ? orange : cool,
        8,
        'enamel',
        Mesh.CAP_END
      );
    }
    p.box([s * 0.88, 0.63, 0], [0.62, 0.129, 2.46], orange);
    p.box([s * 0.77, 0.9, -0.31], [0.24, 0.38, 1.01], steel, 0, 'steel');
    for (let i = 0; i < 6; i++)
      p.box([s * 0.9, 0.91, -0.68 + i * 0.14], [0.036, 0.257, 0.062], ink);
    p.strut([s * 0.63, 1.1, 0.29], [s * 0.139, 2.38, 0.66], 0.072, steel);
    p.strut([s * 0.63, 1.1, 0.29], [s * 0.385, 1.74, 0.473], 0.104, orange, 10, 'enamel');
    p.box([s * 0.48, 1, -0.937], [0.28, 0.106, 0.044], signal, 0, 'light');
    p.strut([s * 0.162, 2.451, 0.654], [s * 0.253, 2.451, 0.654], 0.132, ink, 10);
    p.strut([s * 0.242, 2.451, 0.654], [s * 0.273, 2.451, 0.654], 0.072, cool, 8);
    const side = rotation((s * Math.PI) / 2);
    p.marking([s * 0.243, 2.486, 1.118], 0.62, 0.143, ink, side, 'steel');
    for (let i = 0; i < 5; i++)
      p.marking(
        [s * 0.246, 2.486, 0.89 + i * 0.117],
        0.044,
        0.118,
        yellow,
        rotation((s * Math.PI) / 2, 0, -0.41)
      );
    p.strut([s * 0.193, 1.661, 0.651], [s * 0.286, 1.661, 0.651], 0.117, steel, 8);
    p.box([s * 0.187, 1.837, 0.647], [0.056, 0.647, 0.211], ink);
    p.box([s * 0.219, 1.825, 0.644], [0.018, 0.507, 0.094], cool, 0, 'steel');
  }
  p.casing([0, 0.81, 0], [1.684, 0.68, 1.85], 0.21, cool);
  p.box([0, 1.2, -0.18], [1.19, 0.19, 1.01], ink, 0, 'steel');
  p.drum([0, 1.41, -0.18], 0.395, 0.288, porcelain, 'enamel');
  p.drum([0, 1.58, -0.18], 0.34, 0.056, orange, 'enamel');
  p.box([0, 1.865, 0.65], [0.38, 1.59, 0.45], steel, 0, 'steel');
  p.box([0, 1.9, 0.399], [0.192, 1.531, 0.07], orange);
  p.box([0, 2.48, 1.104], [0.48, 0.321, 1.2], orange);
  // Rear processing hopper gives the bucket a visible unload destination.
  p.box([0.15, 1.04, -1.3], [1.25, 0.12, 0.8], ink, 0, 'steel');
  for (const x of [-0.5, 0.8]) p.box([x, 1.3, -1.3], [0.1, 0.5, 0.9], orange);
  for (const z of [-1.75, -0.85]) p.box([0.15, 1.3, z], [1.4, 0.5, 0.1], orange);
  p.hose(
    [
      [0.3, 1.11, 0.07],
      [0.3, 2.57, 0.589],
      [0.3, 2.69, 0.651],
      [0.3, 2.74, 0.793],
      [0.3, 2.74, 1.287],
      [0.282, 2.709, 1.423],
      [0.19, 2.55, 1.45],
    ],
    0.048,
    ink
  );
}

function hauler(p: Parts) {
  p.box([0, 0.54, -0.04], [1.44, 0.34, 2.729], ink, 0, 'steel');
  p.box([0, 0.785, 0.3], [1.76, 0.18, 2.09], steel, 0, 'steel');
  for (const s of [-1, 1]) {
    for (const z of [-0.9, 0, 0.9])
      p.strut([s * 0.53, 0.45, z], [s * 0.95, 0.325, z], 0.125, cool, 8, 'steel', Mesh.NO_CAP);
    p.box([s * 0.821, 1.087, 0.3], [0.126, 0.548, 2.071], orange);
    p.box([s * 0.821, 1.385, 0.3], [0.164, 0.078, 2.147], cool, 0, 'steel');
    for (let k = -2; k <= 2; k++)
      p.box(
        [s * 0.892, 1.086, 0.3 + 0.409 * k],
        [0.056, 0.55, 0.087],
        steel,
        0,
        'steel',
        -s * 0.096
      );
    const face = rotation((s * Math.PI) / 2);
    for (let k = -2; k < 2; k++) {
      const z = 0.3 + 0.409 * (k + 0.5);
      p.marking([s * 0.886, 1.083, z], 0.276, 0.377, '#b6451d', face);
      p.marking([s * 0.889, 1.102, z], 0.209, 0.296, orange, face);
    }
    p.marking([s * 0.68, 0.983, 1.348], 0.16, 0.18, '#ce3b21', rotation());
    p.marking([s * 0.68, 0.954, 1.351], 0.131, 0.032, yellow, rotation());
    p.box([s * 0.517, 0.798, 1.364], [0.26, 0.097, 0.102], steel, 0, 'steel');
    p.box([s * 0.774, 0.837, -1.017], [0.32, 0.242, 0.926], porcelain);
    p.box([s * 0.616, 0.893, -1.507], [0.285, 0.134, 0.047], signal, 0, 'light');
    p.strut([s * 0.607, 1.075, -1.406], [s * 0.58, 1.574, -1.329], 0.057, cool);
  }
  p.box([0, 1.08, 1.29], [1.58, 0.56, 0.11], orange);
  p.box([0, 1.08, -0.694], [1.58, 0.56, 0.11], steel);
  p.casing([0, 1.005, -1.096], [1.54, 0.317, 0.801], 0.12, porcelain);
  p.casing([0, 1.326, -1.074], [1.376, 0.398, 0.681], 0.136, '#213c4d', 'steel', 0.067);
  p.casing([0, 1.569, -1.074], [1.464, 0.115, 0.802], 0.147, porcelain, 'enamel', 0.061);
  for (let i = -3; i <= 3; i++)
    p.marking([i * 0.079, 1.006, -1.499], 0.042, 0.19, ink, rotation(Math.PI));
  for (let i = 0; i < 6; i++)
    p.marking([-0.606, 1.63, -1.28 + i * 0.077], 0.09, 0.042, steel, deck());
  p.box([0, 1.327, -1.382], [0.72, 0.048, 0.065], signal, 0, 'light');
  p.box([0, 0.712, -1.497], [1.655, 0.145, 0.102], steel, 0, 'steel');
  p.drum([0, 1.667, -1.052], 0.191, 0.116, steel);
  p.drum([0, 1.76, -1.052], 0.143, 0.08, orange, 'enamel');
}

// Permanent equipment on the service worktops. Their dimensions match a
// hand-carried maintenance case and a compact spool of drawn wire.
function repairCase(p: Parts, x: number, z: number) {
  p.casing([x, 1.082, z], [0.493, 0.184, 0.295], 0.037, ink, 'steel');
  p.casing([x, 1.203, z], [0.503, 0.101, 0.302], 0.034, orange, 'enamel', 0.027);
  for (const s of [-1, 1]) {
    p.box([x + s * 0.162, 1.157, z + 0.153], [0.045, 0.109, 0.019], cool, 0, 'steel');
    p.box([x + s * 0.076, 1.276, z], [0.022, 0.071, 0.033], steel, 0, 'steel');
  }
  p.box([x, 1.314, z], [0.186, 0.029, 0.033], ink, 0, 'steel');
  p.marking([x, 1.093, z + 0.15], 0.12, 0.031, porcelain, rotation());
  p.marking([x, 1.092, z + 0.151], 0.031, 0.11, porcelain, rotation());
}

function wireReel(p: Parts, x: number, z: number) {
  const copper = '#d98245';
  p.profile(
    [
      [0.992, 0.169, steel],
      [1.022, 0.169, ink],
      [1.029, 0.13, cool],
      [1.091, 0.13, copper],
      [1.097, 0.127, ink],
      [1.161, 0.13, copper],
      [1.167, 0.127, ink],
      [1.213, 0.13, copper],
      [1.22, 0.17, cool],
      [1.245, 0.17, steel],
      [1.251, 0.072, ink],
      [1.269, 0.06, cool],
    ],
    10,
    x,
    z
  );
  p.drum([x, 1.269, z], 0.037, 0.007, ink, 'steel', 8);
}

function serviceBay(p: Parts) {
  p.casing([0, 0.11, 0], [4.8, 0.22, 3.8], 0.191, ink, 'steel');
  for (const s of [-1, 1]) {
    const x = s * 2.14;
    p.box([x, 0.29, 0], [0.329, 0.173, 3.578], orange);
    p.box([x, 1.65, 0], [0.323, 2.594, 0.48], porcelain);
    p.casing([x, 1.16, 0], [0.442, 1.67, 0.704], 0.081, steel, 'steel');
    for (const dir of [-1, 1]) {
      const face = rotation(dir < 0 ? Math.PI : 0);
      p.box([x, 1.688, dir * 0.372], [0.351, 0.412, 0.044], ink);
      p.marking([x, 1.748, dir * 0.397], 0.272, 0.151, signal, face, 'light');
      for (let j = 0; j < 6; j++)
        p.marking([x, 0.62 + j * 0.106, dir * 0.355], 0.27, 0.047, ink, face, 'steel');
      p.marking([x, 2.381, dir * 0.244], 0.086, 0.546, teal, face);
    }
    p.strut([x, 2.079, 0], [s * 1.385, 2.934, 0], 0.11, orange, 8, 'enamel');
    p.hose(
      [
        [x, 1.61, -0.221],
        [x, 1.45, -0.539],
        [x, 1.043, -0.853],
        [x, 0.731, -0.941],
        [x, 0.618, -0.819],
        [x, 0.729, -0.621],
        [x, 1.126, -0.312],
      ],
      0.052,
      ink
    );
    // Isolator and high-current charge connector in the rear face.
    p.strut([x, 1.285, -0.302], [x, 1.285, -0.445], 0.113, orange, 10, 'enamel', Mesh.CAP_END);
    p.strut([x, 1.285, -0.44], [x, 1.285, -0.473], 0.081, ink, 10, 'steel', Mesh.CAP_END);
    for (let i = 0; i < 3; i++)
      p.marking(
        [x + 0.038 * Math.sin((i * tau) / 3), 1.285 + 0.038 * Math.cos((i * tau) / 3), -0.476],
        0.016,
        0.023,
        cool,
        rotation(Math.PI),
        'steel'
      );
    // Bench over the outside rail. Avoid the 3.1 m swept lane.
    p.box([x, 0.657, 0.675], [0.344, 0.573, 0.501], steel, 0, 'steel');
    p.box([x, 0.962, 0.701], [0.518, 0.076, 0.591], cool, 0, 'steel');
    if (s < 0) repairCase(p, x, 0.752);
    else wireReel(p, x, 0.752);
    for (let j = -5; j <= 5; j++)
      p.marking([s * 1.032, 0.223, j * 0.326], 0.708, 0.252, steel, deck(), 'steel');
    p.marking([s * 1.56, 0.223, 0], 0.061, 3.715, yellow, deck());
    p.marking([s * 0.56, 0.223, 0], 0.055, 3.393, signal, deck(), 'light');
    for (let i = 0; i < 6; i++)
      for (const dir of [-1, 1])
        p.marking(
          [s * (0.715 + i * 0.174), 2.95, dir * 0.289],
          0.086,
          0.291,
          orange,
          rotation(dir < 0 ? Math.PI : 0, 0, s * dir * 0.33)
        );
  }
  p.casing([0, 2.95, 0], [4.745, 0.34, 0.569], 0.117, ink, 'steel');
  p.box([0, 2.759, 0], [2.994, 0.074, 0.212], signal, 0, 'light');
  p.box([0, 2.95, 0], [1.03, 0.259, 0.621], porcelain);
  p.box([0, 2.96, 0], [0.78, 0.101, 0.663], teal);
}

function foundation(p: Parts) {
  // The construction solver assumes a clear, flat 0.32 m deck.
  p.profile(
    [
      [0, 4.5, ink],
      [0.09, 4.5, ink],
      [0.14, 4.42, steel],
      [0.24, 4.42, steel],
      [0.28, 4.46, ink],
      [0.281, 4.3, ink],
      [0.32, 4.3, cool],
    ],
    8
  );
  for (let i = 0; i < 8; i++) {
    const a = (i * tau) / 8,
      side = a + tau / 16;
    p.box(radial(4.054, 0.29, side), [2.43, 0.059, 0.122], ink, side);
    for (let j = -4; j <= 4; j++) {
      const x = j * 0.246;
      p.box(
        [
          4.05 * Math.sin(side) + x * Math.cos(side),
          0.314,
          4.05 * Math.cos(side) - x * Math.sin(side),
        ],
        [0.17, 0.012, 0.11],
        j % 2 ? yellow : steel,
        side
      );
    }
    p.box(radial(4.21, 0.278, a), [0.33, 0.108, 0.352], ink, a);
    for (const t of [-0.022, 0.022])
      p.drum(radial(4.145, 0.336, a + t), 0.042, 0.028, cool, 'steel', 6);
    if (i % 2) {
      p.drum(radial(4.25, 0.47, a), 0.112, 0.34, steel, 'steel', 8, 0.08);
      p.drum(radial(4.25, 0.671, a), 0.088, 0.102, signal, 'light', 8);
      p.drum(radial(4.25, 0.733, a), 0.095, 0.027, ink, 'steel', 8);
    }
  }
}

function wheel(p: Parts) {
  p.profile(
    [
      [-0.171, 0.248, ink],
      [-0.133, 0.305, ink],
      [0.133, 0.305, ink],
      [0.171, 0.248, ink],
    ],
    16
  );
  // Both hub faces are visible through the suspension.
  p.drum([0, 0, 0], 0.19, 0.353, steel);
  p.drum([0, 0, 0], 0.153, 0.367, orange);
  p.drum([0, 0, 0], 0.087, 0.395, ink, 'steel', 8);
  for (const s of [-1, 1]) p.bolts(0.12, s * 0.185, 5, 0.018);
  for (let i = 0; i < 16; i++) {
    const a = (tau * i) / 16;
    p.box(
      radial(ROVER_WHEEL_RADIUS - 0.035 / 2, 0, a),
      [0.061, 0.29, 0.035],
      '#141b25',
      a,
      'steel'
    );
  }
}

export function buildWheels(root: TransformNode, prefix: string) {
  const tire = new Mesh(prefix + '_wheel', root.getScene());
  template('wheel').get('steel')?.applyToMesh(tire);
  const rubber = new PBRMaterial(prefix + '_rubber', root.getScene());
  rubber.roughness = 0.76;
  rubber.metallic = 0.12;
  detailSurface(rubber, 'alloy');
  tire.material = rubber;
  tire.parent = root;
  tire.rotation.z = Math.PI / 2;
  for (const x of [-0.95, 0.95])
    for (const z of [-0.9, 0, 0.9]) {
      const part = x === -0.95 && z === -0.9 ? tire : tire.createInstance(prefix + '_wheel');
      part.parent = root;
      part.position.set(x, ROVER_WHEEL_RADIUS, z);
      part.metadata = { roverWheel: true };
    }
}

const models = {
  air_terminal: airTerminal,
  carbon_vault: carbonVault,
  solar_mirror: solarMirror,
  terrain_pad: foundation,
  wheel,
  excavator,
  // The chuck slides out on its own boom when the crawler reaches a vein.
  chuck: (p: Parts) => {
    p.drum([0, -0.619, 0], 0.24, 1.03, steel);
    for (let i = 0; i < 4; i++) p.drum([0, -0.96 + 0.15 * i, 0], 0.305, 0.061, ink);
  },
  hauler,
  rover_pad: serviceBay,
  maintenance_kit: (p: Parts) => repairCase(p, 0, 0),
  water_tank: vessel,
  pipe_joint: junction,
  hydroponics: greenhouse,
  storage_depot: storage,
  ...foodModels,
  polar_harvester: harvester,
  landing_pad: landing,
};

function template(type: keyof typeof models) {
  let batches = templates.get(type);
  if (!batches) {
    const parts = new Parts(type !== 'water_tank');
    models[type](parts);
    batches = new Map();
    for (const [surface, segments] of parts.batches) {
      const [base, ...others] = segments;
      batches.set(surface, others.length ? base.merge(others) : base);
    }
    templates.set(type, batches);
  }
  return batches;
}

export function buildIndustrial(
  root: TransformNode,
  prefix: string,
  type: Exclude<keyof typeof models, 'wheel'>
) {
  const batches = template(type);
  const scene = root.getScene();
  for (const [surface, data] of batches) {
    const mesh = new Mesh(prefix + '_' + surface, scene);
    data.applyToMesh(mesh);
    mesh.parent = root;
    if (type === 'hydroponics' && surface === 'steel') {
      const planters = ringSlots.map(({ id }, i): PlanterSpan => {
        const { x, y, z, yaw } = soySockets[i * 3];
        return { id, x, y: y + 0.065, z, yaw, first: 0, end: 0, height: 0.67, radius: 0.307 };
      });
      mesh.metadata = { planters };
    }
    // The standalone kit uses the same case measured on the service worktop.
    if (type === 'maintenance_kit') mesh.position.y = -0.99;
    const mat = new PBRMaterial(prefix + '_mat_' + surface, scene);
    mesh.material = mat;
    mat.metallic = surface === 'steel' ? 0.68 : surface === 'enamel' ? 0.17 : 0;
    mat.roughness = surface === 'steel' ? 0.42 : 0.54;
    if (surface === 'mirror') {
      mat.metallic = 0.74;
      mat.roughness = 0.18;
      mat.emissiveColor = new Color3(0.065, 0.029, 0.008);
      detailSurface(mat, 'reflector');
    } else if (surface === 'glass') {
      mat.alpha = 0.21;
      mat.roughness = 0.18;
      mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
      detailSurface(mat, 'glazing');
    } else if (surface === 'light' && type === 'hydroponics') {
      mat.metadata = { growLamp: true };
      mat.emissiveColor = Color3.FromHexString('#ffe0f5').toLinearSpace();
      mat.emissiveIntensity = 1.7;
    } else if (surface === 'light') {
      mat.emissiveColor = Color3.FromHexString(signal).toLinearSpace();
      mat.emissiveIntensity = 1.36;
    } else if (type === 'hauler') {
      detailSurface(mat, 'rover');
    } else {
      // Small castings already have machined seams. Reserve the panel grid
      // for broad sheet metal, preserving the original vessel treatment.
      const cast =
        type === 'polar_harvester' ||
        type === 'excavator' ||
        type === 'chuck' ||
        type === 'pipe_joint' ||
        type === 'rover_pad' ||
        type === 'landing_pad' ||
        type === 'maintenance_kit' ||
        type === 'storage_depot';
      detailSurface(mat, type === 'terrain_pad' ? 'paving' : cast ? 'casting' : 'cladding');
    }
  }
}

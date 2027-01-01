import { Color3, Mesh, PBRMaterial, TransformNode, VertexData } from '@babylonjs/core';
import { MachineParts } from './MachineParts';

export const SOLAR_HEAD_HEIGHT = 1.95;
export const SOLAR_REACH = 1.72;
export const SOLAR_TILT = Math.PI * 0.305;
const split = 0.8,
  length = 1.45;
type Palette = {
  darkMetal: PBRMaterial;
  accentMetal: PBRMaterial;
  hull: PBRMaterial;
  cyanGlow: PBRMaterial;
  amberGlow: PBRMaterial;
};

// Thin shell: photovoltaic face, collector buses, rim and protective back.
// Vertex colours let all sixteen moving sections share a single material.
function blade(
  parent: TransformNode,
  name: string,
  start: number,
  end: number,
  material: PBRMaterial
) {
  const positions: number[] = [],
    indices: number[] = [],
    uvs: number[] = [],
    colors: number[] = [];
  const shell = [0.66, 0.72, 0.77],
    cell = [0.025, 0.12, 0.28],
    bus = [0.2, 0.42, 0.55];
  const width = (z: number) =>
    0.018 + 0.258 * Math.pow(Math.max(0, Math.sin((Math.PI * z) / length)), 0.72);
  function quad(points: number[][], color: number[], facing: number[] = [0, 1, 0]) {
    const first = positions.length / 3;
    points.forEach((p) => {
      positions.push(...p);
      colors.push(...color, 1);
      // Planar mapping in each shell face's own plane, including the thin rim.
      // The current finish uses vertex colours; keep valid mapping for future finishes.
      if (Math.abs(facing[1]) > 0) uvs.push(p[0], p[2]);
      else if (Math.abs(facing[0]) > 0) uvs.push(p[2], p[1]);
      else uvs.push(p[0], p[1]);
    });
    // Babylon's left-handed normal convention uses (p0-p1) × (p2-p1).
    const u = points[0].map((v, i) => v - points[1][i]);
    const v = points[2].map((n, i) => n - points[1][i]);
    const dot =
      (u[1] * v[2] - u[2] * v[1]) * facing[0] +
      (u[2] * v[0] - u[0] * v[2]) * facing[1] +
      (u[0] * v[1] - u[1] * v[0]) * facing[2];
    if (dot < 0) indices.push(first, first + 2, first + 1, first, first + 3, first + 2);
    else indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
  const rows = 12,
    columns = [-1, -0.94, -0.5, -0.48, 0, 0.02, 0.5, 0.52, 0.94, 1];
  for (let row = 0; row < rows; row++) {
    const a = start + ((end - start) * row) / rows;
    const b = start + ((end - start) * (row + 1)) / rows;
    for (const [lo, hi, stripe] of [
      [a, b - 0.008, false],
      [b - 0.008, b, true],
    ] as const) {
      for (let c = 0; c < columns.length - 1; c++) {
        const x = columns[c],
          y = columns[c + 1];
        const color =
          c === 0 || c === columns.length - 2 ? shell : stripe || c % 2 === 0 ? bus : cell;
        quad(
          [
            [x * width(lo), 0.028, lo - start],
            [x * width(hi), 0.028, hi - start],
            [y * width(hi), 0.028, hi - start],
            [y * width(lo), 0.028, lo - start],
          ],
          color
        );
      }
    }
    quad(
      [
        [-width(a), -0.028, a - start],
        [width(a), -0.028, a - start],
        [width(b), -0.028, b - start],
        [-width(b), -0.028, b - start],
      ],
      shell,
      [0, -1, 0]
    );
    for (const s of [-1, 1])
      quad(
        [
          [s * width(a), -0.028, a - start],
          [s * width(b), -0.028, b - start],
          [s * width(b), 0.028, b - start],
          [s * width(a), 0.028, a - start],
        ],
        shell,
        [s, 0, 0]
      );
  }
  for (const z of [start, end])
    quad(
      [
        [-width(z), -0.028, z - start],
        [-width(z), 0.028, z - start],
        [width(z), 0.028, z - start],
        [width(z), -0.028, z - start],
      ],
      shell,
      [0, 0, z === start ? -1 : 1]
    );
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.colors = colors;
  data.uvs = uvs;
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  data.normals = normals;
  const mesh = new Mesh(name, parent.getScene());
  data.applyToMesh(mesh);
  mesh.material = material;
  mesh.parent = parent;
  material.backFaceCulling = true;
  return mesh;
}

export function buildSolarFlower(root: TransformNode, prefix: string, palette: Palette) {
  const scene = root.getScene(),
    p = new MachineParts(root);
  const { darkMetal: base, accentMetal: steel, hull, cyanGlow: light, amberGlow: amber } = palette;
  p.drum(base, [0, 0.09, 0], 1.25, 0.18, 0.93, 8);
  p.drum(steel, [0, 0.21, 0], 0.68, 0.08, 0.59);
  p.drum(base, [0, 0.375, 0], 0.385, 0.27, 0.34);
  p.drum(hull, [0, 1.1, 0], 0.25, 1.5, 0.19);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    p.drum(steel, [Math.cos(a) * 0.397, 0.204, Math.sin(a) * 0.397], 0.063, 0.052, 0.063, 6);
  }
  p.drum(base, [0, 1.77, 0], 0.4, 0.16);
  p.drum(light, [0, 1.79, 0], 0.412, 0.024);
  p.finish('solar-pedestal');
  const head = new TransformNode(prefix + '_solar_head', scene);
  head.parent = root;
  head.position.y = SOLAR_HEAD_HEIGHT;
  const hub = new MachineParts(head);
  hub.drum(steel, [0, 0, 0], 0.53, 0.16);
  hub.drum(base, [0, 0.1, 0], 0.36, 0.07);
  hub.finish('solar-hub');
  const material = new PBRMaterial(prefix + '_petal_shell', scene);
  material.albedoColor = Color3.White();
  material.metallic = 0.52;
  material.roughness = 0.36;
  const prototypes = new Map<string, Mesh[]>();
  function repeated(parent: TransformNode, key: string, build: () => void) {
    const sources = prototypes.get(key);
    if (sources)
      sources.forEach((source, n) => {
        const instance = source.createInstance(parent.name + '_' + key + n);
        instance.parent = parent;
      });
    else {
      const before = new Set(parent.getChildMeshes(true));
      build();
      prototypes.set(
        key,
        parent.getChildMeshes(true).filter((m): m is Mesh => m instanceof Mesh && !before.has(m))
      );
    }
  }
  for (let i = 0; i < 8; i++) {
    const radial = new TransformNode(prefix + '_solar_radial_' + i, scene);
    radial.parent = head;
    radial.rotation.y = (i * Math.PI) / 4;
    const inner = new TransformNode(prefix + '_solar_inner_' + i, scene);
    inner.parent = radial;
    inner.position.z = 0.22;
    repeated(inner, 'inner', () => {
      blade(inner, prefix + '_petal_inner_' + i, 0, split, material);
    });
    repeated(inner, 'hinges', () => {
      const hinges = new MachineParts(inner);
      for (const z of [0, split])
        hinges.drum(steel, [0, 0, z], 0.075, 0.24, 0.075, 10, [0, 0, Math.PI / 2]);
      hinges.finish('petal-hinges');
    });
    const outer = new TransformNode(prefix + '_solar_outer_' + i, scene);
    outer.parent = inner;
    outer.position.z = split;
    repeated(outer, 'outer', () => {
      blade(outer, prefix + '_petal_outer_' + i, split, length, material);
    });
    for (const [part, parent] of [
      ['inner', inner],
      ['outer', outer],
    ] as const) {
      const wiper = new TransformNode(prefix + '_solar_' + part + '_wiper_' + i, scene);
      wiper.parent = parent;
      wiper.position.set(0, 0.045, 0.08);
      repeated(wiper, 'wiper', () => {
        const brush = new MachineParts(wiper);
        brush.box(base, [0, 0, 0], [0.3, 0.028, 0.035]);
        brush.box(steel, [0, 0.022, 0], [0.3, 0.02, 0.02]);
        brush.finish('petal-wiper', undefined, [[base, steel]]);
      });
    }
  }
  const spindle = new TransformNode(prefix + '_solar_spindle', scene);
  spindle.parent = head;
  const guide = new MachineParts(spindle);
  guide.drum(steel, [0, 0.5, 0], 0.09, 1, 0.09, 12);
  guide.finish('cap-guide');
  const cap = new TransformNode(prefix + '_solar_cap', scene);
  cap.parent = head;
  const top = new MachineParts(cap);
  top.drum(hull, [0, 0.13, 0], 0.4, 0.13, 0.25, 16);
  top.finish('solar-cap');
  const cleaner = new TransformNode(prefix + '_solar_cleaner', scene);
  cleaner.parent = head;
  const brush = new MachineParts(cleaner);
  brush.drum(base, [0, 0.22, 0], 0.37, 0.045, 0.37, 16);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    brush.link(
      amber,
      [Math.sin(a) * 0.15, 0.23, Math.cos(a) * 0.15],
      [Math.sin(a) * 0.34, 0.23, Math.cos(a) * 0.34],
      0.026
    );
  }
  brush.finish('solar-brush');
  return head;
}

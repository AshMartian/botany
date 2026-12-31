import {
  CreateBoxVertexData,
  CreateCylinderVertexData,
  CreatePlaneVertexData,
  Matrix,
  Mesh,
  PBRMaterial,
  Quaternion,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';

export type Point = [number, number, number];
const up = Vector3.Up();
const one = Vector3.One();

// Planar panels run from centimetre-wide rails to multi-storey facades.
// One UV spans 3 m. The shared alloy detail map then repeats once per metre.
// Preserve original wrap coordinates on smooth cylinder barrels.
function metricPanels(data: VertexData) {
  const { positions: p, normals: n, uvs: uv } = data;
  if (!p || !n || !uv) return;
  for (let start = 0, end = 0; start < p.length; start = end) {
    const nx = n[start],
      ny = n[start + 1],
      nz = n[start + 2];
    end = start + 3;
    while (end < p.length && n[end] === nx && n[end + 1] === ny && n[end + 2] === nz) end += 3;
    if (end - start < 9) continue;
    // A tangent basis in the face plane avoids stretching sloping roofs.
    const vertical = Math.abs(ny) < 0.707;
    const inv = 1 / Math.sqrt(nx * nx + (vertical ? nz * nz : ny * ny));
    if (!Number.isFinite(inv)) continue;
    const ux = (vertical ? nz : ny) * inv,
      uy = vertical ? 0 : -nx * inv,
      uz = vertical ? -nx * inv : 0;
    const vx = ny * uz - nz * uy,
      vy = nz * ux - nx * uz,
      vz = nx * uy - ny * ux;
    for (let i = start; i < end; i += 3) {
      const x = p[i],
        y = p[i + 1],
        z = p[i + 2],
        j = (i / 3) * 2;
      uv[j] = (x * ux + y * uy + z * uz) / 3;
      uv[j + 1] = (x * vx + y * vy + z * vz) / 3;
    }
  }
}

type Weathering = (
  material: PBRMaterial,
  positions: ArrayLike<number>,
  positionIndex: number,
  colors: Float32Array,
  colorIndex: number
) => void;

/** Author in metres in the assembly's local frame. Only the finished batches become scene meshes. */
export class MachineParts {
  private batches = new Map<PBRMaterial, VertexData[]>();
  constructor(private parent: TransformNode) {}

  private add(material: PBRMaterial, data: VertexData, at: Point, rotation: Quaternion) {
    const batch = this.batches.get(material) ?? [];
    data.transform(Matrix.Compose(one, rotation, Vector3.FromArray(at)));
    batch.push(data);
    this.batches.set(material, batch);
  }

  box(
    material: PBRMaterial,
    at: Point,
    [width, height, depth]: Point,
    rotation: Point = [0, 0, 0]
  ) {
    this.add(
      material,
      CreateBoxVertexData({ width, height, depth }),
      at,
      Quaternion.FromEulerAngles(...rotation)
    );
  }

  // Flush paint, vents and stencils need only their outward face. At yaw
  // zero Babylon planes face -Z. Keep them in the same static material batch.
  panel(material: PBRMaterial, at: Point, width: number, height: number, yaw = 0, roll = 0) {
    this.add(
      material,
      CreatePlaneVertexData({ width, height }),
      at,
      Quaternion.FromEulerAngles(0, yaw, roll)
    );
  }

  // A flush, single-sided marking on an upward-facing panel, in local X/Z.
  stencil(material: PBRMaterial, at: Point, points: [number, number][], indices: number[]) {
    const data = new VertexData();
    data.positions = points.flatMap(([x, z]) => [x, 0, z]);
    data.normals = points.flatMap(() => [0, 1, 0]);
    data.uvs = points.flat();
    data.indices = indices;
    this.add(material, data, at, Quaternion.Identity());
  }

  // Form the clipped corners from an octagonal section before rotating it into place.
  casing(
    material: PBRMaterial,
    at: Point,
    [width, height, depth]: Point,
    bevel = 0.05,
    turn = 0,
    horizontal = false
  ) {
    const data = CreateCylinderVertexData({ height: depth, diameter: 2, tessellation: 8 });
    data.transform(Matrix.RotationY(Math.PI / 8));
    const v = data.positions;
    if (!v) return;
    const cut = Math.min(bevel, width * 0.4, height * 0.4);
    for (let i = 0; i < v.length; i += 3) {
      if (Math.abs(v[i]) + Math.abs(v[i + 2]) < 0.01) continue;
      v[i] = Math.sign(v[i]) * (width / 2 - (Math.abs(v[i]) > 0.7 ? 0 : cut));
      v[i + 2] = Math.sign(v[i + 2]) * (height / 2 - (Math.abs(v[i + 2]) > 0.7 ? 0 : cut));
    }
    const q = Quaternion.RotationAxis(Vector3.Forward(), turn).multiply(
      Quaternion.RotationAxis(Vector3.Right(), Math.PI / 2)
    );
    this.add(material, data, at, horizontal ? Quaternion.Identity() : q);
  }

  drum(
    material: PBRMaterial,
    at: Point,
    diameter: number,
    height: number,
    top = diameter,
    sides = 12,
    rotation: Point = [0, 0, 0],
    cap = Mesh.CAP_ALL
  ) {
    this.add(
      material,
      CreateCylinderVertexData({
        height,
        diameterTop: top,
        diameterBottom: diameter,
        tessellation: sides,
        cap,
      }),
      at,
      Quaternion.FromEulerAngles(...rotation)
    );
  }

  // Bend an open cylinder, preserving its wall thickness, UV seam and end
  // profiles. Centre is the bend centre. The lower end meets a vertical pipe.
  elbow(material: PBRMaterial, centre: Point, side: -1 | 1, radius: number, diameter: number) {
    const data = CreateCylinderVertexData({
      height: 1,
      diameter,
      tessellation: 12,
      subdivisions: 6,
      cap: Mesh.NO_CAP,
    });
    const positions = data.positions,
      normals = data.normals;
    if (!positions || !normals) return;
    for (let i = 0; i < positions.length; i += 3) {
      const angle = ((positions[i + 1] + 0.5) * Math.PI) / 2;
      const x = positions[i] + side * radius;
      positions[i] = x * Math.cos(angle);
      positions[i + 1] = x * side * Math.sin(angle);
      normals[i + 1] = normals[i] * side * Math.sin(angle);
      normals[i] *= Math.cos(angle);
    }
    this.add(material, data, centre, Quaternion.Identity());
  }

  link(material: PBRMaterial, start: Point, end: Point, diameter: number, depth?: number) {
    const span = Vector3.FromArray(end).subtractInPlace(Vector3.FromArray(start));
    const height = span.length();
    const angle = Quaternion.FromUnitVectorsToRef(up, span.normalize(), Quaternion.Identity());
    const section = depth
      ? CreateBoxVertexData({ height, width: diameter, depth })
      : CreateCylinderVertexData({ height, diameter, tessellation: 8 });
    this.add(
      material,
      section,
      [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2, (start[2] + end[2]) / 2],
      angle
    );
  }

  // Taper with a narrow tip; rotating all three as one hub keeps the blades in phase.
  foil(
    material: PBRMaterial,
    angle: number,
    start: number,
    end: number,
    rootWidth: number,
    tipWidth: number
  ) {
    const data = CreateBoxVertexData({ width: 1, height: 1, depth: 0.055 });
    const v = data.positions;
    if (!v) return;
    for (let i = 0; i < v.length; i += 3) {
      const y = v[i + 1] > 0 ? end : start;
      const pitch = 0.36 - 0.1 * y,
        x = v[i] * (v[i + 1] > 0 ? tipWidth : rootWidth),
        z = v[i + 2];
      v[i] = x * Math.cos(pitch) + z * Math.sin(pitch) + y * y * 0.024;
      v[i + 1] = y;
      v[i + 2] = z * Math.cos(pitch) - x * Math.sin(pitch);
    }
    if (data.indices && data.normals) VertexData.ComputeNormals(v, data.indices, data.normals);
    this.add(material, data, [0, 0, 0], Quaternion.RotationAxis(Vector3.Forward(), angle));
  }

  finish(label: string, weather?: Weathering, paints: readonly [PBRMaterial, PBRMaterial][] = []) {
    // Append matching non-emissive paint to its substrate before the merge.
    // Preserve the pigment in linear vertex colors alongside baked dust.
    for (const [paint, base] of paints) {
      const batch = this.batches.get(base),
        panels = this.batches.get(paint);
      if (!batch || !panels || base === paint) continue;
      const first = batch.reduce((n, d) => n + (d.positions?.length ?? 0), 0);
      batch.push(...panels);
      this.batches.delete(paint);
      const source = paint.albedoColor,
        target = base.albedoColor;
      const tint = {
        r: source.r / Math.max(1e-5, target.r),
        g: source.g / Math.max(1e-5, target.g),
        b: source.b / Math.max(1e-5, target.b),
      };
      const previous = weather;
      weather = (material, positions, i, colors, j) => {
        previous?.(material, positions, i, colors, j);
        if (material !== base || i < first) return;
        colors[j] *= tint.r;
        colors[j + 1] *= tint.g;
        colors[j + 2] *= tint.b;
      };
    }
    for (const [material, [first, ...rest]] of this.batches) {
      const data = rest.length ? first.merge(rest) : first;
      const mesh = new Mesh(
        this.parent.name + '_' + label + '_' + material.name.split('_').pop(),
        this.parent.getScene()
      );
      const v = data.positions,
        n = data.normals;
      if (
        v &&
        n &&
        material.emissiveColor.r + material.emissiveColor.g + material.emissiveColor.b < 0.1
      ) {
        if (!material.albedoTexture) metricPanels(data);
        const colors = new Float32Array((4 * v.length) / 3);
        for (let i = 0, j = 0; i < v.length; i += 3, j += 4) {
          // Iron-rich fines on low panels and darker recessed undersides. Keep this
          // baked vertex wash available when the device disables detail maps.
          const dust = Math.max(0, 1 - Math.abs(v[i + 1]) * 1.8);
          const tone =
            0.97 +
            0.12 * Math.min(0, n[i + 1]) +
            0.03 * Math.sin(v[i] * 32 + v[i + 1] * 14 + v[i + 2] * 28);
          colors[j] = tone;
          colors[j + 1] = tone - 0.14 * dust;
          colors[j + 2] = tone - 0.24 * dust;
          colors[j + 3] = 1;
          weather?.(material, v, i, colors, j);
        }
        data.colors = colors;
      }
      data.applyToMesh(mesh);
      mesh.parent = this.parent;
      mesh.material = material;
    }
  }
}

/** Existing presets use MeshBuilder. Only join opaque siblings in the same stationary frame. */
export function batchStaticParts(root: TransformNode) {
  const groups = new Map<PBRMaterial, Mesh[]>();
  for (const mesh of root.getChildMeshes(true)) {
    if (
      !(mesh instanceof Mesh) ||
      mesh.metadata ||
      mesh.getChildren().length ||
      !(mesh.material instanceof PBRMaterial) ||
      mesh.material.alpha < 1 ||
      mesh.animations.length
    )
      continue;
    const list = groups.get(mesh.material) ?? [];
    list.push(mesh);
    groups.set(mesh.material, list);
  }
  for (const [material, list] of groups) {
    if (list.length < 2) continue;
    const merged = Mesh.MergeMeshes(list, true, true);
    if (!merged) continue;
    merged.name = root.name + '_' + material.name;
    merged.material = material;
    merged.parent = root;
  }
}

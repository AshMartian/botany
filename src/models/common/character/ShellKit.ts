import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Part } from './BodyParts';
import type { Frame } from './Workshop';
export type Ring = [number, number, number, number?]; // axial offset, radii, forward offset
export type XYZ = [number, number, number];
export type Coating = 'paint' | 'trim' | 'frame' | 'light' | 'glass' | 'titanium';

export interface Surface {
  parts: Part[];
  positions: number[];
  indices: number[];
  normals: number[];
  uvs?: number[];
  rim?: number[];
  fittingStart?: number;
  joints: number[];
  weights: number[];
}

// Each loft is welded around its perimeter. Keep all rigid plates of one
// material in a single skinned draw, including the optional bolt-on fittings.
export function shellKit(d: Frame, bones: Map<string, number>) {
  let part: Part = 'head';
  const region = (key: Part) => {
    part = key;
  };
  const batches = new Map<Coating, Surface>();
  // Cap vertices have independent planar UVs and hard perimeter normals.
  const sections = new Map<number, XYZ[]>();
  const seams = new Map<Surface, number[]>();
  const tile = 0.24; // metres per relief tile
  function loft(
    bone: string,
    material: Coating,
    origin: XYZ,
    rings: Ring[],
    axis: 'x' | 'y' | 'z' = 'y',
    power = 0.7,
    segments = 16,
    tilt = 0,
    capsAt: 'both' | 'start' | 'end' = 'both',
    deform?: (p: XYZ, index: number) => XYZ
  ) {
    const id = bones.get(bone);
    if (id == null) throw Error('Missing Terr-A joint ' + bone);
    let batch = batches.get(material);
    if (!batch) {
      batch = { parts: [], positions: [], indices: [], normals: [], joints: [], weights: [] };
      if (material !== 'light' && material !== 'glass') batch.uvs = [];
      seams.set(batch, []);
      if (material === 'paint' || material === 'trim') batch.rim = [];
      batches.set(material, batch);
    }
    const { positions, indices, joints, weights, uvs, parts, rim: edgeMask } = batch;
    const repeats = Math.max(
      1,
      Math.round((Math.PI * Math.max(...rings.map((r) => r[1] + r[2]))) / tile)
    );
    const caps: number[] = [];
    const start = positions.length / 3;
    // Profile adjustment changes the shell, keeping shafts and bearing races circular.
    const rounding = d.bevel / 100;
    const panel = material === 'paint' && axis === 'y' && segments >= 24;
    const exponent =
      power === 1
        ? panel
          ? Math.min(1, 0.45 + 0.55 * rounding)
          : 1
        : Math.max(0.16, Math.min(1, power * rounding ** 1.35));
    const curve = (v: number) => (Math.abs(v) < 1e-9 ? 0 : Math.sign(v) * Math.abs(v) ** exponent);
    const key = segments * 2 + exponent;
    let section = sections.get(key);
    if (!section) {
      section = Array.from({ length: segments }, (_, i): XYZ => {
        const angle = (i * Math.PI * 2) / segments;
        return [curve(Math.cos(angle)), curve(Math.sin(angle)), i / segments];
      });
      // Arc length keeps scratches the same scale through squared corners.
      let perimeter = 0;
      for (let i = 1; i <= segments; i++) {
        const a = section[i - 1],
          b = section[i % segments];
        perimeter += Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (i < segments) b[2] = perimeter;
      }
      for (const point of section) point[2] /= perimeter;
      sections.set(key, section);
    }
    const ct = Math.cos(tilt),
      st = Math.sin(tilt);
    for (const [index, [along, w, h, offset = 0]] of rings.entries()) {
      const rim = index === 0 || index === rings.length - 1;
      for (let i = 0; i < segments; i++) {
        const u = section[i][0] * w,
          v = section[i][1] * h + offset;
        const x = axis === 'x' ? along : u;
        const y = axis === 'x' ? -u : axis === 'z' ? -v : along;
        const z = axis === 'z' ? along : v;
        const px = origin[0] + x * ct - y * st,
          py = origin[1] + x * st + y * ct,
          pz = origin[2] + z;
        if (deform) {
          const q = deform([px, py, pz], index);
          positions.push(q[0], q[1], q[2]);
        } else positions.push(px, py, pz);
        batch.parts.push(part);
        if (uvs) {
          uvs.push(section[i][2] * repeats, along / tile);
          caps.push(u / tile, v / tile);
        }
        const corner = exponent < 0.55 && i % (segments / 4) === Math.round(segments / 8);
        batch.rim?.push(rim ? 1 : corner ? 0.76 : 0);
        joints.push(id, 0, 0, 0);
        weights.push(1, 0, 0, 0);
      }
    }
    const end = start + (rings.length - 1) * segments;
    const wrap = positions.length / 3;
    function copy(vertex: number, u: number, v: number, rim: number) {
      const i = vertex * 3;
      positions.push(positions[i], positions[i + 1], positions[i + 2]);
      parts.push(part);
      edgeMask?.push(rim);
      joints.push(joints[vertex * 4], 0, 0, 0);
      weights.push(1, 0, 0, 0);
      uvs?.push(u, v);
    }
    if (uvs) {
      const pairs = seams.get(batch);
      if (!pairs) throw Error('Missing wrap seam for ' + material);
      for (let r = 0; r < rings.length; r++) {
        const vertex = start + r * segments;
        pairs.push(vertex, wrap + r);
        copy(vertex, repeats, uvs[vertex * 2 + 1], batch.rim?.[vertex] ?? 0);
      }
    }
    for (let r = 0; r < rings.length - 1; r++) {
      const row = start + r * segments;
      for (let i = 0; i < segments; i++) {
        const a = row + i;
        const b = i + 1 < segments ? a + 1 : uvs ? wrap + r : row;
        const c = i + 1 === segments && uvs ? b + 1 : b + segments;
        indices.push(a, a + segments, b, b, a + segments, c);
      }
    }
    for (const first of [start, end]) {
      if (first === start ? capsAt === 'end' : capsAt === 'start') continue;
      const cap = positions.length / 3;
      for (let i = 0; i < segments; i++) {
        const uv = (first - start + i) * 2;
        copy(first + i, caps[uv], caps[uv + 1], 0);
      }
      for (let i = 1; i < segments - 1; i++) {
        if (first === start) indices.push(cap, cap + i, cap + i + 1);
        else indices.push(cap, cap + i + 1, cap + i);
      }
    }
    // Seams and cable runs can use actual profile vertices as datums.
    // This keeps even non-circular sections aligned as the bevel changes.
    return (ring: number, step: number): XYZ => {
      const i = 3 * (start + ring * segments + ((step + segments) % segments));
      return [positions[i], positions[i + 1], positions[i + 2]];
    };
  }
  function plate(
    b: string,
    m: Coating,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    depth: number,
    tilt = 0,
    power = 0.27
  ) {
    const r = Math.min(w, h, depth) * 0.15 * (d.bevel / 100) ** 1.5;
    loft(
      b,
      m,
      [x, y, z],
      [
        [-h / 2, w / 2 - r, depth / 2 - r],
        [-h / 2 + r, w / 2, depth / 2],
        [h / 2 - r, w / 2, depth / 2],
        [h / 2, w / 2 - r, depth / 2 - r],
      ],
      'y',
      power,
      Math.min(w, h, depth) < 0.014 ? 8 : 12,
      tilt
    );
  }
  function pivot(
    b: string,
    m: Coating,
    x: number,
    y: number,
    z: number,
    r: number,
    length: number,
    axis: 'x' | 'y' | 'z' = 'x',
    top = r
  ) {
    const t = Math.min(length * 0.19, r * 0.19, top * 0.19);
    loft(
      b,
      m,
      [x, y, z],
      [
        [-length / 2, r - t, r - t],
        [-length / 2 + t, r, r],
        [length / 2 - t, top, top],
        [length / 2, top - t, top - t],
      ],
      axis,
      1,
      r < 0.019 ? 8 : r < 0.034 ? 12 : 16
    );
  }

  // Parallel-transport the cross section along a polyline. The same sweep
  // produces shoulder hydraulics, rounded rails and continuous visor graphics.
  function pipe(
    bone: string,
    material: Coating,
    points: XYZ[],
    radius: number,
    sides = 8,
    tip = radius
  ) {
    const path = points.map((p) => Vector3.FromArray(p));
    let u = Vector3.Right();
    let arc = 0;
    const axes = path.map((point, i) => {
      const t = path[Math.min(i + 1, path.length - 1)]
        .subtract(path[Math.max(i - 1, 0)])
        .normalize();
      if (Math.abs(Vector3.Dot(t, u)) > 0.999)
        u = Math.abs(t.y) < 0.9 ? Vector3.Up() : Vector3.Forward();
      const v = Vector3.Cross(u, t).normalize();
      u = Vector3.Cross(t, v);
      return { u, v, point };
    });
    const rings = path.map((point, i): Ring => {
      if (i) arc += Vector3.Distance(point, path[i - 1]);
      const r = radius + ((tip - radius) * i) / (path.length - 1);
      return [arc, r, r];
    });
    loft(bone, material, [0, 0, 0], rings, 'y', 1, sides, 0, 'both', ([x, , z], i) => {
      const { u, v, point: p } = axes[i];
      return [p.x + x * u.x + z * v.x, p.y + x * u.y + z * v.y, p.z + x * u.z + z * v.z];
    });
  }
  function finish() {
    // Mixamo carries about 41 degrees of axial twist on both upper arms in
    // the relaxed pose. Turn the outer shell and its fittings together. The
    // wrist and hand frames remain untouched for two-handed IK.
    const angle = 0.72 + (d.capRoll - 100) * 0.012;
    const cos = Math.cos(angle),
      sin = Math.sin(angle);
    for (const { parts, positions: p } of batches.values()) {
      for (let i = 0; i < parts.length; i++) {
        if (parts[i] !== 'shoulder') continue;
        const j = i * 3,
          y = p[j + 1] - 1.337,
          z = p[j + 2] + 0.026;
        p[j + 1] = 1.337 + cos * y + sin * z;
        p[j + 2] = -0.026 - sin * y + cos * z;
      }
    }
    for (const [batch, pairs] of seams) panelNormals(batch, pairs);
    return batches;
  }

  return { loft, plate, pivot, pipe, region, batches, finish };
}
export type Kit = ReturnType<typeof shellKit>;

// Area weighting keeps a broad milled face dominant over its thin chamfer.
// Weld only the wrap seam. Blending end caps into the wall inflates flat panels.
function panelNormals({ positions: p, indices, normals: n }: Surface, seams: number[]) {
  n.length = p.length;
  n.fill(0);
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3 * indices[i],
      b = 3 * indices[i + 1],
      c = 3 * indices[i + 2];
    const ux = p[b] - p[a],
      uy = p[b + 1] - p[a + 1],
      uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a],
      vy = p[c + 1] - p[a + 1],
      vz = p[c + 2] - p[a + 2];
    const x = uy * vz - uz * vy,
      y = uz * vx - ux * vz,
      z = ux * vy - uy * vx;
    for (let j = i; j < i + 3; j++) {
      const k = 3 * indices[j];
      n[k] += x;
      n[k + 1] += y;
      n[k + 2] += z;
    }
  }
  for (let i = 0; i < seams.length; i += 2) {
    for (let j = 0; j < 3; j++) {
      const a = seams[i] * 3 + j,
        b = seams[i + 1] * 3 + j;
      n[a] = n[b] = n[a] + n[b];
    }
  }
  for (let i = 0; i < n.length; i += 3) {
    const len = Math.sqrt(n[i] ** 2 + n[i + 1] ** 2 + n[i + 2] ** 2) || 1;
    n[i] /= len;
    n[i + 1] /= len;
    n[i + 2] /= len;
  }
}

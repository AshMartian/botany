import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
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
  // Split only the UV seam and caps, after computing shared smooth normals.
  const sections = new Map<number, XYZ[]>();
  const splits: { cap?: boolean; index: number; vertex: number; u: number; v: number }[] = [];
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
      if (material === 'paint') batch.uvs = [];
      if (material === 'paint' || material === 'trim') batch.rim = [];
      batches.set(material, batch);
    }
    const { positions, indices, joints, weights, uvs } = batch;
    const repeats = Math.max(
      1,
      Math.round((Math.PI * Math.max(...rings.map((r) => r[1] + r[2]))) / tile)
    );
    const caps: number[] = [];
    const start = positions.length / 3;
    const exponent = power === 1 ? 1 : Math.max(0.22, Math.min(1, (power * d.bevel) / 100));
    const curve = (v: number) => (Math.abs(v) < 1e-9 ? 0 : Math.sign(v) * Math.abs(v) ** exponent);
    const key = segments * 2 + exponent;
    let section = sections.get(key);
    if (!section) {
      section = Array.from({ length: segments }, (_, i): XYZ => {
        const angle = (i * Math.PI * 2) / segments;
        return [curve(Math.cos(angle)), curve(Math.sin(angle)), i / segments];
      });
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
        batch.rim?.push(rim ? 1 : 0);
        joints.push(id, 0, 0, 0);
        weights.push(1, 0, 0, 0);
      }
    }
    for (let i = 0; i < segments; i++) {
      const next = (i + 1) % segments;
      for (let r = 1; r < rings.length; r++) {
        const prev = start + (r - 1) * segments;
        const a = prev + i,
          b = prev + next;
        if (uvs && next === 0) {
          for (const [offset, vertex] of [
            [2, b],
            [3, b],
            [5, b + segments],
          ]) {
            splits.push({
              index: indices.length + offset,
              vertex,
              u: repeats,
              v: uvs[vertex * 2 + 1],
            });
          }
        }
        indices.push(a, a + segments, b, b, a + segments, b + segments);
      }
      const end = start + (rings.length - 1) * segments;
      if (i > 0 && i < segments - 1) {
        const ends = [];
        if (capsAt !== 'end') ends.push(start, start + i, start + next);
        if (capsAt !== 'start') ends.push(end, end + next, end + i);
        for (const vertex of ends) {
          const uv = (vertex - start) * 2;
          if (uvs)
            splits.push({ cap: true, index: indices.length, vertex, u: caps[uv], v: caps[uv + 1] });
          indices.push(vertex);
        }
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
    power = 0.45
  ) {
    const r = Math.min(w, h, depth) * 0.24;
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
      Math.min(w, h, depth) < 0.009 ? 8 : 12,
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
      r < 0.015 ? 8 : r < 0.034 ? 12 : 16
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
    for (const batch of batches.values())
      VertexData.ComputeNormals(batch.positions, batch.indices, batch.normals, {
        useRightHandedSystem: true,
      });
    const paint = batches.get('paint');
    if (paint?.uvs) {
      const copies = new Map<number, number>();
      for (const { cap, index, vertex, u, v } of splits) {
        // One cap coordinate and one wrapped side coordinate per vertex.
        const key = vertex * 2 + (cap ? 1 : 0);
        let copy = copies.get(key);
        if (copy === undefined) {
          copy = paint.positions.length / 3;
          copies.set(key, copy);
          for (const values of [paint.positions, paint.normals])
            values.push(values[vertex * 3], values[vertex * 3 + 1], values[vertex * 3 + 2]);
          for (const values of [paint.joints, paint.weights])
            values.push(values[vertex * 4], 0, 0, 0);
          paint.parts.push(paint.parts[vertex]);
          paint.rim?.push(paint.rim[vertex]);
          paint.uvs.push(u, v);
        }
        paint.indices[index] = copy;
      }
    }
    return batches;
  }

  return { loft, plate, pivot, pipe, region, batches, finish };
}
export type Kit = ReturnType<typeof shellKit>;

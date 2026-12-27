import { Layer } from './OrganicLayer';
import { Membrane } from './Membrane';
import {
  type Mesh,
  type TransformNode,
  type PBRMaterial,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import {
  domeProfile,
  wallRadius,
  shellSegments,
  archWidth,
  juvenileRadius,
  budAngles,
  budCenter,
} from './DomeProfile';

import { saddle, weldFloor, archRows, type Joint } from './Union';
export { budAngles };
export const contacts = new WeakMap<Mesh, Joint[]>();
const ease = (t: number) => t * t * (3 - 2 * t);
const blend = (a: number, b: number, t: number) => a + (b - a) * t;

// Only the changing rings are rewritten. This keeps the same mesh for
// picking, shadows, veins, and the later growth of the two side buds.
function shapeButton(
  positions: Float32Array,
  source: ArrayLike<number>,
  neck: number,
  opening: number
) {
  const row = 3 * (shellSegments + 1);
  for (let first = 0; first < source.length; first += row) {
    const y = source[first + 1];
    const r = juvenileRadius(y, neck);
    const gap =
      opening && y < domeProfile.archHeight * opening
        ? Math.asin((opening * archWidth(y / opening)) / r)
        : 0;
    for (let j = 0; j <= shellSegments; j++) {
      const k = first + j * 3;
      const a = gap + ((2 * Math.PI - 2 * gap) * j) / shellSegments;
      // Small flutes run into the gills and relax as the cap inflates.
      const ripple =
        neck * (0.014 * Math.sin(a * 9 + y * 0.4) + 0.008 * Math.cos(a * 17 - y * 0.8));
      positions[k] = Math.sin(a) * r * (1 + ripple);
      positions[k + 1] = y;
      positions[k + 2] = Math.cos(a) * r * (1 + ripple);
    }
  }
}

// Grow lobes out of a shared patch of the parent surface. There is only
// one set of triangles through the saddle, so there is no interior wall,
// even partway through growth. The same deformation carries the skirt,
// ground cover and roots with the advancing front.
export function fuseBuds(mesh: Mesh, skin = false, soil = false) {
  const source = mesh.getVerticesData('position');
  const normals = mesh.getVerticesData('normal');
  const indices = mesh.getIndices();
  if (!source || !normals || !indices) throw Error('Missing living dome geometry');
  const positions = Float32Array.from(source);
  const shading = Float32Array.from(normals);
  const target = positions.slice();
  const uv = soil ? new Float32Array((positions.length / 3) * 2) : null;
  if (uv) mesh.setVerticesData('uv', uv, true);
  const endNormals = shading.slice();
  const regions = budAngles.map((angle) => {
    const sin = Math.sin(angle),
      cos = Math.cos(angle);
    const touched: number[] = [];
    for (let i = 0; i < source.length; i += 3) {
      const x = source[i],
        y = source[i + 1],
        z = source[i + 2];
      if (y > 4.6 || x * sin + z * cos < 5) continue;
      const r = wallRadius(y);
      const side = ((x * cos - z * sin) * r) / Math.hypot(x, z);
      const u = side / 3.6,
        v = y / 4.6;
      const q = Math.hypot(u, v);
      if (q >= 1) continue;
      const s = u / (q || 1),
        h = v / (q || 1);
      const outer = (Math.min(1, q / 0.62) * Math.PI) / 2;
      const radius = domeProfile.budScale * domeProfile.radius;
      const depth = Math.sqrt(r * r - side * side);
      // The section at the neck averages the two profiles. Ease the weight
      // back to the parent's tangent beyond the neck to avoid a hard crease.
      const t = Math.max(0, (q - 0.62) / 0.38);
      const weight = 1 - ease(t);
      const lateral = blend(
        side,
        s * radius * Math.sin(outer) * (1 - 0.19 * Math.sin(Math.PI * t)),
        weight
      );
      const rise = blend(
        y,
        h * 3.34 * Math.sin(outer) * (1 - 0.19 * Math.sin(Math.PI * t)),
        weight
      );
      const along = blend(depth, budCenter + radius * Math.cos(outer) - 0.78 * t, weight);
      target[i] += sin * (along - depth) + cos * (lateral - side);
      target[i + 1] = rise;
      target[i + 2] += cos * (along - depth) - sin * (lateral - side);
      touched.push(i);
    }
    return touched;
  });
  if (skin) {
    VertexData.ComputeNormals(target, indices, endNormals);
    mesh.setVerticesData('normal', shading, true);
  }
  mesh.setVerticesData('position', positions, true);
  let previous = [-1, -1];
  let button = false;
  let lastJoin = '';
  let cutIndices = indices;
  let lastColumns = '';
  const contour = (joints: Joint[]) => {
    const key = joints.map((j) => j.column).join(',');
    if (key !== lastColumns) {
      cutIndices = indices.slice();
      for (const joint of joints)
        for (let k = 0; k < archRows; k++) {
          const start = 6 * (k * shellSegments + joint.column);
          cutIndices.fill(0, start, start + 6);
        }
      lastColumns = key;
    }
    for (const joint of joints) saddle(positions, joint);
    VertexData.ComputeNormals(positions, cutIndices, shading);
  };
  const update = (ages: number[], neck = 0, opening = 1) => {
    const joints = contacts.get(mesh);
    const key = joints?.length ? JSON.stringify(joints) : '';
    if (lastJoin !== key) {
      positions.set(source);
      shading.set(normals);
      previous = [-1, -1];
      lastJoin = key;
    }
    if (skin && opening < 1) {
      if (button && previous[0] === neck && previous[1] === opening) return;
      shapeButton(positions, source, neck, opening);
      contour(joints ?? []);
      mesh.updateVerticesData('position', positions, true);
      mesh.updateVerticesData('normal', shading);
      previous = [neck, opening];
      button = true;
      return;
    }
    if (button) {
      positions.set(source);
      shading.set(normals);
      button = false;
      previous = [-1, -1];
    }
    if (ages.every((age, k) => age === previous[k])) return;
    previous = ages;
    if (joints?.length) positions.set(source);
    regions.forEach((region, j) => {
      const t = ease(ages[j]);
      for (const i of region)
        for (let k = i; k < i + 3; k++) {
          positions[k] = blend(source[k], target[k], t);
          if (skin) shading[k] = blend(normals[k], endNormals[k], t);
        }
    });
    if (joints?.length) {
      if (skin) contour(joints);
      else for (const joint of joints) weldFloor(positions, joint);
    }
    mesh.updateVerticesData('position', positions, true);
    if (uv) {
      // Reproject after welding so the soil under a shared arch does not stretch.
      for (let i = 0, j = 0; i < positions.length; i += 3) {
        uv[j++] = positions[i] * 0.64;
        uv[j++] = positions[i + 2] * 0.64;
      }
      mesh.updateVerticesData('uv', uv);
    }
    if (skin) mesh.updateVerticesData('normal', shading);
  };
  update([1, 1]);
  return update;
}

// Each mature dome contributes half the passage along a district span.
// At the shared section the radius, elevation and tangent agree, including
// on a sloped span. Leave both ends uncapped, with the existing deck below.
export function growPassage(arch: TransformNode, length: number, slope: number, reverse: boolean) {
  const lining = new Layer();
  const n = 40;
  const half = length / 2;
  const height = domeProfile.deckHeight;
  const wall = domeProfile.deckRadius;
  for (let k = 0; k <= 16; k++) {
    const t = k / 16;
    const flare = (1 - t) ** 4;
    for (let i = 0; i <= n; i++) {
      const a = (Math.PI * i) / n;
      // A broad vault clears the handrails and roof at the edges of the deck.
      const x = (1.75 + 0.21 * flare) * Math.cos(a);
      const y = (3.18 + 0.19 * flare) * Math.pow(Math.sin(a), 0.55);
      const socket = Math.sqrt(wallRadius(height + y) ** 2 - x * x);
      const z = wall + half * t + (socket - wall) * flare;
      const level = y + slope * (z - wall) * (1 - flare);
      const u = reverse ? 1 - i / n : i / n;
      lining.point(
        new Vector3(x, level, z),
        '#e7dec5',
        1,
        u * 0.53 + ((reverse ? -1 : 1) * (t - 1) * half) / 17,
        0.04 + 0.67 * Math.sin(a)
      );
    }
    if (k) lining.stitch(lining.count - 2 * (n + 1), n + 1, false);
  }
  const mesh = lining.finish(arch, arch.name + '_passage', 'film');
  return new Membrane(mesh.material as PBRMaterial);
}

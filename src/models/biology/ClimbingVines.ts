import { type TransformNode, Vector3 } from '@babylonjs/core';
import type { FlowerGenes } from './FlowerGenes';
import { domeProfile, ramp, wallRadius } from './DomeProfile';
import type { GroundPlan } from './GroundPlan';
import type { Point2 } from '../machines/Spatial';

export interface Axis {
  points: Vector3[];
  radii: number[];
}
export interface Arbor extends Axis {
  branches: Axis[];
}
// The renderers publish the actual centre lines, including the bend of
// trained saplings. They live only as long as the corresponding model.
export const hostTrees = new WeakMap<TransformNode, Arbor[]>();
export interface Host {
  axis: Arbor;
  base: Point2;
  scaleY: number;
  key: string;
}
export interface Runner {
  kind: 'tree' | 'fixture' | 'membrane';
  nodes: Vector3[];
  normals: Vector3[];
  lengths: number[];
  key: string;
}
const tau = 2 * Math.PI;
const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
const up = Vector3.Up();
const flat = (p: Vector3) => v(p.x, 0, p.z);
function append(path: Runner, p: Vector3, out: Vector3) {
  const i = path.nodes.length;
  const d = i ? Vector3.Distance(path.nodes[i - 1], p) : 0;
  if (i && d < 0.0001) return;
  path.nodes.push(p);
  path.normals.push(out);
  path.lengths.push(i ? path.lengths[i - 1] + d : 0);
}

// Approach along the soil. The first coil faces the root of the vine.
function approach(path: Runner, contact: Vector3, normal: Vector3) {
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const p = contact.scale(t);
    p.y = 0.018 + 0.04 * Math.sin(t * Math.PI) + (contact.y - 0.018) * t ** 4;
    append(path, p, normal);
  }
}

// The branch begins inside the trunk. A coil based on the branch radius
// alone would tunnel through the bark until the two axes diverge.
function clearTrunk(
  p: Vector3,
  out: Vector3,
  trunk: Vector3[],
  radii: number[],
  clearance: number
) {
  const i = trunk.findIndex((q) => q.y >= p.y);
  if (i <= 0) return;
  const a = trunk[i - 1],
    b = trunk[i];
  const t = (p.y - a.y) / (b.y - a.y);
  const x = a.x + (b.x - a.x) * t,
    z = a.z + (b.z - a.z) * t;
  const min = radii[i - 1] * (1 - t) + radii[i] * t + clearance;
  const d = Math.hypot(p.x - x, p.z - z);
  if (d >= min) return;
  const angle = Math.atan2(p.x - x, p.z - z);
  out.set(Math.sin(angle), 0, Math.cos(angle));
  p.x = x + out.x * min;
  p.z = z + out.z * min;
}

function wrap(path: Runner, host: Host, origin: Point2, g: FlowerGenes) {
  const { axis, base, scaleY } = host;
  const transform = (p: Vector3) =>
    v(p.x + base.x - origin.x, p.y * scaleY, p.z + base.z - origin.z);
  const trunk = axis.points.map(transform);
  const points = trunk.slice(),
    radii = axis.radii.slice();
  // Follow one of the low forks. Choose the limb once from the seed,
  // so the tip extends along the same branch at successive growth stages.
  const forks = axis.branches.slice(0, 3);
  if (forks.length) {
    const fork = forks[g.shapeSeed % forks.length];
    const cutoff = transform(fork.points[0]).y;
    let i = points.findIndex((p) => p.y >= cutoff - 0.015);
    if (i < 0) i = points.length;
    const neck = radii[Math.max(0, i - 1)];
    points.length = radii.length = i;
    points.push(...fork.points.map(transform));
    radii.push(Math.max(neck, fork.radii[0]), ...fork.radii.slice(1));
  }
  let side = flat(points[0]).normalize().negate();
  if (side.lengthSquared() < 0.01) side = Vector3.Right();
  const clearance = 0.024 + 0.005 * g.size;
  let theta = 0;
  const sign = g.shapeSeed % 2 ? 1 : -1;
  // Parallel transport the cross-section along the limb. Use more turns
  // on thin branches, and slow the twist around a wide post.
  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1],
      to = points[i];
    const length = Vector3.Distance(from, to);
    if (length < 0.002) continue;
    const start = to.subtract(points[Math.max(0, i - 2)]).normalize();
    const end = points[Math.min(points.length - 1, i + 1)].subtract(from).normalize();
    const natural = 0.265 + 0.46 * (1 - g.curl) + (1.1 - 0.55 * g.curl) * (radii[i] + radii[i - 1]);
    // Short greenhouse posts still have room for a complete turn.
    const pitch =
      path.kind === 'fixture'
        ? Math.min(natural, Math.max(0.22, (length - 0.135) / 1.32))
        : natural;
    const steps = Math.max(2, Math.ceil((length * 24) / pitch), Math.ceil(length / 0.087));
    for (let j = i === 1 ? 0 : 1; j <= steps; j++) {
      const t = j / steps;
      const tangent = Vector3.Lerp(start, end, t).normalize();
      const cross = Vector3.Cross(tangent, side);
      if (cross.lengthSquared() < 0.0001)
        cross.copyFrom(Vector3.Cross(tangent, Math.abs(tangent.y) < 0.9 ? up : Vector3.Right()));
      cross.normalize();
      side = Vector3.Cross(cross, tangent).normalize();
      if (path.nodes.length) theta += (sign * tau * length) / (steps * pitch);
      const out = side.scale(Math.cos(theta)).addInPlace(cross.scale(Math.sin(theta)));
      const radius = radii[i - 1] * (1 - t) + radii[i] * t;
      const p = Vector3.Lerp(from, to, t).addInPlace(out.scale(radius + clearance));
      if (p.y < 0.135) continue;
      if (forks.length) clearTrunk(p, out, trunk, axis.radii, clearance);
      if (!path.nodes.length) approach(path, p, out);
      else append(path, p, out);
    }
  }
}

// Trace the inner ellipsoid, not a vertical cylinder. Climb past the
// equator toward the crown, keeping foliage on the pressurised side.
function climbWall(
  path: Runner,
  origin: Point2,
  g: FlowerGenes,
  openings: readonly { angle: number; margin: number }[]
) {
  const a = Math.atan2(origin.x, origin.z);
  const low = Math.asin((0.26 - domeProfile.equator) / domeProfile.polarRadius);
  const phase = ((g.shapeSeed % 817) * tau) / 817;
  for (let i = 0; i <= 176; i++) {
    const t = i / 176;
    const latitude = low + t * Math.min(1.48 - low, 1.29 + g.size * 0.62);
    const y = domeProfile.equator + domeProfile.polarRadius * Math.sin(latitude);
    const turn = (g.seed % 2 ? 1 : -1) * (0.16 + g.curl * 0.43) * t;
    const angle =
      a +
      turn +
      t * 0.11 * Math.sin(13 * t + phase) +
      0.029 * (Math.sin(28 * t + phase) - Math.sin(phase)) +
      0.01 * Math.sin(46 * t);
    // Stay on intact skin beside doorways and shared arches.
    if (openings.some((b) => Math.cos(angle - b.angle) > Math.cos(b.margin))) break;
    const radial = v(Math.sin(angle), 0, Math.cos(angle));
    const n = radial
      .scale(-Math.cos(latitude))
      .addInPlace(up.scale((-Math.sin(latitude) * domeProfile.radius) / domeProfile.polarRadius))
      .normalize();
    const p = radial
      .scale(wallRadius(y))
      .addInPlace(n.scale(0.105))
      .addInPlace(v(-origin.x, y - 0.11, -origin.z));
    if (!i) approach(path, p, n);
    else append(path, p, n);
  }
}

export function climbingPath(
  origin: Point2,
  g: FlowerGenes,
  plan: GroundPlan | undefined,
  hosts: readonly Host[],
  paths: readonly number[] = [],
  mature = true
): Runner | undefined {
  const reach = 1.6 + g.size * 0.85;
  const openings = [0, ...paths].map((angle) => ({ angle, margin: 0.31 }));
  // A close sister removes a wider arc of shell than an ordinary door.
  for (const p of plan?.passages ?? []) {
    const overlap = Math.acos(Math.min(1, p.depth / domeProfile.radius));
    openings.push({ angle: p.angle, margin: Math.max(0.31, overlap + 0.07) });
  }
  let distance = reach;
  let host: Host | undefined;
  let kind: Runner['kind'] = 'tree';
  for (const target of hosts) {
    const p = target.axis.points[0];
    const d =
      Math.hypot(target.base.x + p.x - origin.x, target.base.z + p.z - origin.z) -
      target.axis.radii[0];
    if (
      d < distance &&
      target.axis.points[target.axis.points.length - 1].y * target.scaleY > 0.52
    ) {
      distance = d;
      host = target;
    }
  }
  for (const f of plan?.fixtures ?? []) {
    const height = f.top ?? 3.15;
    if (height < 0.5 || (f.bottom ?? 0) > 0.18 || f.radius > 1.6) continue;
    const d = Math.hypot(f.x - origin.x, f.z - origin.z) - f.radius;
    if (d >= distance || d < 0) continue;
    distance = d;
    kind = 'fixture';
    host = {
      key: 'fixture/' + [f.x, f.z, f.radius, height].join('/'),
      base: f,
      scaleY: 1,
      axis: {
        points: [Vector3.Zero(), v(0, height - 0.06, 0)],
        radii: [f.radius, f.radius],
        branches: [],
      },
    };
  }
  const edge = plan ? plan.radius - Math.hypot(origin.x, origin.z) : Infinity;
  const angle = Math.atan2(origin.x, origin.z);
  if (
    plan &&
    !plan.glass &&
    mature &&
    edge < Math.min(reach, distance + 0.18) &&
    !openings.some((b) => Math.cos(angle - b.angle) > Math.cos(b.margin + 0.03))
  )
    kind = 'membrane';
  else if (!host) return;
  const path: Runner = {
    kind,
    nodes: [],
    normals: [],
    lengths: [],
    key: kind === 'membrane' ? 'wall/' + JSON.stringify(openings) : (host?.key ?? ''),
  };
  if (kind === 'membrane') climbWall(path, origin, g, openings);
  else if (host) wrap(path, host, origin, g);
  if (path.nodes.length > 11) return path;
}

// Reveal by travelled distance, preserving every previous contact point.
export function vineTip(path: Runner, age: number) {
  const length = path.lengths[path.lengths.length - 1] * ramp(0.035, 0.98, age);
  const end = path.lengths.findIndex((d) => d >= length);
  if (end <= 0) return { length, end: 0, points: [] as Vector3[] };
  const points = path.nodes.slice(0, end);
  const t = (length - path.lengths[end - 1]) / (path.lengths[end] - path.lengths[end - 1]);
  points.push(Vector3.Lerp(path.nodes[end - 1], path.nodes[end], t));
  return { length, end, points };
}

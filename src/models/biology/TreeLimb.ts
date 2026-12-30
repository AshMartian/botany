import { Vector3 } from '@babylonjs/core';
import type { Axis } from './ClimbingVines';
import type { Layer } from './OrganicLayer';

// Distort an already seeded leader. Both ends stay locked, so roots and
// terminal buds keep their anchors. A second wave breaks the planar bow.
export function bendTrunk(points: Vector3[], phase: number) {
  const base = points[0].y;
  const height = points[points.length - 1].y - base;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    const t = (p.y - base) / height;
    const arc = height * 0.029 * Math.sin(Math.PI * t) ** 2;
    p.x += arc * Math.sin(phase + t * 6.3);
    p.z += arc * Math.cos(phase + t * 8.1);
  }
  return points;
}

// Project the attachment onto the actual piecewise-linear parent, including
// tapered stems and nonvertical forks. The same frame drives collar normals.
function attachment(parent: Axis, at: Vector3) {
  const { points, radii } = parent;
  let best = Infinity,
    index = 0,
    u = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const ab = points[i + 1].subtract(points[i]);
    const t = Math.min(
      1,
      Math.max(0, Vector3.Dot(at.subtract(points[i]), ab) / (ab.lengthSquared() || 1))
    );
    const d = Vector3.DistanceSquared(at, Vector3.Lerp(points[i], points[i + 1], t));
    if (d < best) {
      best = d;
      index = i;
      u = t;
    }
  }
  const start = Vector3.Lerp(points[index], points[index + 1], u);
  const tangent = points[index + 1].subtract(points[index]).normalize();
  const radius = radii[index] + u * (radii[index + 1] - radii[index]);
  return { start, tangent, radius };
}

interface LimbOptions {
  base: Vector3;
  tip: Vector3;
  width: number;
  taper: number;
  phase: number;
  sides: number;
  steps: number;
  color: string;
}

// The first two stations form the curved shoulder where wood leaves the
// trunk. The remaining stations follow a bowed centre line with a smaller
// cross-plane deflection. Return precisely the axis used to sweep the bark.
export function treeLimb(layer: Layer, parent: Axis, options: LimbOptions): Axis {
  const { base, tip, width, taper, phase, sides, steps, color } = options;
  const { start, tangent, radius } = attachment(parent, base);
  const chord = tip.subtract(start);
  const length = chord.length();
  const cross = Vector3.Cross(tangent, chord);
  const span = Math.max(0.001, cross.length());
  const sideways = cross.normalize();
  const up = Vector3.Cross(chord, sideways).normalize();
  const collar = Math.min(0.27, radius / span);
  const shoulder = collar + Math.min(0.16, (width * 1.18) / span);
  const points = [start];
  const radii = [width];
  for (let i = 1; i < steps; i++) {
    const t = i === 1 ? collar : shoulder + (1 - shoulder) * ((i - 2) / (steps - 2));
    const arch = length * Math.sin(t * Math.PI);
    const sway = 0.096 * Math.sin(phase) + 0.048 * Math.sin(phase + 5.6 * t);
    const dip = -0.108 + 0.066 * Math.cos(phase + 3.1 * t);
    points.push(
      Vector3.Lerp(start, tip, t)
        .addInPlace(sideways.scale(arch * sway))
        .addInPlace(up.scale(arch * dip))
    );
    const wood = taper + (width - taper) * (1 - t) ** 1.24;
    radii.push(wood + (i === 1 ? Math.min(0.48 * width, 0.31 * radius) : 0));
  }
  points.push(tip);
  radii.push(taper);
  const first = layer.count;
  layer.vein(points, radii, color, sides);
  // When a new bud is still inside the bark there is no exposed
  // intersection yet. Keep the growth path intact for climbing shoots.
  if (span > radius * 1.35) {
    // Wrap the foot of the branch around the parent cylinder, leaving
    // its first ring slightly embedded. The next ring is sampled from
    // a quadratic fillet tangent to the parent then to the outer limb.
    const direction = points[2].subtract(start).normalize();
    const side = Vector3.Cross(tangent, direction).normalize();
    const outward = Vector3.Cross(side, tangent).normalize();
    const vertical = Vector3.Cross(direction, side).normalize();
    const lift = Vector3.Dot(points[1].subtract(start), tangent);
    const lip = Math.min(width * 1.78, radius * 1.34);
    const middle = Vector3.Zero();
    const stride = sides + 1;
    for (let j = 0; j <= sides; j++) {
      const index = first + j;
      const q = Vector3.FromArray(layer.positions, 3 * (index + stride))
        .subtractInPlace(points[1])
        .normalize();
      const lateral = Vector3.Dot(q, side);
      const along = Vector3.Dot(q, vertical);
      const az = (lip * lateral) / radius;
      const normal = outward.scale(Math.cos(az)).addInPlace(side.scale(Math.sin(az)));
      const foot = start
        .add(tangent.scale(lift + along * lip))
        .addInPlace(normal.scale(radius * 0.91));
      const shoulder = Vector3.FromArray(layer.positions, 3 * (index + 2 * stride));
      const control = start
        .add(tangent.scale(lift + along * width))
        .addInPlace(outward.scale(radius * Math.cos(az * 0.59)))
        .addInPlace(side.scale(radius * Math.sin(az * 0.59)));
      const knee = foot.add(shoulder).scaleInPlace(0.25).addInPlace(control.scale(0.5));
      foot.toArray(layer.positions, 3 * index);
      knee.toArray(layer.positions, 3 * (index + stride));
      layer.blendNormal(index, normal, 1);
      layer.blendNormal(index + stride, normal, 0.43);
      if (j < sides) middle.addInPlace(knee);
    }
    // A three-sided distant limb must give vines the exact same axis as
    // its close-up version. Fix the collar centre independently of radial
    // resolution and translate the polygon onto it, keeping its curvature.
    const seat = start
      .add(tangent.scale(lift))
      .addInPlace(outward.scale(0.97 * radius - (0.134 * lip * lip) / radius));
    points[1] = Vector3.Lerp(seat, points[2], 0.25);
    radii[1] = 0.25 * (lip + 2 * width + radii[2]);
    const shift = points[1].subtract(middle.scale(1 / sides));
    for (let j = 0; j <= sides; j++) {
      const k = 3 * (first + stride + j);
      layer.positions[k] += shift.x;
      layer.positions[k + 1] += shift.y;
      layer.positions[k + 2] += shift.z;
    }
  }
  return { points, radii };
}

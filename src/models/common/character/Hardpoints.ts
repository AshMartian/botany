import { Ray } from '@babylonjs/core/Culling/ray';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { mount, scaleKey, type Part } from './BodyParts';
import type { Kit, XYZ } from './ShellKit';
import type { Frame } from './Workshop';

// Snap to actual triangles in bind space, after fitting armor and equipment.
// Only run for occupied sockets, never in the render loop.
export function hardpoints(kit: Kit, d: Frame, bones: Map<string, number>) {
  const { region, plate, pivot, pipe, batches } = kit;
  function fit(
    part: Part,
    bone: string,
    center: XYZ,
    axis: 'x' | 'y' | 'z',
    sign: number,
    size: number
  ) {
    const item = d[mount(part)];
    if (item === 'None') return;
    const joint = bones.get(bone);
    const normal = Vector3.Zero();
    normal[axis] = sign;
    const start = Vector3.FromArray(center).add(normal);
    const ray = new Ray(start, normal.negate());
    const a = new Vector3(),
      b = new Vector3(),
      c = new Vector3();
    let distance = Infinity;
    for (const { indices, positions, parts, joints } of batches.values()) {
      for (let i = 0; i < indices.length; i += 3) {
        const j = indices[i];
        if (parts[j] !== part || joints[j * 4] !== joint) continue;
        Vector3.FromArrayToRef(positions, j * 3, a);
        Vector3.FromArrayToRef(positions, indices[i + 1] * 3, b);
        Vector3.FromArrayToRef(positions, indices[i + 2] * 3, c);
        const hit = ray.intersectsTriangle(a, b, c);
        if (hit && hit.distance >= 0) distance = Math.min(distance, hit.distance);
      }
    }
    if (!Number.isFinite(distance)) return;
    region(part);
    const anchor = start.subtract(normal.scale(distance));
    const k = (size * d[scaleKey(part)]) / 100;
    const p = (u: number, v: number, h: number): XYZ => {
      const [x, y, z] =
        axis === 'z' ? [u, v, sign * h] : axis === 'x' ? [sign * h, v, u] : [v, sign * h, u];
      return [anchor.x + k * x, anchor.y + k * y, anchor.z + k * z];
    };
    const pad = (
      m: 'frame' | 'trim' | 'paint' | 'titanium',
      v: number,
      h: number,
      w: number,
      l: number,
      t: number
    ) => {
      const [x, y, z] = axis === 'z' ? [w, l, t] : axis === 'x' ? [t, l, w] : [l, t, w];
      plate(bone, m, ...p(0, v, h), x * k, y * k, z * k);
    };
    if (item === 'Spike' || item === 'Lamp') {
      pivot(bone, 'frame', ...p(0, 0, 0), 0.028 * k, 0.034 * k, axis);
      pivot(bone, 'titanium', ...p(0, 0, 0.018), 0.023 * k, 0.011 * k, axis);
      if (item === 'Spike')
        pipe(bone, 'trim', [p(0, 0, 0.021), p(0, 0, 0.117)], 0.021 * k, 10, 0.001 * k);
      else pivot(bone, 'light', ...p(0, 0, 0.027), 0.017 * k, 0.012 * k, axis);
    } else if (item === 'Pipe') {
      for (const s of [-1, 1]) {
        const u = 0.018 * s;
        pipe(
          bone,
          'titanium',
          [p(u, -0.038, -0.025), p(u, -0.038, 0.023), p(u, -0.03, 0.034), p(u, 0.059, 0.034)],
          0.012 * k
        );
        pipe(bone, 'frame', [p(u, 0.023, 0.034), p(u, 0.045, 0.034)], 0.015 * k);
        pipe(bone, 'glass', [p(u, 0.058, 0.034), p(u, 0.061, 0.034)], 0.009 * k);
      }
    } else if (item === 'Rail' || item === 'Tube') {
      const tube = item === 'Tube';
      for (const s of [-1, 1])
        pivot(bone, 'titanium', ...p(0, 0.043 * s, -0.004), 0.017 * k, 0.044 * k, axis);
      pipe(
        bone,
        tube ? 'frame' : 'titanium',
        [-1, -0.84, -0.59, 0, 0.59, 0.84, 1].map((t) =>
          p(
            tube ? 0.024 * (1 - t * t) : 0,
            0.043 * t,
            0.009 + (tube ? 0.066 : 0.045) * Math.sqrt(1 - t * t)
          )
        ),
        k * (tube ? 0.012 : 0.008)
      );
    } else {
      pad('frame', 0, -0.005, 0.071, 0.117, 0.035);
      if (item === 'Vent') {
        for (let i = -2; i <= 2; i++) pad('titanium', 0.019 * i, 0.014, 0.059, 0.009, 0.013);
      } else {
        pad('paint', 0, 0.016, 0.082, 0.127, (0.029 * d.plating) / 100);
        for (const s of [-1, 1])
          for (const j of [-1, 1])
            pivot(
              bone,
              'titanium',
              ...p(0.028 * s, 0.05 * j, 0.016 + (0.014 * d.plating) / 100),
              0.005 * k,
              0.006 * k,
              axis
            );
      }
    }
  }
  const cy = 1.433 + (d.neck - 100) * 0.001 + (0.117 * d.head) / 100;
  fit('head', 'Head', [0, cy, -0.021], 'y', 1, 0.86);
  fit('chest', 'Spine2', [0, 1.232, 0], 'z', 1, 1);
  fit('back', 'Spine2', [0, 1.25, 0], 'z', -1, 1.15);
  fit('waist', 'Spine1', [0, 1.107, 0], 'z', 1, 0.68);
  fit('pelvis', 'Hips', [0, 0.913, 0], 'z', 1, 0.79);
  for (const s of [-1, 1]) {
    const side = s === 1 ? 'Left' : 'Right';
    fit('shoulder', side + 'Arm', [0.211 * s, 1.337, -0.026], 'y', 1, 0.88);
    fit('arm', side + 'Arm', [0.303 * s, 1.337, -0.024], 'y', 1, 0.6);
    fit('forearm', side + 'ForeArm', [0.511 * s, 1.335, -0.02], 'y', 1, 0.85);
    fit('hand', side + 'Hand', [0.68 * s, 1.335, -0.014], 'y', 1, 0.52);
    fit('thigh', side + 'UpLeg', [0.101 * s, 0.687, 0], 'x', s, 1);
    fit('shin', side + 'Leg', [0.101 * s, 0.327, -0.014], 'x', s, 0.88);
    fit('foot', side + 'Foot', [0.101 * s, 0.076, 0.017], 'x', s, 0.55);
  }
}

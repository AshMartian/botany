import { mount, scaleKey, shiftKey, slideKey, type Part } from './BodyParts';
import type { Kit, XYZ } from './ShellKit';
import type { Frame } from './Workshop';

// A small projected footprint in bind space. Reject distant triangles before
// testing individual fasteners. Capture the original hull before adding a fitting.
export function socketFace(
  kit: Pick<Kit, 'batches'>,
  part: Part,
  joint: number,
  center: XYZ,
  axis: 'x' | 'y' | 'z',
  sign: number
) {
  const [height, u, v] = axis === 'y' ? [1, 2, 0] : axis === 'x' ? [0, 2, 1] : [2, 0, 1];
  const triangles: number[][] = [];
  for (const { indices, positions: p, parts, joints } of kit.batches.values()) {
    for (let i = 0; i < indices.length; i += 3) {
      const j = indices[i];
      if (parts[j] !== part || joints[j * 4] !== joint) continue;
      const a = j * 3,
        b = indices[i + 1] * 3,
        c = indices[i + 2] * 3;
      const x = p[a + u] - center[u],
        y = p[a + v] - center[v];
      const bx = p[b + u] - center[u],
        by = p[b + v] - center[v],
        cx = p[c + u] - center[u],
        cy = p[c + v] - center[v];
      if (
        Math.min(x, bx, cx) > 0.1 ||
        Math.max(x, bx, cx) < -0.1 ||
        Math.min(y, by, cy) > 0.1 ||
        Math.max(y, by, cy) < -0.1
      )
        continue;
      const det = (bx - x) * (cy - y) - (by - y) * (cx - x);
      if (Math.abs(det) < 1e-12) continue;
      triangles.push([
        x,
        y,
        (cy - y) / det,
        (x - cx) / det,
        (y - by) / det,
        (bx - x) / det,
        p[a + height],
        p[b + height] - p[a + height],
        p[c + height] - p[a + height],
      ]);
    }
  }
  return (x = 0, y = 0) => {
    let h = -Infinity;
    for (const t of triangles) {
      const a = x - t[0],
        b = y - t[1],
        s = a * t[2] + b * t[3],
        r = a * t[4] + b * t[5];
      if (s >= -1e-7 && r >= -1e-7 && s + r <= 1.0000001)
        h = Math.max(h, sign * (t[6] + s * t[7] + r * t[8]));
    }
    return h;
  };
}

// Snap to actual triangles in bind space, after fitting armor and equipment.
// Only run for occupied sockets, never in the render loop.
export function hardpoints(kit: Kit, d: Frame, bones: Map<string, number>, held?: string) {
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
    if (joint === undefined) return;
    // Translate in the tangent plane, then project the footprint again.
    // Y-facing paired sockets mirror travel away from the torso.
    const mirror = axis === 'y' && center[0] < 0 ? -1 : 1;
    const uAxis = axis === 'z' ? 0 : 2;
    const vAxis = axis === 'y' ? 0 : 1;
    // Preserve the grip corridor across the sternum. An upper thigh fitting
    // also has to clear the hand on the back half of the running stride.
    const working =
      part === 'chest' && (held === 'pickaxe' || held === 'shovel' || held === 'auger');
    const travel = working ? 0.42 : 1;
    const across = d[shiftKey(part)] * travel * size * (axis === 'z' ? 0.00065 : 0.00035);
    const along =
      d[slideKey(part)] *
      travel *
      size *
      mirror *
      (part === 'thigh' || part === 'shin'
        ? 0.00085
        : part === 'waist'
          ? 0.00028
          : part === 'arm'
            ? 0.00065
            : 0.00051);
    const origin = center;
    let face = socketFace(kit, part, joint, origin, axis, sign);
    if (across || along) {
      // Limit travel at the silhouette without mutating the saved offsets.
      for (let step = 10; step > 0; step--) {
        const u = (across * step) / 10,
          v = (along * step) / 10;
        if (!Number.isFinite(face(u, v))) continue;
        center = [...origin];
        center[uAxis] += u;
        center[vAxis] += v;
        face = socketFace(kit, part, joint, center, axis, sign);
        break;
      }
    }
    const anchor = face();
    if (!Number.isFinite(anchor)) return;
    region(part);
    const itemScale = d[scaleKey(part)] / 100;
    let k = size * itemScale;
    if (part === 'thigh' && along > 0) k = Math.min(k, 1.35 - 8 * along);
    if (working) k = Math.min(k, 1.06);
    if (held && part === 'chest' && item === 'Spike') k = Math.min(k, 0.78);
    const footprint =
      item === 'Armor' || item === 'Vent'
        ? 0.061
        : item === 'Lamp' || item === 'Spike'
          ? 0.021
          : 0.044;
    const width =
      item === 'Armor' || item === 'Vent'
        ? 0.034
        : item === 'Manifold' || item === 'Loop'
          ? 0.024
          : 0.015;
    // Respect a narrow cap or short wrist even at maximum fitting size.
    for (let i = 0; i < 10; i++) {
      if (
        [-1, 1].every((s) =>
          [-1, 1].every((t) => Number.isFinite(face(s * width * k, t * footprint * k)))
        )
      )
        break;
      k *= 0.9;
    }
    const surface = (u: number, v: number) => {
      const h = face(u * k, mirror * v * k);
      return Number.isFinite(h) ? (h - anchor) / k : 0;
    };
    const half = footprint * 0.86;
    const slope = Math.max(
      -0.52,
      Math.min(0.52, (surface(0, half) - surface(0, -half)) / (2 * half))
    );
    const bank = Math.max(
      -0.42,
      Math.min(0.42, (surface(width, 0) - surface(-width, 0)) / (2 * width))
    );
    const seats = [-1, 0, 1].flatMap((s) =>
      [-1, 0, 1].map((t) => {
        const u = s * width,
          v = t * half;
        return surface(u, v) - v * slope - u * bank;
      })
    );
    const lift = Math.max(...seats);
    const base = lift - Math.min(...seats);
    const p = (u: number, v: number, h: number): XYZ => {
      const height = sign * (anchor + k * (h + lift));
      if (axis === 'z') return [center[0] + k * u, center[1] + k * v, height];
      if (axis === 'x') return [height, center[1] + k * v, center[2] + k * u];
      return [center[0] + k * v * mirror, height, center[2] + k * u];
    };
    const seat = (u: number, v: number) => surface(u, v) - lift - v * slope - u * bank;
    const starts = Array.from(batches.values(), (batch) => ({
      batch,
      start: batch.positions.length,
    }));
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
      pivot(bone, 'frame', ...p(0, 0, -lift / 2), 0.028 * k, (0.034 + lift) * k, axis);
      pivot(bone, 'titanium', ...p(0, 0, 0.018), 0.023 * k, 0.011 * k, axis);
      if (item === 'Spike')
        pipe(bone, 'trim', [p(0, 0, 0.021), p(0, 0, 0.117)], 0.021 * k, 10, 0.001 * k);
      else pivot(bone, 'light', ...p(0, 0, 0.027), 0.017 * k, 0.012 * k, axis);
    } else if (item === 'Loop' || item === 'Manifold') {
      const twin = item === 'Manifold';
      for (const u of twin ? [-0.018, 0.018] : [0]) {
        for (const s of [-1, 1]) {
          const v = 0.041 * s,
            bottom = Math.min(-0.003, seat(u, v) - 0.006);
          pivot(
            bone,
            'titanium',
            ...p(u, v, (0.015 + bottom) / 2),
            0.015 * k,
            (0.015 - bottom) * k,
            axis
          );
          pivot(bone, 'frame', ...p(u, v, 0.015), 0.012 * k, 0.009 * k, axis);
        }
        const reach = twin ? 0.039 : 0.056;
        pipe(
          bone,
          twin ? 'trim' : 'paint',
          [
            p(u, -0.041, 0.016),
            p(u, -0.041, reach - 0.012),
            p(u, -0.031, reach),
            p(u, 0.031, reach),
            p(u, 0.041, reach - 0.012),
            p(u, 0.041, 0.016),
          ],
          0.009 * k
        );
        for (const t of [-1, 1])
          pipe(bone, 'frame', [p(u, t * 0.013, reach), p(u, t * 0.021, reach)], 0.011 * k);
      }
    } else if (item === 'Pipe') {
      for (const s of [-1, 1]) {
        const u = 0.018 * s;
        pipe(
          bone,
          'titanium',
          [
            p(u, -0.038, Math.min(-0.008, seat(u, -0.038) - 0.006)),
            p(u, -0.038, 0.023),
            p(u, -0.03, 0.034),
            p(u, 0.059, 0.034),
          ],
          0.012 * k
        );
        pipe(bone, 'frame', [p(u, 0.023, 0.034), p(u, 0.045, 0.034)], 0.015 * k);
        pipe(bone, 'glass', [p(u, 0.058, 0.034), p(u, 0.061, 0.034)], 0.009 * k);
      }
    } else if (item === 'Rail' || item === 'Tube') {
      const tube = item === 'Tube';
      for (const s of [-1, 1]) {
        const v = 0.043 * s,
          bottom = Math.min(0, seat(0, v)) - 0.007;
        pivot(
          bone,
          'titanium',
          ...p(0, v, (0.018 + bottom) / 2),
          0.017 * k,
          (0.018 - bottom) * k,
          axis
        );
      }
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
      pad('frame', 0, -0.002 - base / 2, 0.071, 0.117, 0.025 + base);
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
    // Shear the whole mounting plane, including bolts, in one operation.
    // Posts extend individually to their own measured seat on curved shells.
    for (const { batch, start } of starts) {
      const a = batch.positions;
      for (let i = start; i < a.length; i += 3) {
        const u = axis === 'z' ? a[i] - center[0] : a[i + 2] - center[2];
        const v = axis === 'y' ? (a[i] - center[0]) * mirror : a[i + 1] - center[1];
        a[i + (axis === 'x' ? 0 : axis === 'y' ? 1 : 2)] += sign * (u * bank + v * slope);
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
    fit(
      'shoulder',
      side + 'Arm',
      [(d.shoulders === 'Mantle' ? 0.223 : 0.211) * s, 1.337, -0.026],
      'y',
      1,
      0.88
    );
    fit('arm', side + 'Arm', [0.316 * s, 1.337, -0.024], 'y', 1, 0.5);
    fit('forearm', side + 'ForeArm', [0.511 * s, 1.335, -0.02], 'y', 1, 0.85);
    if (!held || (held === 'nutrient_can' && s === 1))
      fit('hand', side + 'Hand', [0.68 * s, 1.335, -0.014], 'y', 1, 0.52);
    fit('thigh', side + 'UpLeg', [0.101 * s, 0.687, 0], 'x', s, 1);
    fit('shin', side + 'Leg', [0.101 * s, 0.327, -0.014], 'x', s, 0.88);
    fit('foot', side + 'Foot', [0.101 * s, 0.076, 0.017], 'x', s, 0.55);
  }
}

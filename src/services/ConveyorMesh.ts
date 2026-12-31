import { Vector3, type Scene } from '@babylonjs/core';
import { conveyorSupports, type ConveyorFoot } from '@/models/building/ConveyorGeometry';
import { Surface } from './RunSurface';
function disc(batch: Surface, p: Vector3, r: number, lo: number, hi: number, sides = 28) {
  const center = p.add(new Vector3(0, hi, 0));
  const ring = (angle: number, h: number) =>
    new Vector3(p.x + r * Math.cos(angle), p.y + h, p.z + r * Math.sin(angle));
  for (let i = 0; i < sides; i++) {
    const a = (i * 2 * Math.PI) / sides,
      b = ((i + 1) * 2 * Math.PI) / sides;
    batch.triangle(center, ring(a, hi), ring(b, hi));
    batch.quad(ring(b, hi), ring(a, hi), ring(a, lo), ring(b, lo));
  }
}
export function conveyor(
  path: Vector3[],
  scene: Scene,
  feet: ConveyorFoot[] = conveyorSupports(path)
) {
  const bed = new Surface(),
    lights = new Surface();
  const normals = path.slice(1).map((p, i) => {
    const v = p.subtract(path[i]);
    return new Vector3(v.z, 0, -v.x).normalize();
  });
  const joints = path.map((p, i) => {
    if (i === 0) return normals[0];
    if (i === normals.length) return normals[i - 1];
    const a = normals[i - 1],
      b = normals[i],
      dot = Vector3.Dot(a, b);
    if (dot < Math.cos(0.18)) {
      disc(bed, p, 0.448, -0.19, 0.111);
      disc(lights, p, 0.35, 0.111, 0.124);
      disc(bed, p, 0.3, 0.124, 0.134);
      disc(lights, p, 0.085, 0.134, 0.142);
      return null;
    }
    return a.add(b).scale(1 / (1 + dot));
  });
  for (const foot of feet) {
    const p = new Vector3(foot.x, foot.y, foot.z);
    const base = foot.ground - foot.y;
    disc(bed, p, 0.074, base - 0.01, -0.12, 8);
    disc(bed, p, 0.116, base - 0.07, base + 0.036, 10);
  }
  let distance = 0,
    markAt = 0.48;
  for (let i = 0; i < normals.length; i++) {
    const a = path[i],
      b = path[i + 1],
      len = Vector3.Distance(a, b);
    if (len < 0.0001) continue;
    const start = joints[i] ?? normals[i],
      end = joints[i + 1] ?? normals[i];
    const point = (t: number, w: number, h: number) =>
      new Vector3(
        a.x + (b.x - a.x) * t + (start.x + (end.x - start.x) * t) * w,
        a.y + (b.y - a.y) * t + h,
        a.z + (b.z - a.z) * t + (start.z + (end.z - start.z) * t) * w
      );
    const band = (
      batch: Surface,
      left: number,
      right: number,
      low: number,
      high: number,
      from = 0,
      to = 1
    ) => {
      const section = (t: number) => [
        point(t, left, high),
        point(t, right, high),
        point(t, right, low),
        point(t, left, low),
      ];
      const p = section(from),
        q = section(to);
      for (let j = 0; j < 4; j++) {
        const k = (j + 1) % 4;
        batch.quad(p[j], p[k], q[k], q[j]);
      }
      if (from > 0 || i === 0) batch.quad(p[0], p[3], p[2], p[1]);
      if (to < 1 || i === normals.length - 1) batch.quad(q[0], q[1], q[2], q[3]);
    };
    // A recessed chassis, a protective sill and grounded saddle feet.
    band(bed, -0.387, 0.387, -0.13, 0.08);
    band(bed, -0.413, 0.413, -0.135, -0.096);
    const slats = Math.max(1, Math.round(len / 0.21));
    for (let n = 0; n < slats; n++)
      band(bed, -0.338, 0.338, 0.079, 0.108, (n + 0.044) / slats, (n + 0.956) / slats);
    for (const side of [-1, 1]) {
      const center = side * 0.38;
      // Stack the stripe between two rail sections. Nearly coincident
      // surfaces flicker and break up at a distance on low precision GPUs.
      band(bed, center - 0.038, center + 0.038, 0.037, 0.049);
      band(lights, center - 0.038, center + 0.038, 0.049, 0.082);
      band(bed, center - 0.038, center + 0.038, 0.082, 0.152);
      band(lights, center - 0.024, center + 0.024, 0.152, 0.167);
    }
    // Distance-based spacing avoids a dense patch of arrows in sharp bends.
    while (markAt < distance + len) {
      const t = (markAt - distance) / len,
        tip = point(t, 0, 0.116);
      const v = b.subtract(a).normalize(),
        across = normals[i];
      for (const side of [-1, 1]) {
        const tail = tip.add(across.scale(side * 0.175)).subtract(v.scale(0.105));
        const back = v.scale(0.047);
        const left = side < 0 ? tail : tip,
          right = side < 0 ? tip : tail;
        lights.quad(left.subtract(back), right.subtract(back), right, left);
      }
      markAt += 0.98;
    }
    distance += len;
  }
  return [lights.mesh(scene, 'belt-guide'), bed.mesh(scene, 'belt-deck')];
}

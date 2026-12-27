import { runs } from '@/models/building/RunPath';
import { Vector3, type Scene } from '@babylonjs/core';
import { Surface } from './RunSurface';
import type { UtilityKind } from './UtilityPorts';

function section(p: Vector3, axis: Vector3, radius: number, n: number) {
  const right = Vector3.Cross(
    Math.abs(axis.y) > 0.98 ? Vector3.Right() : Vector3.Up(),
    axis
  ).normalize();
  const up = Vector3.Cross(axis, right);
  const ring: Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i * Math.PI * 2) / n;
    ring.push(p.add(right.scale(radius * Math.cos(t))).addInPlace(up.scale(radius * Math.sin(t))));
  }
  return ring;
}
function link(batch: Surface, a: Vector3[], b: Vector3[]) {
  for (let i = 0; i < a.length; i++) {
    const j = (i + 1) % a.length;
    batch.quad(a[i], b[i], b[j], a[j]);
  }
}
// Lathe a short fitting around the local travel direction. Stepped profiles
// provide a real silhouette even with textures disabled.
function collar(
  batch: Surface,
  p: Vector3,
  axis: Vector3,
  at: number,
  length: number,
  r: number,
  n = 12
) {
  const face = p.add(axis.scale(at)),
    back = face.add(axis.scale(length));
  const a = section(face, axis, r, n),
    b = section(back, axis, r, n);
  link(batch, a, b);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    batch.triangle(face, a[i], a[j]);
    batch.triangle(back, b[j], b[i]);
  }
}

export function utilityMeshes(scene: Scene, path: Vector3[], kind: UtilityKind) {
  const pipe = kind === 'pipe',
    wire = kind === 'wire',
    hose = kind === 'hose';
  const skin = new Surface(),
    steel = new Surface(),
    rubber = new Surface(),
    light = new Surface();
  const radius = hose ? 0.065 : runs[kind].radius;
  const segments = path.slice(1).map((p, i) => p.subtract(path[i]).normalize());
  const axes = path.map((_, i) => {
    if (!i) return segments[0];
    if (i === segments.length) return segments[i - 1];
    const axis = segments[i - 1].add(segments[i]);
    return axis.lengthSquared() < 0.01 ? segments[i] : axis.normalize();
  });
  const sides = pipe ? 16 : 10;
  // Continuous skins, with a dark return cable tied into the same gland.
  const jacket = path.map((p, i) => section(p, axes[i], radius, sides));
  const returnWire = wire
    ? path.map((p, i) => {
        const side = Vector3.Cross(Vector3.Up(), axes[i]).normalize();
        return section(p.add(side.scale(0.092)), axes[i], 0.042, 8);
      })
    : [];
  const distances = [0];
  for (let i = 1; i < path.length; i++) {
    link(skin, jacket[i - 1], jacket[i]);
    if (wire) link(rubber, returnWire[i - 1], returnWire[i]);
    distances.push(distances[i - 1] + Vector3.Distance(path[i - 1], path[i]));
  }
  const length = distances[distances.length - 1];
  function socket(p: Vector3, axis: Vector3) {
    const s = Math.min(1, length / 0.96) * (hose ? 0.63 : 1);
    const flange = pipe ? 0.205 : wire ? 0.18 : 0.115;
    collar(rubber, p, axis, -0.035, 0.11 * s, flange, 12);
    collar(steel, p, axis, 0.055 * s, 0.07 * s, flange * 1.035, 12);
    collar(rubber, p, axis, 0.124 * s, 0.187 * s, pipe ? 0.153 : wire ? 0.142 : 0.083);
    collar(light, p, axis, 0.145 * s, 0.045 * s, pipe ? 0.168 : wire ? 0.153 : 0.092);
    collar(steel, p, axis, 0.205 * s, 0.083 * s, pipe ? 0.18 : wire ? 0.156 : 0.098, 8);
    if (hose) return;
    if (pipe) {
      for (const bolt of section(p, axis, 0.177, 6))
        collar(rubber, bolt, axis, 0.12 * s, 0.026 * s, 0.016, 6);
    } else
      for (let j = 0; j < 3; j++) collar(rubber, p, axis, (0.3 + 0.038 * j) * s, 0.025 * s, 0.139);
  }
  socket(path[0], axes[0]);
  socket(path[path.length - 1], axes[axes.length - 1].negate());
  // Spacing by travelled distance keeps support density independent of elbow tessellation.
  const count = Math.max(1, Math.ceil((length - 1.2) / (wire ? 1.9 : 2.35)));
  if (!hose && length > 1.55) {
    let i = 1;
    for (let j = 0; j < count; j++) {
      const d = 0.6 + ((length - 1.2) * (j + 0.5)) / count;
      while (i < distances.length - 1 && distances[i] < d) i++;
      const t = (d - distances[i - 1]) / (distances[i] - distances[i - 1]);
      const p = Vector3.Lerp(path[i - 1], path[i], t);
      const axis = Vector3.Lerp(axes[i - 1], axes[i], t).normalize();
      const center = wire ? p.add(Vector3.Cross(Vector3.Up(), axis).normalize().scale(0.03)) : p;
      const foot = window.terrainManager?.sampleHeightAtEngine(p.x, p.z)?.y ?? p.y - 0.2;
      const rise = Math.max(0.025, center.y - foot);
      collar(steel, center, Vector3.Up(), -rise - 0.042, 0.092, runs[kind].foot, 8);
      collar(rubber, center, Vector3.Up(), -rise, rise, pipe ? 0.081 : 0.06, 8);
      collar(rubber, center, axis, -0.095, 0.19, pipe ? 0.149 : 0.12);
      collar(steel, center, axis, -0.055, 0.11, pipe ? 0.16 : 0.128);
      collar(light, center, axis, -0.018, 0.036, runs[kind].clamp);
    }
  }
  return [
    skin.mesh(scene, 'site-' + kind),
    steel.mesh(scene, 'couplings-' + kind),
    rubber.mesh(scene, 'glands-' + kind),
    light.mesh(scene, 'rings-' + kind),
  ];
}

import { pipeCurve } from '@/models/building/PipeHeight';
import { floorExtension } from '@/models/building/FactoryLayout';
import { Ray, Vector3, type Scene, type TransformNode } from '@babylonjs/core';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { runPath, runs } from '@/models/building/RunPath';
import { distance } from '@/models/building/SitePlan';
import type { Point2 } from '@/models/machines/Spatial';
import type { ProductionSite } from '@/models/machines/Production';
import { PIPE } from '@/models/machines/Irrigation';

export type UtilityKind = 'pipe' | 'wire' | 'hose';
type Seat = { depth: number; height: number };
const casingCache = new WeakMap<TransformNode, Map<string, Seat>>();

// Probe the rendered housing once per approach. A footprint includes empty
// space (especially around turbines), so it cannot locate a socket.
function seat(
  scene: Scene,
  site: ProductionSite,
  dx: number,
  dz: number,
  wire: boolean,
  expanded: boolean | number
): Seat {
  if (site.blueprintId === PIPE) return { depth: 0.385, height: 0.45 };
  if (site.blueprintId === 'power_pylon_01') return { depth: 0.255, height: 0.335 };
  const radius = (BuildRegistry.getById(site.blueprintId)?.footprintRadius ?? 1) + (site.factoryLayout === 1 ? floorExtension(expanded) : 0);
  const root = scene.getTransformNodeByName('placed_' + site.id + '_root');
  const fallback = { depth: Math.max(0.14, radius * 0.56), height: wire ? 0.32 : 0.42 };
  if (!root) return fallback;
  const key = [
    wire,
    expanded,
    Math.round(dx * 1000),
    Math.round(dz * 1000),
    site.rotation?.y,
    site.position.x - root.position.x,
    site.position.z - root.position.z,
  ].join('/');
  const cache = casingCache.get(root) ?? new Map<string, Seat>();
  const saved = cache.get(key);
  if (saved) return saved;
  const { x, y, z } = site.position,
    reach = radius * 1.6 + 3;
  const meshes = root
    .getChildMeshes()
    .filter(
      (m) =>
        m.isVisible &&
        m.isEnabled() &&
        !m.metadata?.machineSignal &&
        !m.metadata?.internalConveyor &&
        !m.parent?.name.endsWith('_rotorHub') &&
        m.getTotalVertices() > 0
    );
  if (!meshes.length) return fallback;
  // Keep the power inlet above the tracks of mobile mining chassis.
  const heights = ['excavator_01', 'polar_harvester_01'].includes(site.blueprintId)
    ? [0.98, 0.86, 1.16, 0.68]
    : wire
      ? [0.38, 0.22, 0.12, 0.68]
      : [0.48, 0.33, 0.18, 0.75];
  for (const height of heights) {
    const ray = new Ray(
      new Vector3(x + dx * reach, y + height, z + dz * reach),
      new Vector3(-dx, 0, -dz),
      reach
    );
    for (const m of meshes) {
      m.computeWorldMatrix(true);
      const box = m.getBoundingInfo().boundingBox;
      if (!ray.intersectsBoxMinMax(box.minimumWorld, box.maximumWorld)) continue;
      const hit = ray.intersectsMesh(m);
      if (hit.hit && hit.distance < ray.length) ray.length = hit.distance;
    }
    if (reach - ray.length > 0.035) {
      const result = { depth: reach - ray.length - 0.026, height };
      if (cache.size > 64) cache.clear();
      cache.set(key, result);
      casingCache.set(root, cache);
      return result;
    }
  }
  return fallback;
}

// Trim hidden anchors, then align the first straight with the actual port.
// A free swivel elbow turns a diagonal approach onto a quarter-turn manifold.
function dock(
  points: Point2[],
  site: ProductionSite,
  scene: Scene,
  wire: boolean,
  expanded: boolean | number
) {
  const { x, z, y } = site.position;
  while (points.length > 1) {
    const target = points[1],
      len = distance(target, site.position);
    if (len < 1e-4) {
      points.shift();
      continue;
    }
    const dx = (target.x - x) / len,
      dz = (target.z - z) / len;
    const { depth, height } = seat(scene, site, dx, dz, wire, expanded);
    if (len < depth + 0.12 && points.length > 2) {
      points.shift();
      continue;
    }
    if (len <= depth) return;
    let ux = dx,
      uz = dz;
    if (site.blueprintId === PIPE) {
      const q = site.rotation;
      const yaw = q ? 2 * Math.atan2(q.y, q.w) : 0;
      const quarter = Math.PI / 2,
        angle = yaw + quarter * Math.round((Math.atan2(dx, dz) - yaw) / quarter);
      ux = Math.sin(angle);
      uz = Math.cos(angle);
    }
    points[0] = { x: x + ux * depth, z: z + uz * depth };
    if (len - depth > 1.08 && Math.abs(ux * dz - uz * dx) > 0.02) {
      points.splice(
        1,
        0,
        { x: x + ux * 0.79, z: z + uz * 0.79 },
        { x: x + dx * 1.36, z: z + dz * 1.36 }
      );
    }
    return y + height;
  }
}
export function utilityPath(
  scene: Scene,
  kind: UtilityKind,
  anchors: (Point2 & { y?: number })[],
  a: ProductionSite,
  b: ProductionSite,
  expanded: (id: string) => boolean | number = () => false,
  gas?: string
) {
  // The Sabatier plant has two product pipes to the same generator.
  // Seat them on separate sockets rather than drawing one over the other.
  if (
    kind === 'pipe' &&
    b.blueprintId === 'methane_generator_01' &&
    (gas === 'methane' || gas === 'oxygen')
  ) {
    const lane = (gas === 'oxygen' ? 0.21 : -0.21) / Math.max(1, distance(a.position, b.position));
    const x = lane * (b.position.z - a.position.z),
      z = -lane * (b.position.x - a.position.x);
    const shift = <P extends Point2>(p: P) => ({ ...p, x: p.x + x, z: p.z + z });
    anchors = anchors.map(shift);
    a = { ...a, position: shift(a.position) };
    b = { ...b, position: shift(b.position) };
  }
  const raised = kind === 'pipe' && anchors.slice(1, -1).some((p) => p.y !== undefined);
  const wire = kind === 'wire',
    hose = kind === 'hose',
    points = anchors.slice();
  const start = dock(points, a, scene, wire, expanded(a.id));
  points.reverse();
  const end = dock(points, b, scene, wire, expanded(b.id));
  if (start === undefined || end === undefined || points.length < 2) return;
  points.reverse();
  const shaped = points.map((p, i) => ({ ...p, y: i === 0 ? start : i === points.length - 1 ? end : p.y ?? (window.terrainManager?.sampleHeightAtEngine(p.x, p.z)?.y ?? a.position.y) + runs.pipe.rise }));
  const path = raised ? pipeCurve(shaped) : runPath(wire ? 'wire' : 'pipe', points);
  const samples: Vector3[] = [],
    at: number[] = [];
  let length = 0;
  for (let i = 1; i < path.length; i++) {
    const from = path[i - 1],
      to = path[i],
      span = distance(from, to);
    // Sample steep terminal rises more finely than the flat middle.
    const steps = [0];
    for (let at = 0; at < span; ) {
      const riser = (i === 1 && at < 1.5) || (i === path.length - 1 && span - at < 1.8);
      at = Math.min(span, at + (riser ? 0.12 : 0.34));
      if (span - at < 0.03) at = span;
      steps.push(at / span);
    }
    for (let j = i === 1 ? 0 : 1; j < steps.length; j++) {
      const x = from.x + (to.x - from.x) * steps[j],
        z = from.z + (to.z - from.z) * steps[j];
      const ground = window.terrainManager?.sampleHeightAtEngine(x, z);
      if (!ground) return;
      if (samples.length) length += distance(samples[samples.length - 1], { x, z });
      at.push(length);
      const elevation = raised ? (from as Point2 & { y: number }).y + ((to as Point2 & { y: number }).y - (from as Point2 & { y: number }).y) * steps[j] : ground.y + (hose ? 0.092 : runs[kind].rise);
      samples.push(new Vector3(x, elevation, z));
    }
  }
  if (length < 0.05) return;
  if (raised) return samples;
  // Level coupling faces and smooth risers at both ends.
  const span = Math.min(length / 2, 1.42);
  const ramp = (d: number) => {
    const t = Math.min(1, Math.max(0, (d / span - 0.21) / 0.79));
    return t * t * (3 - 2 * t);
  };
  samples.forEach((p, i) => {
    const near = at[i] <= length / 2 ? start : end;
    p.y = near + (p.y - near) * ramp(Math.min(at[i], length - at[i]));
  });
  return samples;
}

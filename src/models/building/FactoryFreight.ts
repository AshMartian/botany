import { AbstractMesh, Mesh, Scene, TransformNode } from '@babylonjs/core';
import type { FloorPoint } from './FactoryLayout';
import { CargoParts } from './FactoryMotion';
import type { Point } from './MachineParts';
import { tote } from './StorageCargo';

const ink = '#29404b',
  steel = '#abbfc6',
  petrol = '#427373',
  hazard = '#f4a43d';
const half = 0.3;
const epsilon = 1e-5;
type Span = { alongX: boolean; line: number; start: number; end: number };
type Junction = { x: number; minZ: number; maxZ: number };

// Union coincident runs before cutting out the shared transfer tables. A belt
// can traverse a second belt's whole trunk, including some turns, in reverse.
function runs(paths: FloorPoint[][]) {
  const spans: Span[] = [];
  for (const path of paths) {
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1],
        b = path[i];
      const alongX = a.z === b.z;
      const low = alongX ? a.x : a.z,
        high = alongX ? b.x : b.z;
      if (Math.abs(low - high) < epsilon) continue;
      spans.push({
        alongX,
        line: alongX ? a.z : a.x,
        start: Math.min(low, high),
        end: Math.max(low, high),
      });
    }
  }
  spans.sort((a, b) => Number(a.alongX) - Number(b.alongX) || a.line - b.line || a.start - b.start);
  const result: Span[] = [];
  for (const span of spans) {
    const prev = result[result.length - 1];
    if (
      prev &&
      prev.alongX === span.alongX &&
      prev.line === span.line &&
      prev.end >= span.start - epsilon
    )
      prev.end = Math.max(prev.end, span.end);
    else result.push(span);
  }
  return result;
}

function junctions(spans: Span[]) {
  const tables: Junction[] = [];
  // Each vertical trunk meets horizontal spurs and/or the crossing at the back wall.
  // Merge near-coincident rear turns into one longer transfer plate.
  for (const vertical of spans) {
    if (vertical.alongX) continue;
    for (const horizontal of spans) {
      if (
        !horizontal.alongX ||
        vertical.line < horizontal.start ||
        vertical.line > horizontal.end ||
        horizontal.line < vertical.start ||
        horizontal.line > vertical.end
      )
        continue;
      const x = vertical.line,
        z = horizontal.line;
      const prev = tables[tables.length - 1];
      if (prev && prev.x === x && z - half <= prev.maxZ + epsilon) prev.maxZ = z + half;
      else tables.push({ x, minZ: z - half, maxZ: z + half });
    }
  }
  return tables;
}

function support(p: CargoParts, x: number, z: number) {
  p.box(ink, [x, 0.122, z], [0.279, 0.1, 0.279]);
  p.box(petrol, [x, 0.56, z], [0.145, 0.81, 0.145]);
  p.box(hazard, [x, 0.314, z], [0.154, 0.086, 0.154]);
  p.box(steel, [x, 0.931, z], [0.234, 0.127, 0.234]);
}

function table(p: CargoParts, { x, minZ, maxZ }: Junction) {
  const z = (minZ + maxZ) / 2,
    length = maxZ - minZ;
  support(p, x, z);
  p.box(ink, [x, 1.023, z], [2 * half, 0.128, length]);
  p.box(petrol, [x, 1.103, z], [0.593, 0.037, length - 0.007]);
  p.drum(ink, [x, 1.125, z], 0.553, 0.025, undefined, 16);
  p.drum(steel, [x, 1.14, z], 0.497, 0.016, undefined, 16);
  p.drum(ink, [x, 1.145, z], 0.186, 0.01);
  for (const sx of [-1, 1])
    for (const sz of [-1, 1])
      p.box(hazard, [x + sx * 0.235, 1.123, z + sz * (length / 2 - 0.063)], [0.085, 0.009, 0.059]);
}

function run(p: CargoParts, { alongX, line }: Span, from: number, to: number) {
  const len = to - from;
  if (len < epsilon) return;
  const centre = (from + to) * 0.5;
  const pos = (s: number, y: number, d: number): Point =>
    alongX ? [s, y, line + d] : [line + d, y, s];
  const size = (length: number, h: number, w: number): Point =>
    alongX ? [length, h, w] : [w, h, length];
  p.box(ink, pos(centre, 1.019, 0), size(len, 0.119, 0.561));
  const count = Math.max(1, Math.round(len / 0.148));
  const pitch = len / count;
  const diameter = Math.min(0.132, 0.96 * pitch);
  for (let i = 0; i < count; i++) {
    p.drum(
      i % 5 === 0 ? petrol : steel,
      pos(from + (i + 0.5) * pitch, 1.15 - diameter / 2, 0),
      diameter,
      0.546,
      diameter,
      8,
      alongX ? [Math.PI / 2, 0, 0] : [0, 0, Math.PI / 2]
    );
  }
  for (const side of [-1, 1]) {
    p.box(petrol, pos(centre, 1.081, side * 0.281), size(len, 0.175, 0.032));
    p.box(steel, pos(centre, 1.174, side * 0.281), size(len, 0.038, 0.036));
    for (let i = 0; i < count; i += 4) {
      const at = from + (i + 0.5) * pitch;
      p.box(hazard, pos(at, 1.104, side * 0.298), size(pitch * 0.9, 0.06, 0.004));
    }
  }
  if (len > 0.65) {
    const legs = Math.ceil(len / 1.75);
    for (let i = 0; i < legs; i++) {
      const [x, , z] = pos(from + (len * (i + 0.5)) / legs, 0, 0);
      support(p, x, z);
    }
  }
}

function shelf(p: CargoParts) {
  // Cantilevered from the back, clear below for the cross-feed and its full totes.
  for (const side of [-1, 1]) {
    const x = side * 0.963;
    p.box(ink, [x, 1.243, -4.353], [0.094, 2.342, 0.109]);
    p.box(steel, [x, 0.156, -4.32], [0.182, 0.168, 0.201]);
    p.link(petrol, [x, 1.323, -4.35], [x, 1.754, -3.894], 0.076, 0.079);
    p.box(petrol, [x, 1.75, -4.084], [0.09, 0.077, 0.611]);
    p.box(hazard, [x, 2.284, -4.29], [0.093, 0.152, 0.023]);
  }
  p.box(ink, [0, 1.813, -4.096], [2.04, 0.074, 0.656]);
  p.box(petrol, [0, 2.111, -4.384], [1.853, 0.53, 0.032]);
  p.box(steel, [0, 2.392, -4.348], [2.04, 0.062, 0.139]);
  for (const slot of [-1, 0, 1]) {
    const x = 0.605 * slot;
    p.box(hazard, [x, 1.815, -3.765], [0.337, 0.033, 0.012]);
    for (const side of [-1, 1])
      p.box(steel, [x + side * 0.28, 1.876, -4.078], [0.023, 0.055, 0.536]);
  }
}

export function buildFreight(parent: TransformNode, paths: FloorPoint[][]): AbstractMesh[] {
  const spans = runs(paths);
  if (!spans.length) return [];
  const p = new CargoParts();
  const tables = junctions(spans);
  for (const t of tables) table(p, t);
  for (const span of spans) {
    let start = span.start;
    for (const t of tables) {
      if (span.alongX ? span.line < t.minZ || span.line > t.maxZ : span.line !== t.x) continue;
      const low = span.alongX ? t.x - half : t.minZ;
      const high = span.alongX ? t.x + half : t.maxZ;
      if (low >= span.end || high <= start) continue;
      run(p, span, start, low);
      start = Math.max(start, high);
    }
    run(p, span, start, span.end);
  }
  shelf(p);
  const mesh = p.finish(parent.name + '_beltFrame', parent.getScene());
  mesh.parent = parent;
  mesh.checkCollisions = true;
  mesh.isPickable = true;
  return [mesh];
}

const templates = new WeakMap<Scene, Map<string, Mesh>>();

export function createFreight(parent: TransformNode, item: string): AbstractMesh {
  const scene = parent.getScene();
  const sources = templates.get(scene) ?? new Map<string, Mesh>();
  templates.set(scene, sources);
  let source = sources.get(item);
  if (!source) {
    const p = new CargoParts();
    tote(p, 0, 0, item, 3, 0);
    source = p.finish('freightSource_' + item, scene);
    source.isVisible = source.isPickable = false;
    sources.set(item, source);
  }
  const cargo = source.createInstance(parent.name + '_freight_' + item);
  cargo.parent = parent;
  cargo.scaling.set(0.92, 1.04, 0.91);
  cargo.isVisible = true;
  cargo.checkCollisions = cargo.isPickable = false;
  return cargo;
}

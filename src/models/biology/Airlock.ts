import { type TransformNode, Vector3, VertexData } from '@babylonjs/core';
import { Layer } from './OrganicLayer';
import { domeProfile, wallRadius } from './DomeProfile';

const ribs = 96,
  rings = 16,
  innerZ = 4.65;
const center = domeProfile.archHeight * 0.42;
// A radial pleat has a fixed outside edge. Its inner edge retracts from
// a sealed point to the entire arched perimeter, including the threshold.
function diaphragm(arch: TransformNode, contour: Vector3[], inside: boolean) {
  const layer = new Layer();
  const middleZ = wallRadius(arch.position.y + center);
  const colors = [
    '#744837',
    '#976347',
    '#c89b6f',
    '#ae8060',
    '#8f6046',
    '#a7795a',
    '#b79070',
    '#bc9879',
    '#977253',
    '#856246',
    '#644535',
  ];
  for (let j = 0; j <= rings; j++) {
    for (const [i, p] of contour.entries()) {
      const pattern = Math.cos((i * Math.PI) / 4);
      const pigment = i % 8 === 0 && j > 3 ? '#d6bd90' : colors[Math.round((10 * j) / rings)];
      layer.point(
        p,
        pigment,
        0.79 + 0.18 * pattern + 0.06 * Math.sin(i * 0.65 + j * 0.52),
        p.x,
        p.y
      );
    }
    if (j) layer.stitch(layer.count - 2 * ribs, ribs);
  }
  const mesh = layer.finish(arch, arch.name + (inside ? '_inner' : '_outer'), 'tissue');
  const points = new Float32Array(layer.positions.length);
  const normals = new Float32Array(points.length);
  mesh.setVerticesData('position', points, true);
  mesh.setVerticesData('normal', normals, true);
  let openness = 0;
  function move(value: number, clock: number) {
    openness = value;
    mesh.setEnabled(value < 0.996);
    if (value >= 0.996) return;
    const contraction = value * value * (3 - 2 * value);
    for (let j = 0; j <= rings; j++) {
      const t = j / rings;
      const radius = contraction + (1 - contraction) * t;
      const pressure = Math.sin(clock * 1.85 - t * 2.6 + (inside ? Math.PI : 0));
      const bulge = (1 - t) * (0.21 + 0.088 * pressure + 0.09 * Math.sin(4 * Math.PI * t));
      const twist = 0.61 * (1 - radius);
      const sin = Math.sin(twist),
        cos = Math.cos(twist);
      for (let i = 0; i < ribs; i++) {
        const p = contour[i],
          k = 3 * (j * ribs + i);
        const ridge =
          Math.sin(Math.PI * radius) *
          (0.084 * Math.cos((i * Math.PI) / 4) + 0.027 * Math.sin((i * Math.PI) / 2 - t));
        const x = radius * p.x,
          y = radius * (p.y - center);

        points[k] = x * cos - y * sin;
        points[k + 1] = Math.max(0, center + y * cos + x * sin);
        points[k + 2] = inside
          ? innerZ - bulge - ridge
          : middleZ * (1 - radius) + p.z * radius + bulge + ridge;
      }
    }
    VertexData.ComputeNormals(points, layer.indices, normals);
    mesh.updateVerticesData('position', points, true);
    mesh.updateVerticesData('normal', normals);
  }
  move(0, 0);
  return {
    mesh,
    move,
    get openness() {
      return openness;
    },
  };
}

export function airlock(arch: TransformNode) {
  const height = arch.position.y;
  const contour = Array.from({ length: ribs }, (_, i) => {
    const a = (Math.PI * i) / 72;
    const x = domeProfile.archHalfWidth * (i <= 72 ? Math.cos(a) : (i - 84) / 12);
    const y =
      i < 72 ? domeProfile.archHeight * Math.sin(a) * (height ? domeProfile.deckArchScale : 1) : 0;
    return new Vector3(x, y, Math.sqrt(wallRadius(height + y) ** 2 - x * x));
  });
  const lining = new Layer();
  for (let j = 0; j <= 22; j++) {
    const t = j / 22;
    const fold = Math.sin(t * Math.PI) * (0.086 + 0.062 * Math.cos(t * Math.PI * 10));
    for (const p of contour) {
      lining.point(
        new Vector3(p.x * (1 + fold), p.y * (1 + fold), (1 - t) * p.z + t * innerZ),
        '#a08768',
        0.67 + fold * 2,
        p.x + p.y,
        t * 3
      );
    }
    if (j) lining.stitch(lining.count - ribs * 2, ribs);
  }
  const throat = lining.finish(arch, arch.name + '_chamber', 'tissue');
  const wall = Float32Array.from(lining.positions);
  throat.setVerticesData('position', wall, true);
  let breath = 0;
  const outer = diaphragm(arch, contour, false),
    inner = diaphragm(arch, contour, true);
  let target: typeof outer | undefined;
  let lastApproach = 0;
  const midpoint = (innerZ + wallRadius(height + center)) / 2;
  function sense(visitors: Vector3[]) {
    const local = arch.computeWorldMatrix(true).clone().invert();
    let nearest = Infinity;
    target = undefined;
    for (const visitor of visitors) {
      const p = Vector3.TransformCoordinates(visitor, local);
      if (Math.abs(p.x) > 2.45 || p.y < -0.4 || p.y > 3.9 || p.z < 1.55 || p.z > 12.1) continue;
      // A traveler already in the chamber gets priority over the queue.
      const distance = Math.hypot(p.x, p.z - midpoint);
      if (distance >= nearest) continue;
      nearest = distance;
      if (p.z > midpoint + 0.4) lastApproach = 1;
      else if (p.z < midpoint - 0.4) lastApproach = -1;
      const outside = p.z > midpoint + 0.4 || (p.z >= midpoint - 0.4 && lastApproach < 0);
      target = outside ? outer : inner;
    }
  }
  function update(clock: number, dt: number) {
    // Move a contraction along the folds in the direction of travel. The
    // rim and threshold stay fixed. At rest the motion settles to a pulse.
    breath += (target ? 1 - breath : -breath) * Math.min(1, dt * 5);
    for (let j = 1; j < 22; j++) {
      const t = j / 22;
      const wave = Math.sin(clock * 3.7 - lastApproach * t * 7);
      const scale = 1 + (0.008 + 0.043 * breath) * wave * Math.sin(Math.PI * t);
      for (let i = 0; i < ribs; i++) {
        const k = 3 * (j * ribs + i);
        wall[k] = lining.positions[k] * scale;
        wall[k + 1] = lining.positions[k + 1] * scale;
      }
    }
    throat.updateVerticesData('position', wall);
    const speed = dt * 3.3;
    for (const seal of [outer, inner]) {
      if (target !== seal) seal.move(Math.max(0, seal.openness - speed), clock);
    }
    if (target) {
      const other = target === outer ? inner : outer;
      target.move(other.openness > 0 ? 0 : Math.min(1, target.openness + speed), clock);
    }
  }
  return { sense, update, folds: [outer.mesh, inner.mesh] };
}

import { NullEngine, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import { expect, it } from 'vitest';
import { buildLivingDome } from '@/models/biology/FungalGeometry';
import { inGardenPath, plantingBeds } from '@/models/biology/GroundPlan';
import { wallRadius } from '@/models/biology/DomeProfile';
import { treeLimb } from '@/models/biology/TreeLimb';
import { Layer } from '@/models/biology/OrganicLayer';
import { hostTrees } from '@/models/biology/ClimbingVines';
import { buildSpecimen, specimenHeight } from '@/models/biology/Specimen';
import { crown } from '@/models/biology/PlantSpace';
import {
  crossFlower,
  pioneerSeed,
  wildPlant,
  type FlowerGenes,
} from '@/models/biology/FlowerGenes';

const tree = wildPlant('bole', 4, 'tree');
const vine = wildPlant('bole', 3, 'vine');
const moss = pioneerSeed('moss');

it('sweeps a curved collar with the same centre, taper and endpoint used by climbers', () => {
  const layer = new Layer();
  const trunk = { points: [Vector3.Zero(), new Vector3(0, 4, 0)], radii: [0.35, 0.15] };
  const options = {
    base: new Vector3(0.01, 1, 0),
    tip: new Vector3(1.6, 2.65, 0),
    width: 0.18,
    taper: 0.025,
    color: '#664113',
    sides: 7,
    steps: 6,
    phase: 0.74,
  };
  const branch = treeLimb(layer, trunk, options);
  expect(branch.points[0]).toEqual(new Vector3(0, 1, 0));
  expect(branch.points[6]).toEqual(options.tip);
  expect(branch.radii[1]).toBeGreaterThan(branch.radii[2]);
  expect(Math.max(...branch.points.map((p) => Math.abs(p.z)))).toBeGreaterThan(0.05);
  for (const [row, point] of branch.points.entries()) {
    const average = Vector3.Zero();
    for (let i = 0; i < options.sides; i++) {
      const vertex = Vector3.FromArray(layer.positions, 3 * (row * (options.sides + 1) + i));
      average.addInPlace(vertex);
      if (row === 0) expect(Math.hypot(vertex.x, vertex.z)).toBeCloseTo(0.3 * 0.91, 5);
      else if (row > 1) expect(Vector3.Distance(point, vertex)).toBeCloseTo(branch.radii[row], 5);
    }
    if (row) expect(Vector3.Distance(average.scale(1 / options.sides), point)).toBeLessThan(1e-6);
  }
});

function withGrove(test: (root: TransformNode) => void) {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    test(new TransformNode('orchard', scene));
  } finally {
    scene.dispose();
    engine.dispose();
  }
}

function draw(root: TransformNode, g: FlowerGenes, age = 1, far = false, fruit = 0) {
  const plant = buildSpecimen(root, g, age, far, undefined, undefined, fruit);
  const mesh = plant.getChildMeshes()[0];
  expect(plant.getChildMeshes()).toHaveLength(1);
  const p = mesh.getVerticesData('position'),
    n = mesh.getVerticesData('normal'),
    tint = mesh.getVerticesData('color');
  if (!p || !n || !tint) throw Error('Missing geometry');
  expect(n.every(Number.isFinite) && p.every(Number.isFinite) && tint.every(Number.isFinite)).toBe(
    true
  );
  let height = 0,
    radius = 0;
  for (let i = 0; i < p.length; i += 3) {
    height = Math.max(height, p[i + 1]);
    radius = Math.max(radius, Math.hypot(p[i], p[i + 2]));
  }
  return { height, radius, mesh, tint, axis: hostTrees.get(plant)?.[0] };
}

it('keeps the same trained fork across detail levels and ripeness changes', () =>
  withGrove((root) => {
    const a = draw(root, tree),
      b = draw(root, tree, 1, true, 1);
    expect(a.axis?.branches.length).toBeGreaterThan(5);
    expect(a.axis).toEqual(b.axis);
    expect(b.mesh.getTotalIndices()).toBeLessThan(a.mesh.getTotalIndices() * 0.42);
  }));

it('anchors ripening fruit to the same mesh in trees and vines', () =>
  withGrove((root) => {
    for (const kind of [tree, vine]) {
      const picked = draw(root, kind);
      const green = draw(root, kind, 1, false, 0.12);
      const ripe = draw(root, kind, 1, false, 1);
      expect(ripe.mesh.getTotalIndices()).toBeGreaterThan(picked.mesh.getTotalIndices());
      expect(ripe.mesh.getTotalIndices()).toBe(green.mesh.getTotalIndices());
      expect(ripe.tint.some((v, i) => v !== green.tint[i])).toBe(true);
    }
  }));

it('keeps moss in a small low cushion and retains the larger parent when moss is the donor', () =>
  withGrove((root) => {
    const seedling = draw(root, moss, 0);
    for (const genes of [
      moss,
      crossFlower(moss, tree),
      crossFlower(moss, wildPlant('bole', 1, 'mushroom')),
    ]) {
      const near = draw(root, genes),
        far = draw(root, genes, 1, true);
      expect(near.radius).toBeLessThanOrEqual(crown({ x: 0, z: 0 }, genes).radius);
      expect(near.height).toBeLessThan(specimenHeight(genes) * 1.1);
      expect(near.height).toBeGreaterThan(seedling.height * 3);
      expect(far.mesh.getTotalIndices()).toBeLessThan(near.mesh.getTotalIndices() * 0.42);
    }
    const hybrid = crossFlower(tree, moss);
    expect(draw(root, hybrid).height).toBeGreaterThan(3);
  }));

it('offers only continuous branches outside sealed walkways and beds to climbing vines', () =>
  withGrove((root) => {
    buildLivingDome(root);
    const axes = hostTrees.get(root) ?? [];
    expect(axes.length).toBeGreaterThan(1);
    for (const tree of axes)
      for (const axis of [tree, ...tree.branches])
        for (const p of axis.points) {
          expect(Math.hypot(p.x, p.z)).toBeLessThanOrEqual(wallRadius(p.y + 0.11) - 0.1499);
          expect(p.z > 4.09 && Math.abs(p.x) < 1.95).toBe(false);
          if (p.y < 2.09) expect(inGardenPath(p.x, p.z)).toBe(false);
          if (p.y < 2.06)
            expect(plantingBeds.every((b) => Math.hypot(p.x - b.x, p.z - b.z) >= 1.0199)).toBe(
              true
            );
        }
  }));

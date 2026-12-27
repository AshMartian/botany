import { NullEngine, Scene, TransformNode } from '@babylonjs/core';
import { growingRoom, crown, trainCrown } from '@/models/biology/PlantSpace';
import { buildSpecimen } from '@/models/biology/Specimen';
import { flowerView } from '@/models/biology/FlowerView';
import { addPlant } from '@/models/biology/GrovePlants';
import { newHabitat, DOME } from '@/models/biology/Biosphere';
import { groundIssue, groundPlan } from '@/models/biology/GroundPlan';
import { expect, it } from 'vitest';
import { wildPlant, crossFlower } from '@/models/biology/FlowerGenes';
import { seedSize, fitsSocket } from '@/models/biology/HomePlanters';

it('uses the mature habit and size dial, allowing smaller plants in larger sockets', () => {
  const tree = wildPlant('test', 0, 'tree');
  expect(seedSize({ ...tree, size: 1 })).toBe('Large');
  expect(seedSize({ ...tree, size: 0.65 })).toBe('Medium');
  const vine = wildPlant('test', 0, 'vine');
  expect(seedSize({ ...vine, size: 1 })).toBe('Medium');
  expect(seedSize({ ...vine, size: 0.65 })).toBe('Small');
  for (const socket of ['Small', 'Medium', 'Large'] as const)
    expect(fitsSocket(wildPlant('test', 0, 'mushroom'), socket)).toBe(true);
  expect(fitsSocket({ ...tree, size: 1 }, 'Small')).toBe(false);
});

it('holds the root, bends toward light, clears a solid and opens again above it', () => {
  const plant = crown({ x: 0, z: 0 }, wildPlant('test', 0, 'tree'));
  const room = growingRoom(plant, [plant], [{ x: 0.74, z: 0, radius: 0.4, top: 0.85 }]);
  const points = [0, 0, 0, 0, 0.84, 0, 1, 0.84, 0, 1, plant.height, 0];
  trainCrown(points, room);
  expect(points.slice(0, 3)).toEqual([0, 0, 0]);
  expect(points[3]).toBeLessThan(0);
  expect(points[6]).toBeLessThan(0.34);
  expect(points[9]).toBeGreaterThan(0.44);
  const unobstructed = [0.43, 0.55, 0];
  trainCrown(unobstructed, growingRoom(plant, [plant], []));
  expect(unobstructed).toEqual([0.43, 0.55, 0]);
});

it('separates all vertices of two crowded hybrid trees at both mesh resolutions throughout growth', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const root = new TransformNode('grove', scene);
    const a = wildPlant('test', 0, 'tree');
    const genes = [
      crossFlower(a, wildPlant('test', 1, 'vine'), { size: 1.45 }),
      crossFlower(a, wildPlant('test', 2, 'mushroom'), { size: 1.32 }),
    ];
    const pair = genes.map((g, i) => crown({ x: 0.92 * i, z: 0.69 * i }, g));
    const rooms = pair.map((p) => growingRoom(p, pair, [{ x: 0, z: -0.71, radius: 0.45 }], 2.02));
    for (const stage of [0, 0.18, 0.4, 0.6, 0.8, 1]) {
      for (const far of [false, true]) {
        const ranges = pair.map((p, i) => {
          const node = buildSpecimen(root, genes[i], stage, far, rooms[i]);
          const vertices = node.getChildMeshes()[0].getVerticesData('position') ?? [];
          let min = Infinity,
            max = -Infinity,
            r = 0,
            closest = Infinity;
          for (let k = 0; k < vertices.length; k += 3) {
            const x = vertices[k] + p.x,
              z = vertices[k + 2] + p.z;
            const projected = x * 0.8 + z * 0.6;
            min = Math.min(min, projected);
            max = Math.max(max, projected);
            r = Math.max(r, Math.hypot(x, z));
            closest = Math.min(closest, Math.hypot(x, z + 0.71));
          }
          expect(vertices.length).toBeGreaterThan(0);
          expect(r).toBeLessThanOrEqual(2.02001);
          expect(closest).toBeGreaterThan(0.45);
          node.dispose();
          return { min, max };
        });
        expect(ranges[1].min - ranges[0].max).toBeGreaterThan(0.059);
      }
    }
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it('reacts to another plant and a rotated stationary fixture and returns to the free shape after removal', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const site = {
      id: 'iris',
      blueprintId: DOME,
      position: { x: 40, y: 0, z: -20 },
      rotation: { x: 0, y: 1, z: 0, w: 0 },
    };
    const bed = { ...newHabitat('iris'), growth: 1 };
    const tree = wildPlant('tree', 0, 'tree');
    addPlant(bed, tree, { x: 2.5, z: -2 }, 'sown');
    const sites = [site];
    const plan = () => groundPlan(site, bed, false, sites);
    const show = flowerView(new TransformNode('grove', scene), false, plan);
    const plants = bed.plants ?? [];
    plants[0].growth = 1;
    const vertices = () => Array.from(scene.meshes[0].getVerticesData('position') ?? []);
    show(bed, 1);
    const before = vertices();
    const first = scene.meshes[0];
    show(bed, 1);
    expect(first.isDisposed()).toBe(false);
    addPlant(bed, tree, { x: 3.66, z: -2 }, 'sown');
    show(bed, 1);
    expect(first.isDisposed()).toBe(true);
    expect(vertices()).not.toEqual(before);
    plants.pop();
    show(bed, 1);
    expect(vertices()).toEqual(before);
    sites.push({
      ...site,
      id: 'unit',
      blueprintId: 'replicator_01',
      position: { x: 35.4, y: 0, z: -18 },
    });
    expect(groundIssue(plan(), { x: 4.6, z: -2 }, bed)).toMatch(/fixture/);
    show(bed, 1, undefined, 2);
    expect(vertices()).not.toEqual(before);
    sites.pop();
    show(bed, 1, undefined, 4);
    expect(vertices()).toEqual(before);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

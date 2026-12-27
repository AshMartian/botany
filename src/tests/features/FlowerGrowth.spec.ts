import { expect, it } from 'vitest';
import { NullEngine, Scene, TransformNode } from '@babylonjs/core';
import {
  DOME,
  advanceBiology,
  newBiosphere,
  newHabitat,
  validBiosphere,
} from '@/models/biology/Biosphere';
import { crossFlower, validFlower, wildFlower } from '@/models/biology/FlowerGenes';
import { flowerView } from '@/models/biology/FlowerView';
import { newProduction } from '@/models/machines/Production';

it('establishes persistent wild flowers in older saves and loses them when the dome dies', () => {
  const state = newProduction();
  const bio = (state.biology = newBiosphere());
  const bed = (bio.beds.iris = newHabitat('iris'));
  const site = { id: 'iris', blueprintId: DOME, position: { x: 0, y: 0, z: 0 } };
  const step = () => advanceBiology(state, [site], () => 1, { x: 0, z: 0 });
  bio.research = 70;
  bed.growth = 1;
  bed.forest = 0.05;
  bed.nutrients = 120;
  expect(validBiosphere(bio)).toBe(true);
  step();
  expect(bed.flowers).toBeUndefined();
  bed.forest = 0.5;
  step();
  const plots = bed.flowers;
  if (!plots) throw Error('Expected understory');
  expect(plots.map((p) => p.genes)).toEqual([0, 1, 2].map((i) => wildFlower('iris', i)));
  const before = plots[0].growth;
  bed.nutrients = 0;
  step();
  expect(plots[0].growth).toBe(before);
  expect(validBiosphere(bio)).toBe(true);
  expect(validBiosphere({ ...bio, flowerStudy: 4 })).toBe(false);
  plots[1].growth = 1.5;
  expect(validBiosphere(bio)).toBe(false);
  plots[1].growth = 1;
  bed.health = 0.000001;
  step();
  expect(bed.health).toBe(0);
  expect(bed.flowers).toBeUndefined();
  expect(validBiosphere(bio)).toBe(true);
});

it('keeps the same stem while tuning a cross and lets offspring become parents', () => {
  const a = wildFlower('iris', 0),
    b = wildFlower('iris', 1);
  const derived = crossFlower(a, b);
  const large = crossFlower(a, b, { size: 1.45, petals: 14 });
  expect(large.shapeSeed).toBe(derived.shapeSeed);
  expect(large.key).not.toBe(derived.key);
  expect(large).toEqual(crossFlower(a, b, { petals: 14, size: 1.45 }));
  expect(crossFlower(large, derived).generation).toBe(3);
  let plant = large;
  for (let i = 0; i < 150; i++) {
    plant = crossFlower(plant, i % 2 ? a : b);
    expect(validFlower(plant)).toBe(true);
  }
  expect(plant.generation).toBe(152);
  expect(JSON.stringify(plant).length).toBeLessThan(256);
  expect(() => crossFlower(a, b, { petals: 4.5 })).toThrow();
  expect(() => crossFlower(a, b, { curl: 1.1 })).toThrow();
});

it('reuses flower meshes between growth stages and releases them when leaving a grove', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const bed = newHabitat('iris');
    bed.flowers = [0, 1, 2].map((i) => ({ genes: wildFlower('iris', i), growth: 0.51 }));
    const show = flowerView(new TransformNode('dome', scene));
    show(bed, 33 ** 2);
    expect(scene.meshes).toHaveLength(0);
    show(bed, 12 ** 2);
    expect(scene.meshes).toHaveLength(3);
    const [first, second] = scene.meshes;
    bed.flowers[0].growth = 0.52;
    show(bed, 28 ** 2);
    expect(scene.meshes[0]).toBe(first);
    bed.flowers[0].growth = 1;
    show(bed, 28 ** 2);
    expect(first.isDisposed()).toBe(true);
    expect(second.isDisposed()).toBe(false);
    expect(scene.meshes).toHaveLength(3);
    show(bed, 33 ** 2);
    expect(scene.meshes).toHaveLength(0);
    show(bed, 0);
    show(undefined, 0);
    expect(scene.meshes).toHaveLength(0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

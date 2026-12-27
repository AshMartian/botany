import { expect, it } from 'vitest';
import {
  crossFlower,
  kindOf,
  originKinds,
  plantKinds,
  validFlower,
  varyPlant,
  wildFlower,
  wildPlant,
} from '@/models/biology/FlowerGenes';

it('loads original flower seeds unchanged even for the curling vine form', () => {
  const legacy = wildFlower('iris', 1);
  expect(legacy.form).toBe('vine');
  expect(legacy.kinds).toBeUndefined();
  expect(kindOf(legacy)).toBe('flower');
  expect(originKinds(legacy)).toEqual(['flower']);
  expect(wildPlant('iris', 1, 'flower')).toEqual(legacy);
  expect(crossFlower(legacy, legacy).kinds).toBeUndefined();
  for (const kinds of [null, [], ['lichen'], ['vine', 'vine'], Array(4)]) {
    expect(validFlower({ ...legacy, kinds })).toBe(false);
  }
});

it('keeps the primary habit and folds in the structures of all four parents only once', () => {
  const [a, b, c, d] = plantKinds.map((k, i) => wildPlant('grove', i, k));
  const left = crossFlower(b, a),
    right = crossFlower(d, c);
  const child = crossFlower(left, right);
  expect(originKinds(child)).toEqual(['tree', 'flower', 'mushroom', 'vine']);
  expect(kindOf(crossFlower(right, left))).toBe('mushroom');
  expect(crossFlower(left, right, { petals: 4 }).shapeSeed).toEqual(child.shapeSeed);
  expect(validFlower(JSON.parse(JSON.stringify(child)))).toBe(true);
  let line = child;
  for (let i = 0; i < 100; i++) line = crossFlower(line, i % 2 ? child : d);
  expect(line.generation).toBe(103);
  expect(originKinds(line)).toEqual(originKinds(child));
  expect(JSON.stringify(line).length).toBeLessThan(300);
  expect(validFlower(line)).toBe(true);
});

it('gives natural offspring repeatable, small variations without changing the parent', () => {
  const seed = crossFlower(wildPlant('iris', 12, 'vine'), wildPlant('iris', 7, 'mushroom'));
  const before = JSON.stringify(seed);
  const child = varyPlant(seed, 'offspring1');
  expect(child).toEqual(varyPlant(seed, 'offspring1'));
  expect(child.key).not.toBe(seed.key);
  expect(child.key).not.toBe(varyPlant(seed, 'offspring2').key);
  expect(child.generation).toEqual(seed.generation + 1);
  expect(child.kinds).toEqual(seed.kinds);
  expect(child.kinds).not.toBe(seed.kinds);
  expect(Math.abs(child.petals - seed.petals)).toBeLessThanOrEqual(1);
  expect(validFlower(child)).toBe(true);
  expect(JSON.stringify(seed)).toBe(before);
});

it('names new seeds for visible traits, pigment and ancestry without renaming saved plants', () => {
  const vine = wildPlant('iris', 3, 'vine'),
    cap = wildPlant('iris', 1, 'mushroom');
  const seed = crossFlower(vine, cap, { curl: 1, size: 1 });
  expect(seed.name).toMatch(/^Spiral \w+ coil cap · [A-Z0-9]{1,4}$/);
  expect(crossFlower(vine, cap, { curl: 1, size: 1 }).name).toBe(seed.name);
  expect(crossFlower(vine, cap, { size: 0.7 }).name).toMatch(/^Dwarf /);
  expect(crossFlower(vine, cap, { size: 1.4 }).name).toMatch(/^Giant /);
  expect(crossFlower(vine, cap, { size: 1, curl: 0.52, petals: 12 }).name).toMatch(/^Plumed /);
  expect(validFlower({ ...seed, name: 'Iris coil cap · J4KB' })).toBe(true);
});

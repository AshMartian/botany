import {
  DirectionalLight,
  NullEngine,
  PBRMaterial,
  Scene,
  ShadowGenerator,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { expect, it } from 'vitest';
import { bakeGrove, lightGrove } from '@/models/biology/GroveLight';
import { buildSpecimen } from '@/models/biology/Specimen';
import { wildPlant } from '@/models/biology/FlowerGenes';

it('bakes root contact, overlapping crowns, local emitter falloff and a focused light pattern independently', () => {
  const crown = { points: [new Vector3(2, 5, -2)], radii: [0.07] };
  const tree = { points: [Vector3.Zero()], radii: [0.32], branches: [crown] };
  const lamps = [
    { x: -4, z: 2, power: 0.77 },
    { x: 4, z: 3, power: 0.95 },
  ];
  const field = bakeGrove([tree], lamps);
  const side = Math.sqrt(field.length / 4);
  const sample = (x: number, z: number, c: number, data = field) =>
    data[4 * (Math.floor((0.5 + z / 24) * side) * side + Math.floor((0.5 + x / 24) * side)) + c];
  expect(sample(0, 0, 0)).toBeLessThan(96);
  expect(sample(0, 0, 0)).toBeLessThan(sample(0.8, 0, 0));
  expect(sample(2, -2, 1)).toBeLessThan(231);
  const pair = bakeGrove([tree, tree], lamps);
  expect(sample(2, -2, 1, pair)).toBeLessThan(sample(2, -2, 1));
  for (const { x, z } of lamps) {
    expect(sample(x, z, 2)).toBeGreaterThan(174);
    expect(sample(x + 0.5, z, 2)).toBeLessThan(sample(x, z, 2));
  }
  expect(sample(0, 1, 2)).toBe(0);
  let focus = 0,
    shade = 0;
  for (let i = 3; i < field.length; i += 4) {
    if (field[i] !== pair[i]) throw Error('Crossed light map channels');
    if (field[i] > 200) focus++;
    if (field[i] < 14) shade++;
  }
  expect(focus).toBeGreaterThan(150);
  expect(shade).toBeGreaterThan(150);
});

it('registers nearby planted specimens with the sun until thinning without adding scene lights or casting from previews', () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const previous = globalThis.shadowGenerator;
  try {
    const sun = new DirectionalLight('sun', new Vector3(-1, -1, 0.5), scene);
    const generator = (globalThis.shadowGenerator = new ShadowGenerator(256, sun));
    const casters = generator.getShadowMap()?.renderList;
    const root = new TransformNode('dome', scene);
    const preview = new TransformNode('preview', scene);
    lightGrove(root, [], [], []);
    const seed = wildPlant('shade', 2, 'tree');
    const near = buildSpecimen(root, seed, 1, false);
    const far = buildSpecimen(root, seed, 1, true);
    const card = buildSpecimen(preview, seed, 1, false);
    const mesh = near.getChildMeshes()[0];
    expect(mesh.material).toBeInstanceOf(PBRMaterial);
    expect(mesh.material?.pluginManager?.getPlugin('GroveLight')).toBeTruthy();
    expect(card.getChildMeshes()[0].material?.pluginManager?.getPlugin('GroveLight')).toBeFalsy();
    expect(casters).toHaveLength(1);
    expect(casters?.[0]).toBe(mesh);
    expect(far.getChildMeshes()[0].receiveShadows).toBe(true);
    expect(scene.lights).toHaveLength(1);
    near.dispose();
    expect(casters).toHaveLength(0);
  } finally {
    globalThis.shadowGenerator = previous;
    scene.dispose();
    engine.dispose();
  }
});

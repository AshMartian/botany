import { expect, it } from 'vitest';
import { NullEngine, Scene, TransformNode } from '@babylonjs/core';
import { buildSpecimen } from '@/models/biology/Specimen';
import { wildFlower, type FlowerGenes } from '@/models/biology/FlowerGenes';

function draw(parent: TransformNode, genes: FlowerGenes, age: number) {
  const plant = buildSpecimen(parent, genes, age);
  const meshes = plant.getChildMeshes();
  expect(meshes).toHaveLength(1);
  const mesh = meshes[0];
  const p = mesh.getVerticesData('position');
  const n = mesh.getVerticesData('normal');
  const tint = mesh.getVerticesData('color');
  if (!p || !n || !tint) throw Error('Missing plant surface');
  expect(n.every(Number.isFinite) && p.every(Number.isFinite) && tint.every(Number.isFinite)).toBe(
    true
  );
  let radius = 0,
    height = 0,
    base = Infinity;
  for (let i = 0; i < p.length; i += 3) {
    radius = Math.max(radius, Math.hypot(p[i], p[i + 2]));
    height = Math.max(height, p[i + 1]);
    base = Math.min(base, p[i + 1]);
  }
  const material = mesh.material;
  expect(material).toBeTruthy();
  plant.dispose();
  expect(parent.getScene().materials).not.toContain(material);
  expect(mesh.isDisposed()).toBe(true);
  return { positions: p, tint, radius, height, base };
}

it('grows each silhouette from a rooted sprout through buds and seed heads inside its plot', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const root = new TransformNode('plot', scene);
    const observerCount = scene.onBeforeRenderObservable.observers.length;
    for (const index of [0, 1, 2]) {
      const genes = { ...wildFlower('iris', index), size: 1.45, curl: 1, petals: 14 };
      const [sprout, leafy, bud, bloom, ripe] = [0, 0.25, 0.53, 0.84, 1].map((age) =>
        draw(root, genes, age)
      );
      for (const plant of [sprout, leafy, bud, bloom, ripe]) {
        expect(plant.base).toBe(0);
        expect(plant.radius).toBeLessThan(0.85);
      }
      expect(sprout.height).toBeLessThan(leafy.height);
      expect(leafy.height).toBeLessThan(bud.height);
      expect(bud.height).toBeLessThan(bloom.height);
      expect(ripe.height).toBeGreaterThan(genes.size * 1.27);
      expect(ripe.height).toBeLessThan(genes.size * 1.85);
      expect(ripe.positions.length).toBeGreaterThan(bloom.positions.length);
    }
    expect(scene.meshes).toHaveLength(0);
    expect(scene.onBeforeRenderObservable.observers).toHaveLength(observerCount);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it('matches the lab preview at a new world position and expresses petal, pigment and curl traits', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const root = new TransformNode('field', scene),
      lab = new TransformNode('lab', scene);
    root.position.set(65, 4, -17);
    const genes = { ...wildFlower('lab', 1), hue: 43, petals: 4, curl: 0, size: 0.65 };
    const preview = draw(lab, genes, 1);
    const grown = draw(root, genes, 1);
    expect(preview.positions.every((p, i) => p === grown.positions[i])).toBe(true);
    expect(preview.tint.every((t, i) => t === grown.tint[i])).toBe(true);
    const richer = draw(lab, { ...genes, petals: 14 }, 1);
    expect(richer.positions.length).toBeGreaterThan(grown.positions.length);
    const curved = draw(lab, { ...genes, curl: 1 }, 1);
    expect(curved.positions.some((p, i) => p !== grown.positions[i])).toBe(true);
    const blue = draw(lab, { ...genes, hue: 206 }, 1);
    expect(blue.tint.some((t, i) => t !== grown.tint[i])).toBe(true);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

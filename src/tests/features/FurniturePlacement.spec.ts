import { it, expect } from 'vitest';
import { NullEngine, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import { editFurnishing, furnishingAt, localDeckPoint } from '@/services/FurniturePlacement';
import { createFurnishing } from '@/models/building/ModularTower';
import { furniture, type Furnishing, type Item } from '@/models/building/InteriorLayout';
import { planterSoil } from '@/models/building/PlanterSoil';

it('picks the displayed floor in rotated local coordinates and respects quarter turns', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const root = new TransformNode('room', scene);
    root.position.set(32, 7, -14);
    root.rotation.y = Math.PI / 2;
    const world = Vector3.TransformCoordinates(
      new Vector3(1.25, 0.4, -2),
      root.computeWorldMatrix(true)
    );
    const point = localDeckPoint(
      {
        plane(x: number, z: number, y: number) {
          expect(y).toBeCloseTo(7.4);
          return { x, z };
        },
      },
      root,
      0.4,
      world.x,
      world.z
    );
    if (!point) throw Error('No pick');
    expect(point.x).toBeCloseTo(1.25);
    expect(point.z).toBeCloseTo(-2);
    const original: Item[] = [{ kind: 'bunk', turn: 0, x: 0, z: -2 }];
    expect(furnishingAt(original, point, 1)).toBe(0);
    const turned = editFurnishing(original, 0, { ...original[0], turn: 1 });
    expect(furnishingAt(turned, point, 1)).toBe(-1);
    expect(original[0].turn).toBe(0);
    expect(editFurnishing(turned, 0)).toEqual([]);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
it('renders each catalog piece at floor height and preserves shared soil on ghost disposal', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const soil = planterSoil(new TransformNode('base', scene));
    const initial = scene.materials.length;
    for (const kind of Object.keys(furniture) as Furnishing[]) {
      const root = createFurnishing(scene, kind);
      expect(root.getChildMeshes().length).toBeGreaterThan(1);
      const { min, max } = root.getHierarchyBoundingVectors();
      expect(Math.abs(min.y)).toBeLessThan(0.05);
      expect(max.y).toBeLessThan(2.3);
      root.dispose();
      expect(scene.materials.includes(soil)).toBe(true);
      expect(scene.materials.length).toBe(initial);
    }
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

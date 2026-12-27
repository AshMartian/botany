import { NullEngine, Ray, Scene, Vector3 } from '@babylonjs/core';
import { expect, test } from 'vitest';
import { createProceduralBuilding } from '@/models/building/ProceduralBuildingBuilder';

test.each(['habitat_dome', 'commons'] as const)(
  '%s retains a clear two-lane airlock and stays on its foundation',
  (preset) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const root = createProceduralBuilding(preset, 'module', scene);
      const exterior = root.getChildMeshes().filter((m) => !m.metadata?.furniture);
      expect(exterior.length).toBeLessThanOrEqual(6);
      expect(exterior.reduce((sum, m) => sum + m.getTotalIndices() / 3, 0)).toBeLessThan(5800);
      expect(new Set(exterior.map((m) => m.material)).size).toBeLessThanOrEqual(5);
      expect(
        exterior.some((m) => m.material?.name.endsWith(preset === 'commons' ? '_amber' : '_cyan'))
      ).toBe(true);
      let radius = 0,
        bottom = Infinity;
      for (const mesh of exterior) {
        const positions = mesh.getVerticesData('position');
        if (!positions) throw new Error('Expected geometry');
        const world = mesh.computeWorldMatrix(true);
        for (let i = 0; i < positions.length; i += 3) {
          const point = Vector3.TransformCoordinates(Vector3.FromArray(positions, i), world);
          radius = Math.max(radius, Math.hypot(point.x, point.z));
          bottom = Math.min(bottom, point.y);
        }
      }
      expect(radius).toBeLessThanOrEqual(3.7);
      expect(bottom).toBeCloseTo(0, 5);
      const inward = (x: number, y: number) =>
        scene.pickWithRay(new Ray(new Vector3(x, y, 4), new Vector3(0, 0, -1), 2.4), (m) =>
          exterior.includes(m)
        )?.hit;
      // Check two metres of clearance above the raised deck, including the
      // curved shoulder of the dome, and verify the jamb itself remains solid.
      for (const x of [-0.68, -0.34, 0, 0.34, 0.68]) {
        for (const y of [0.45, 1, 1.32, 1.5, 1.9, 2.2, 2.36]) expect(inward(x, y)).toBe(false);
      }
      expect(inward(0.84, 1.6)).toBe(true);
      expect(inward(-0.84, 1.6)).toBe(true);
      for (const z of [3.19, 3.35, 3.51]) {
        const step = scene.pickWithRay(new Ray(new Vector3(0, 0.5, z), Vector3.Down(), 0.5), (m) =>
          exterior.includes(m)
        );
        const t = (3.85 - z) / 0.86;
        expect(Math.abs((step?.pickedPoint?.y ?? -1) - 0.36 * t * t * (3 - 2 * t))).toBeLessThan(
          0.032
        );
      }
    } finally {
      scene.dispose();
      engine.dispose();
    }
  }
);

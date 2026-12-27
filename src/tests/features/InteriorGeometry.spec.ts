import { expect, it, vi } from 'vitest';
import { FreeCamera, NullEngine, Ray, Scene, Vector3 } from '@babylonjs/core';
import { presetPlan, floorY, planIssue } from '@/models/building/FloorPlan';
import { modularTower } from '@/models/building/ModularTower';
import { reportOccupants } from '@/models/building/PressureDoors';

it('rebuilds the actual room partitions, furniture and sliding gates from a saved floor', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const plan = presetPlan();
    plan.interiors = {
      0: {
        walls: [
          { x: -6, z: -2, axis: 'x', length: 4, door: 2 },
          { x: 2, z: 2, axis: 'z', length: 4 },
        ],
        items: [
          { x: -4, z: -5.25, kind: 'bunk', turn: 2 },
          { x: 4, z: 4, kind: 'table', turn: 1 },
          { x: -4, z: 4, kind: 'pot', turn: 0 },
        ],
      },
    };
    expect(planIssue(plan)).toBe('');
    scene.activeCamera = new FreeCamera('view', new Vector3(0, 20, 0), scene);
    vi.spyOn(engine, 'getDeltaTime').mockReturnValue(50);
    const root = modularTower(scene, 'placed_interior', JSON.parse(JSON.stringify(plan)));
    const step = () => {
      for (let i = 0; i < 13; i++) {
        root.computeWorldMatrix(true);
        for (const node of scene.transformNodes) node.computeWorldMatrix(true);
        for (const mesh of scene.meshes) mesh.computeWorldMatrix(true);
        scene.onBeforeRenderObservable.notifyObservers(scene);
      }
    };
    const hit = (x: number, y: number, z: number, direction: Vector3, d = 1.5) =>
      scene.pickWithRay(
        new Ray(new Vector3(x, floorY(0) + y, z), direction, d),
        (m) => m.isEnabled() && m.isVisible && m.isDescendantOf(root)
      )?.hit;
    step();
    expect(hit(-4, 1, -2.5, Vector3.Forward())).toBe(true);
    expect(hit(-4, 2, -5.25, Vector3.Down(), 0.65)).toBe(true);
    expect(hit(4, 1.2, 4, Vector3.Down(), 0.65)).toBe(true);
    expect(hit(4, 1.2, 5.5, Vector3.Down(), 0.65)).toBe(false);
    expect(hit(1.1, 1, 4, Vector3.Right())).toBe(true);
    reportOccupants(scene, [{ x: -4, y: 0.8, z: -2.6 }]);
    step();
    expect(hit(-4, 1, -2.5, Vector3.Forward())).toBe(false);
    reportOccupants(scene, []);
    step();
    expect(hit(-4, 1, -2.5, Vector3.Forward())).toBe(true);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

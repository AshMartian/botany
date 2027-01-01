import { expect, it } from 'vitest';
import { Constants, FreeCamera, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { clearElevationPoint, createElevationGizmo } from '@/services/ElevationGizmo';
it('keeps a tall-object grip visible outside the toolbar and the touch command panel', () => {
  const view = { left: 0, right: 390, top: 0, bottom: 844 };
  const panels = [
    { left: 10, right: 380, top: 14, bottom: 68 },
    { left: 0, right: 390, top: 500, bottom: 844 },
  ];
  expect(clearElevationPoint({ x: 195, y: -100 }, view, panels)).toEqual({ x: 195, y: 94 });
  expect(clearElevationPoint({ x: 195, y: 700 }, view, panels)).toEqual({ x: 195, y: 474 });
  expect(clearElevationPoint({ x: 195, y: 400 }, view, panels)).toEqual({ x: 195, y: 400 });
});

it('finds a clear corner between the canvas minimap and an expanded suit dock', () => {
  expect(
    clearElevationPoint({ x: 160, y: 144 }, { left: 0, right: 320, top: 0, bottom: 844 }, [
      { left: 0, right: 320, top: 0, bottom: 164 },
      { left: 70, right: 310, top: 170, bottom: 505 },
      { left: 12, right: 159, top: 65, bottom: 169 },
    ])
  ).toEqual({ x: 44, y: 195 });
});

it('projects both tall-object controls, keeps them depth independent, and stretches the grabbed arrow', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.activeCamera = new FreeCamera('height-camera', new Vector3(0, 50, -20), scene);
  (scene.activeCamera as FreeCamera).setTarget(Vector3.Zero());
  const gizmo = createElevationGizmo(scene);
  try {
    let points = gizmo.update({ position: { x: 0, y: 0, z: 0 }, height: 33 }, 1, 1);
    for (let i = 0; i < 45; i++)
      points = gizmo.update({ position: { x: 0, y: 0, z: 0 }, height: 33 }, 1, 1);
    expect(points).toHaveLength(2);
    expect(
      points.every(
        (p) => p.x >= 25 && p.y >= 25 && p.x <= innerWidth - 25 && p.y <= innerHeight - 25
      )
    ).toBe(true);
    const arrow = scene.getMeshByName('elevation-arrow-1')!;
    expect(arrow.isPickable).toBe(false);
    expect(arrow.material?.depthFunction).toBe(Constants.ALWAYS);
    expect(arrow.scaling.y).toBeGreaterThan(arrow.scaling.x * 1.2);
  } finally {
    gizmo.dispose();
    expect(scene.meshes).toHaveLength(0);
    scene.dispose();
    engine.dispose();
  }
});

it('keeps Raise available when a tall preview extends behind the camera near plane', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const camera = new FreeCamera('close-height-camera', new Vector3(0, 20, -12), scene);
  scene.activeCamera = camera;
  camera.setTarget(Vector3.Zero());
  const gizmo = createElevationGizmo(scene);
  try {
    let points: Array<{ direction: -1 | 1; x: number; y: number }> = [];
    // Match the rendered camera lifecycle before inspecting its viewport controls.
    for (let frame = 0; frame < 3; frame++) {
      scene.render();
      points = gizmo.update({ position: { x: 0, y: 0, z: 0 }, height: 50 });
    }
    expect(
      points,
      JSON.stringify({
        camera: camera.position,
        upper: scene.getMeshByName('elevation-arrow-1')?.position,
      })
    ).toHaveLength(2);
    expect(points.find((p) => p.direction === 1)?.y).toBeGreaterThanOrEqual(25);
    expect(
      points.every(
        (p) => p.x >= 25 && p.x <= innerWidth - 25 && p.y >= 25 && p.y <= innerHeight - 25
      )
    ).toBe(true);
  } finally {
    gizmo.dispose();
    scene.dispose();
    engine.dispose();
  }
});

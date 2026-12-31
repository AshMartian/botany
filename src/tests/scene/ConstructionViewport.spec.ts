import { expect, it } from 'vitest';
import { NullEngine, Scene, FreeCamera, Vector3, type Ray } from '@babylonjs/core';
import { frameMenuCamera } from '@/services/MenuCamera';
import { ConstructionView } from '@/services/ConstructionView';

it('projects and picks the same world point inside the reserved inspector viewport, restoring the original camera', () => {
  const engine = new NullEngine({
    renderWidth: innerWidth,
    renderHeight: innerHeight,
    textureSize: 256,
    deterministicLockstep: false,
    lockstepMaxSteps: 4,
  });
  const scene = new Scene(engine),
    original = new FreeCamera('original', Vector3.Zero(), scene);
  scene.activeCamera = original;
  const previous = window.terrainManager;
  window.terrainManager = {
    sampleHeightAtEngine: () => ({ y: 0 }),
    raycastTerrainFast: (ray: Ray) => {
      const t = -ray.origin.y / ray.direction.y;
      return { point: ray.origin.add(ray.direction.scale(t)) };
    },
  } as unknown as typeof previous;
  let view: ConstructionView | undefined;
  try {
    view = new ConstructionView(scene, { x: 0, z: 0, y: 0 });
    view.setViewport(0.65);
    expect(scene.activeCamera?.viewport.width).toBe(1);
    scene.activeCamera?.getProjectionMatrix(true);
    const focus = view.project({ x: 0, z: 0 }, 1, 0)!;
    expect(parseFloat(focus.left!)).toBeCloseTo((innerWidth * 0.65) / 2, 3);
    expect(parseFloat(focus.top!)).toBeCloseTo(innerHeight / 2, 3);
    const ground = view.project({ x: 2, z: 1 }, 0, 0)!;
    const picked = view.surface(parseFloat(ground.left!), parseFloat(ground.top!))!;
    expect(picked.x).toBeCloseTo(2, 3);
    expect(picked.z).toBeCloseTo(1, 3);
    const restore = frameMenuCamera(scene.activeCamera, 64, 208);
    scene.activeCamera.getProjectionMatrix(true);
    const raised = view.screenPoint({ x: 0, z: 0 }, 1, 0);
    expect(raised?.y).toBeCloseTo(136, 3);
    expect(raised?.x).toBeCloseTo((innerWidth * 0.65) / 2, 3);
    const visible = view.screenPoint({ x: 2, z: 1 }, 0, 0);
    if (!visible) throw Error('Missing projected terrain after opening the drawer.');
    const pickedVisible = view.surface(visible.x, visible.y);
    expect(pickedVisible?.x).toBeCloseTo(2, 3);
    expect(pickedVisible?.z).toBeCloseTo(1, 3);
    restore();
    expect(view.screenPoint({ x: 0, z: 0 }, 1, 0)?.y).toBeCloseTo(innerHeight / 2, 3);
    view.setViewport(1);
    expect(parseFloat(view.project({ x: 0, z: 0 }, 1, 0)!.left!)).toBeCloseTo(innerWidth / 2, 3);
    view.dispose();
    view = undefined;
    expect(scene.activeCamera).toBe(original);
  } finally {
    view?.dispose();
    window.terrainManager = previous;
    scene.dispose();
    engine.dispose();
  }
});

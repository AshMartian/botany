import { afterEach, expect, it } from 'vitest';
import { NullEngine, Scene, UniversalCamera, Vector3, Ray } from '@babylonjs/core';
import { centerViewRay } from '@/models/scene/ViewRay';
let engine: NullEngine;
afterEach(() => engine?.dispose());
it('keeps the visible crosshair direction at every hardware scaling level', () => {
  engine = new NullEngine({
    renderWidth: 1280,
    renderHeight: 800,
    textureSize: 512,
    deterministicLockstep: false,
    lockstepMaxSteps: 4,
  });
  const scene = new Scene(engine),
    camera = new UniversalCamera('aim', new Vector3(3, 12, -8), scene);
  const target = new Vector3(-7, 0, 6);
  camera.setTarget(target);
  const forward = target.subtract(camera.position).normalize();
  for (const scale of [1, 1.25, 1.5, 2]) {
    engine.setHardwareScalingLevel(scale);
    const result = centerViewRay(camera, 35, new Ray(Vector3.Zero(), Vector3.Forward()));
    expect(Vector3.Dot(result.direction, forward)).toBeCloseTo(1, 6);
    expect(result.origin.equalsWithEpsilon(camera.globalPosition)).toBe(true);
    expect(result.length).toBe(35);
  }
});

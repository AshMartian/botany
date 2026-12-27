import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ArcRotateCamera, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { AtlasAltitudeZoom, AtlasPointersInput } from '@/models/navigation/PlanetRenderer';
import { globeFootprint } from '@/models/navigation/AtlasViewScale';
let engine: NullEngine;
let scene: Scene;
let camera: ArcRotateCamera;
beforeEach(() => {
  vi.useFakeTimers();
  engine = new NullEngine();
  scene = new Scene(engine);
  camera = new ArcRotateCamera('atlas-input', 0, Math.PI / 2, 8, Vector3.Zero(), scene);
  camera.lowerRadiusLimit = 2.50001;
  camera.upperRadiusLimit = 16;
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
  vi.useRealTimers();
});
function frame(milliseconds: number) {
  vi.advanceTimersByTime(milliseconds);
  scene.onBeforeRenderObservable.notifyObservers(scene);
}
test('the same finger separation ratio scales near and far ground footprints equally', () => {
  const pointer = new AtlasPointersInput();
  pointer.camera = camera;
  pointer.multiTouchPanning = false;
  for (const altitude of [0.05, 0.5, 5.5]) {
    camera.radius = 2.5 + altitude;
    const before = globeFootprint(camera.radius, 0.8, 1).span;
    pointer.onMultiTouch(null, null, 100 ** 2, 150 ** 2, null, null);
    expect(globeFootprint(camera.radius, 0.8, 1).span / before).toBeCloseTo(2 / 3, 7);
  }
});
test('wheel smoothing applies an equal altitude ratio near and far and reset cancels residual zoom', () => {
  const zoom = new AtlasAltitudeZoom(camera);
  for (const altitude of [0.05, 5.5]) {
    zoom.reset();
    camera.radius = 2.5 + altitude;
    zoom.wheel(120);
    frame(40);
    expect(camera.radius).toBeLessThan(2.5 + altitude);
    frame(1000);
    expect((camera.radius - 2.5) / altitude).toBeCloseTo(Math.exp(-0.18), 6);
  }
  zoom.wheel(120);
  zoom.reset();
  const retained = camera.radius;
  frame(1000);
  expect(camera.radius).toBe(retained);
  zoom.wheel(120);
  zoom.dispose();
  frame(1000);
  expect(camera.radius).toBe(retained);
});

import { afterEach, beforeEach, expect, test } from 'vitest';
import { ArcRotateCamera, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { observeSurfaceZoom } from '@/models/navigation/PlanetRenderer';
import { globeRadiusForSpan, type AtlasView } from '@/models/navigation/AtlasViewScale';
let engine: NullEngine;
let scene: Scene;
let camera: ArcRotateCamera;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  camera = new ArcRotateCamera('atlas', -Math.PI / 2, Math.PI / 2, 8, Vector3.Zero(), scene);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});
function radiusFor(span: number) {
  return globeRadiusForSpan(span, camera.fov, engine.getAspectRatio(camera));
}
function frame(radius: number) {
  camera.radius = radius;
  camera.getViewMatrix(true);
  scene.onAfterRenderObservable.notifyObservers(scene);
}
test('inward camera zoom enters the surface at the center-facing longitude and latitude', () => {
  const points: AtlasView[] = [];
  const stop = observeSurfaceZoom(camera, (point) => {
    points.push(point);
  });
  frame(5);
  expect(points).toHaveLength(0);
  frame(radiusFor(700));
  expect(points).toHaveLength(1);
  expect(points[0].point.x).toBeCloseTo(4608, 5);
  expect(points[0].point.z).toBeCloseTo(4608, 5);
  expect(points[0].span).toBeCloseTo(700, 5);
  stop();
});
test('threshold jitter cannot repeatedly enter detail until the globe is backed out', () => {
  const points: AtlasView[] = [];
  const stop = observeSurfaceZoom(camera, (point) => {
    points.push(point);
  });
  frame(radiusFor(700));
  frame(radiusFor(650));
  frame(radiusFor(800));
  frame(radiusFor(700));
  expect(points).toHaveLength(1);
  frame(radiusFor(1200));
  camera.alpha = Math.PI / 2;
  frame(radiusFor(700));
  expect(points).toHaveLength(2);
  expect(points[1].point.x).toBeCloseTo(13824, 5);
  stop();
  frame(radiusFor(1200));
  frame(radiusFor(700));
  expect(points).toHaveLength(2);
});

test('a temporarily locked transition retries a held close view instead of losing the zoom', () => {
  let requests = 0;
  const stop = observeSurfaceZoom(camera, () => {
    requests++;
    return requests > 1;
  });
  frame(radiusFor(700));
  expect(requests).toBe(1);
  frame(radiusFor(700));
  expect(requests).toBe(2);
  frame(radiusFor(650));
  expect(requests).toBe(2);
  stop();
});

test('accepted detail freezes camera scale before preload despite residual zoom input', () => {
  const stop = observeSurfaceZoom(camera, () => true);
  const entryRadius = radiusFor(700);
  camera.inertialRadiusOffset = 0.2;
  camera.inertialAlphaOffset = 0.1;
  camera.movement.zoomAccumulatedPixels = 40;
  frame(entryRadius);
  scene.render();
  expect(camera.radius).toBeCloseTo(entryRadius, 7);
  expect(camera.inertialAlphaOffset).toBe(0);
  stop();
});

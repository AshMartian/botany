import { afterEach, beforeEach, expect, test } from 'vitest';
import { NullEngine, Scene } from '@babylonjs/core';
import { createFlightTrajectoryLayer } from '@/models/navigation/FlightTrajectoryLayer';

let engine: NullEngine, scene: Scene;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});

test('renders the computed path at its real display altitude with separate planned path and apsides', () => {
  const layer = createFlightTrajectoryLayer(scene);
  const ship = { x: 3, y: 0, z: 0 };
  layer.update({
    points: [ship, { x: 0, y: 4, z: 0 }],
    planned: [ship, { x: 0, y: 5, z: 0 }],
    ship,
    apoapsis: { x: 0, y: 4, z: 0 },
    periapsis: null,
  });
  expect(scene.getMeshByName('pioneer-flight-ship')?.position.x).toBe(3);
  expect(scene.getMeshByName('pioneer-flight-apoapsis')?.position.y).toBe(4);
  expect(scene.getMeshByName('pioneer-flight-periapsis')).toBeNull();
  expect(scene.getMeshByName('pioneer-coast-trajectory')).toBeTruthy();
  expect(scene.getMeshByName('pioneer-planned-trajectory')).toBeTruthy();
  // Unchanged scene/engine; stale previous paths and impossible apsides disappear.
  layer.update({ points: [ship], ship, impact: { x: 2.5, y: 0, z: 0 } });
  expect(scene.getMeshByName('pioneer-coast-trajectory')).toBeNull();
  expect(scene.getMeshByName('pioneer-planned-trajectory')).toBeNull();
  expect(scene.getMeshByName('pioneer-flight-apoapsis')?.isEnabled()).toBe(false);
  expect(scene.getMeshByName('pioneer-flight-impact')?.position.x).toBe(2.5);
  layer.dispose();
  expect(scene.meshes).toHaveLength(0);
});

test('bounds path vertices and clears all flight markers when leaving flight', () => {
  const layer = createFlightTrajectoryLayer(scene);
  const ship = { x: 3, y: 0, z: 0 };
  layer.update({ points: Array.from({ length: 1000 }, (_, x) => ({ x, y: 3, z: 0 })), ship });
  expect(scene.getMeshByName('pioneer-coast-trajectory')?.getTotalVertices()).toBeLessThanOrEqual(
    513
  );
  layer.update(null);
  expect(scene.getMeshByName('pioneer-flight-ship')?.isEnabled()).toBe(false);
  expect(scene.getMeshByName('pioneer-coast-trajectory')).toBeNull();
});

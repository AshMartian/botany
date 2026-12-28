import { afterEach, beforeEach, expect, test } from 'vitest';
import { MeshBuilder, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import PlanetRenderer, { ATLAS_MARKER_RADIUS } from '@/models/navigation/PlanetRenderer';
import { toGlobe } from '@/models/navigation/AtlasCoordinates';

let engine: NullEngine;
let scene: Scene;
let renderer: PlanetRenderer;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  // Exercise the real public marker methods without constructing a browser WebGL engine.
  renderer = Object.create(PlanetRenderer.prototype) as PlanetRenderer;
  Object.assign(renderer, {
    scene,
    sites: [],
    markerDiameters: new Map(),
    markerBatches: new Map(),
    markerSignatures: new Map(),
    footprints: null,
    destination: MeshBuilder.CreateSphere('destination', {}, scene),
  });
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});

test.each([
  { x: 18430, z: 4608 },
  { x: 100, z: 12 },
  { x: 100, z: 9204 },
])('positions real player and saved waypoint meshes for %j', (point) => {
  const waypoint = { x: (point.x + 4) % 18432, z: point.z };
  renderer.setSites([], point, [], waypoint);
  for (const [name, position] of [
    ['atlasPlayer', point],
    ['atlasWaypoint', waypoint],
  ] as const) {
    const mesh = scene.getMeshByName(name)!;
    const expected = toGlobe(position, ATLAS_MARKER_RADIUS);
    expect(
      Vector3.Distance(mesh.position, new Vector3(expected.x, expected.y, expected.z))
    ).toBeLessThan(1e-10);
    expect(mesh.isEnabled()).toBe(true);
    expect(mesh.isPickable).toBe(false);
    expect(mesh.metadata.point).toEqual(position);
  }
});

test('keeps saved waypoint distinct from destination selection and disposes hidden guidance', () => {
  const body = { x: 800, z: 4608 },
    waypoint = { x: 900, z: 4608 };
  renderer.setSites([], body, [], waypoint);
  const saved = scene.getMeshByName('atlasWaypoint')!;
  const before = saved.position.clone();
  renderer.setDestination({ x: 1000, z: 4700 });
  expect(saved.position.equals(before)).toBe(true);
  renderer.setSites([], body, [], null);
  expect(saved.isDisposed()).toBe(true);
  expect(scene.getMeshByName('atlasWaypoint')).toBeNull();
  expect(scene.getMeshByName('atlasPlayer')?.isEnabled()).toBe(true);
});

import { afterEach, beforeEach, expect, test } from 'vitest';
import { NullEngine, Scene, VertexBuffer, LinesMesh } from '@babylonjs/core';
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
  // Inactive paths are hidden and retain their GPU geometry/materials for reuse.
  layer.update({ points: [ship], ship, impact: { x: 2.5, y: 0, z: 0 } });
  expect(scene.getMeshByName('pioneer-coast-trajectory')?.isEnabled()).toBe(false);
  expect(scene.getMeshByName('pioneer-planned-trajectory')?.isEnabled()).toBe(false);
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
  expect(scene.getMeshByName('pioneer-planned-trajectory')?.getTotalVertices()).toBeLessThanOrEqual(
    513
  );
  layer.update(null);
  expect(scene.getMeshByName('pioneer-flight-ship')?.isEnabled()).toBe(false);
  expect(scene.getMeshByName('pioneer-coast-trajectory')?.isEnabled()).toBe(false);
});

test('reuses bounded geometry and materials through repeated prediction updates and refreshes bounds', () => {
  const registered: Array<{ mesh: import('@babylonjs/core').Mesh; diameter: number }> = [];
  const layer = createFlightTrajectoryLayer(scene, (mesh, diameter) => {
    registered.push({ mesh, diameter });
    mesh.scaling.setAll(2);
  });
  const ship = { x: 3, y: 0, z: 0 };
  layer.update({
    points: [ship, { x: 0, y: 4, z: 0 }],
    planned: [ship, { x: 0, y: 5, z: 0 }],
    ship,
    apoapsis: { x: 0, y: 4, z: 0 },
    periapsis: { x: 0, y: 2.7, z: 0 },
    impact: { x: 2.5, y: 0, z: 0 },
  });
  const coast = scene.getMeshByName('pioneer-coast-trajectory') as LinesMesh;
  const planned = scene.getMeshByName('pioneer-planned-trajectory') as LinesMesh;
  const coastGeometry = coast.geometry,
    plannedGeometry = planned.geometry;
  const coastBuffer = coast.getVertexBuffer(VertexBuffer.PositionKind),
    plannedBuffer = planned.getVertexBuffer(VertexBuffer.PositionKind);
  const coastMaterial = coast.material,
    plannedMaterial = planned.material;
  const meshCount = scene.meshes.length,
    materialCount = scene.materials.length,
    geometryCount = scene.geometries.length;
  expect(coast.color.toHexString()).toBe('#93E9EA');
  expect(planned.color.toHexString()).toBe('#FFCF72');
  expect(coast.getTotalIndices()).toBe((513 - 1) * 2);
  expect(planned.getTotalIndices()).toBe(512);
  for (let i = 0; i < 100; i++) {
    layer.update({
      points: [ship, { x: 100 + i, y: 4, z: 0 }],
      planned: [ship, { x: -100 - i, y: 5, z: 0 }],
      ship,
      apoapsis: { x: 0, y: 4, z: 0 },
      periapsis: { x: 0, y: 2.7, z: 0 },
      impact: { x: 2.5, y: 0, z: 0 },
    });
    expect(coast.isEnabled()).toBe(true);
    expect(planned.isEnabled()).toBe(true);
    expect(scene.getMeshByName(coast.name)).toBe(coast);
    expect(scene.getMeshByName(planned.name)).toBe(planned);
    expect(coast.getVertexBuffer(VertexBuffer.PositionKind)).toBe(coastBuffer);
    expect(planned.getVertexBuffer(VertexBuffer.PositionKind)).toBe(plannedBuffer);
    expect(coast.geometry).toBe(coastGeometry);
    expect(planned.geometry).toBe(plannedGeometry);
    expect(coast.material).toBe(coastMaterial);
    expect(planned.material).toBe(plannedMaterial);
    expect(scene.meshes.length).toBe(meshCount);
    expect(scene.materials.length).toBe(materialCount);
    expect(scene.geometries.length).toBe(geometryCount);
  }
  expect(coast.getVerticesData(VertexBuffer.PositionKind)?.[3]).toBe(199);
  expect(planned.getVerticesData(VertexBuffer.PositionKind)?.[3]).toBe(-199);
  expect(coast.getBoundingInfo().boundingBox.maximumWorld.x).toBe(199);
  expect(planned.getBoundingInfo().boundingBox.minimumWorld.x).toBe(-199);
  expect(registered).toHaveLength(4);
  expect(registered.every((r) => r.diameter === 0.045 && r.mesh.scaling.x === 2)).toBe(true);
  layer.update(null);
  expect(coast.isEnabled()).toBe(false);
  expect(planned.isEnabled()).toBe(false);
  layer.update({
    points: [ship, { x: 8, y: 4, z: 0 }],
    planned: [ship, { x: 9, y: 4, z: 0 }],
    ship,
  });
  expect(scene.getMeshByName(coast.name)).toBe(coast);
  expect(coast.isEnabled()).toBe(true);
  expect(planned.isEnabled()).toBe(true);
  expect(coast.getBoundingInfo().boundingBox.maximumWorld.x).toBe(8);
  layer.dispose();
  expect(scene.meshes).toHaveLength(0);
  expect(scene.materials).toHaveLength(0);
  expect(scene.geometries).toHaveLength(0);
  layer.update({ points: [ship, { x: 1, y: 0, z: 0 }], ship });
  expect(scene.meshes).toHaveLength(0);
});

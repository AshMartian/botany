import { NullEngine, Scene, Vector3, Ray } from '@babylonjs/core';
import { it, expect } from 'vitest';
import { runPath } from '@/models/building/RunPath';
import { conveyor } from '@/services/ConveyorMesh';

it.each([1, -1])('turns the deck and rails onto the outgoing tangent on side %i', (side) => {
  const anchors = [
    { x: -4, z: 0 },
    { x: 0, z: 0 },
    { x: 0, z: side * 4 },
  ];
  const points = runPath('belt', anchors);
  expect(points.length).toBeGreaterThan(8);
  expect(points[1].z).toBeCloseTo(0);
  expect(points[points.length - 2].x).toBeCloseTo(0);
  for (const p of points.slice(1, -1))
    expect(Math.hypot(p.x + 1.35, p.z - side * 1.35)).toBeCloseTo(1.35);
  expect(anchors[1]).toEqual({ x: 0, z: 0 });
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      path = points.map((p) => new Vector3(p.x, 0, p.z));
    const [lights, deck] = conveyor(path, scene);
    expect(scene.meshes).toHaveLength(2);
    for (let i = 1; i < path.length; i++) {
      const p = Vector3.Center(path[i - 1], path[i]);
      expect(new Ray(p.add(Vector3.Up()), Vector3.Down(), 2).intersectsMesh(deck).hit).toBe(true);
    }
    expect(lights.getTotalVertices()).toBeGreaterThan(0);
  } finally {
    engine.dispose();
  }
});
it('handles hairpins, repeated points and a short offset between adjacent corners', () => {
  const points = [
    { x: 0, z: 0 },
    { x: 1, z: 0 },
    { x: 1, z: 0 },
    { x: 1, z: 0.55 },
    { x: 0, z: 0.55 },
  ];
  const path = runPath('belt', points);
  expect(path.every((p) => Number.isFinite(p.x) && Number.isFinite(p.z))).toBe(true);
  expect(path).toEqual([points[0], points[1], points[3], points[4]]);
  expect(path.at(-1)).toEqual(points.at(-1));
});

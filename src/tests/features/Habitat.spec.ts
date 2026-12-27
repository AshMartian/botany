import { test, expect } from 'vitest';
import { crewRoute, turn, swapBay, validLayout, rooms } from '@/services/CrewRoute';
import { bendPoint, solveChain } from '@/services/CrewMotion';
import { NullEngine, Scene, Vector3, TransformNode, Quaternion } from '@babylonjs/core';
import { arrangeHabitat } from '@/models/building/HabitatInterior';
import { tracks } from '@/services/ActivityTracks';
import { createProceduralBuilding } from '@/models/building/ProceduralBuildingBuilder';

test('all shifts visit every module and face the direction of travel even in a rotated dome', () => {
  for (let b = 0; b < 4; b++) {
    const jobs = new Set<string>();
    for (let i = 0; i < 960; i++) {
      const time = i * 0.1,
        r = crewRoute(time, b, 0.67, true);
      if (r.activity === 1) jobs.add(r.job);
      if (!r.moving) continue;
      const next = crewRoute(time + 0.0001, b, 0.67, true);
      const delta = Math.atan2(next.x - r.x, next.z - r.z);
      expect(Math.cos(delta - r.facing)).toBeGreaterThan(0.999);
    }
    expect(jobs.size).toBe(4);
  }
  expect(turn(3.13, -3.13, 0.05)).toBeGreaterThan(3.13);
});
test('helmet sequence pauses inside the dome, reverses on exit and fails closed on power loss', () => {
  for (const t of [5.6, 6, 6.5]) {
    const entry = crewRoute(t, 0, 0, true);
    expect(entry.moving).toBe(false);
    expect(entry.removal).toBeGreaterThan(0);
    expect(entry.removal).toBeLessThan(1);
    expect(crewRoute(24 - t, 0, 0, true).removal).toBeCloseTo(entry.removal);
    expect(crewRoute(t, 0, 0, false).removal).toBe(0);
  }
});
test('two-link IK respects length, pole direction and unreachable targets', () => {
  const zero = Vector3.Zero();
  for (const end of [zero, new Vector3(0, -0.66, 0), new Vector3(0, 0, 4)]) {
    const knee = bendPoint(zero, end, Vector3.Forward(), 0.45, 0.43);
    expect(knee.length()).toBeCloseTo(0.45, 5);
    if (end.y < 0) {
      expect(knee.z).toBeGreaterThan(0);
      expect(Vector3.Distance(knee, end)).toBeCloseTo(0.43, 5);
    }
  }
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const nodes = ['root', 'hip', 'knee', 'ankle'].map((name) => new TransformNode(name, scene));
    const [root, hip, knee, ankle] = nodes;
    root.scaling.x = -1;
    root.rotation.y = 1.29;
    root.position.y = 241;
    for (const [i, node] of nodes.entries())
      if (i) {
        node.parent = nodes[i - 1];
        node.rotationQuaternion = Quaternion.Identity();
        if (i > 1) node.position.y = -0.43;
      }
    const goal = new Vector3(0.15, 240.41, 0.1);
    solveChain(hip, knee, ankle, goal, Vector3.Forward());
    expect(Vector3.Distance(ankle.computeWorldMatrix(true).getTranslation(), goal)).toBeLessThan(
      0.001
    );
  } finally {
    engine.dispose();
  }
});
test('furniture is batched by surface and stays attached to the dome', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const home = createProceduralBuilding('habitat_dome', 'test', scene);
    const fixtures = home.getChildMeshes().filter((m) => m.metadata?.furniture);
    expect(fixtures.length).toBeLessThan(36);
    expect(new Set(fixtures.map((m) => m.metadata.bayIndex))).toEqual(new Set([-1, 0, 1, 2, 3]));
    expect(fixtures.every((m) => m.parent === home && m.getTotalVertices() > 0)).toBe(true);
    const layout = swapBay('0123', 0, 3);
    expect(layout).toBe('3120');
    expect(validLayout(layout)).toBe(true);
    expect(validLayout('1103')).toBe(false);
    arrangeHabitat(home, layout);
    const route = crewRoute(12, 0, 0, true, layout);
    expect(route.job).toBe('gather');
    expect(Math.hypot(route.x, route.z)).toBeCloseTo(rooms[3].radius);
    for (const mesh of fixtures.filter((m) => m.metadata.bayIndex === 3)) {
      expect(mesh.rotation.y).toBeCloseTo(Math.atan2(route.x, route.z));
    }
    home.dispose(false, true);
    expect(scene.meshes).toHaveLength(0);
  } finally {
    engine.dispose();
  }
});
test('motion overlays use normalized quaternions and preserve all player-controlled root and leg channels', () => {
  expect(Object.keys(tracks).sort()).toEqual(['console', 'helmet', 'sit', 'tend', 'wave']);
  for (const motion of Object.values(tracks)) {
    expect(motion.Head.length).toBe(160);
    for (const [key, values] of Object.entries(motion)) {
      expect(key).not.toMatch(/Leg|Foot|Hips/);
      for (let i = 0; i < values.length; i += 4)
        expect(Quaternion.FromArray(values, i).length() / 32767).toBeCloseTo(1, 4);
    }
  }
});

import '@/stores/terrainStore';
import { expect, it } from 'vitest';
import { NullEngine, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import {
  budCenter,
  budSettled,
  budStart,
  domeProfile,
  domeShape,
  wallRadius,
} from '@/models/biology/DomeProfile';
import { buildLivingDome, type LivingModel } from '@/models/biology/FungalGeometry';
import { budAngles } from '@/models/biology/Fusion';
import { budSpacing as distance } from '@/models/biology/Budding';

it('a daughter unfolds outward at the same reach as the original bud and stays attached at soil level', () => {
  let previousReach = 0;
  for (let i = 0; i <= 156; i++) {
    const progress = budStart + ((1 - budStart) * i) / 156;
    const { width, height, travel, neck, foot, depth } = domeShape(progress, true);
    const center = budCenter + (distance - budCenter) * travel;
    const reach = center + width * domeProfile.radius;
    expect(reach).toBeGreaterThan(previousReach);
    expect(height).toBeGreaterThanOrEqual(domeProfile.budScale);
    expect(foot).toBe(1);
    expect(depth).toBe(0);
    expect(neck).toBe(0);
    expect((1 + width) * wallRadius(0) - center).toBeGreaterThan(0.07);
    previousReach = reach;
  }
  expect(domeShape(budSettled, true)).toEqual(domeShape(budSettled, false));
  expect(domeShape(1, true)).toEqual(domeShape(1, false));
  expect(domeShape(budStart, false).neck).toBe(1);
});

function extent(model: LivingModel, direction: Vector3) {
  const mesh = model.bell.getChildMeshes(true).find((m) => m.name.endsWith('_film'));
  const positions = mesh?.getVerticesData('position');
  if (!mesh || !positions) throw Error('Missing membrane');
  const matrix = mesh.computeWorldMatrix(true);
  let min = Infinity,
    max = -Infinity,
    height = 0;
  const point = Vector3.Zero();
  for (let i = 0; i < positions.length; i += 3) {
    Vector3.TransformCoordinatesFromFloatsToRef(
      positions[i],
      positions[i + 1],
      positions[i + 2],
      matrix,
      point
    );
    const projection = Vector3.Dot(direction, point);
    min = Math.min(min, projection);
    max = Math.max(max, projection);
    height = Math.max(height, point.y);
  }
  return { min, max, height };
}

it('replaces either lobe without a second cap or root fan and rotates new growth into place', () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const mother = new TransformNode('mother', scene);
    mother.rotation.y = 0.62;
    const daughter = new TransformNode('daughter', scene);
    const a = buildLivingDome(mother),
      b = buildLivingDome(daughter);
    for (const [i, angle] of budAngles.entries()) {
      const heading = mother.rotation.y + angle;
      daughter.rotation.y = heading + Math.sign(angle) * (Math.PI - Math.abs(angle));
      const direction = new Vector3(Math.sin(heading), 0, Math.cos(heading));
      daughter.position.copyFrom(direction.scale(distance));
      const towardMother = {
        angle: heading + Math.PI - daughter.rotation.y,
        distance,
        growth: 1,
        parent: true,
      };
      a.grow(1, 0);
      const old = extent(a, direction);
      expect(old.max).toBeCloseTo(budCenter + domeProfile.radius * domeProfile.budScale, 2);
      a.grow(1, 0, [{ angle, distance, growth: 0 }]);
      expect(extent(a, direction).max).toBeCloseTo(old.max);
      a.grow(1, 0, [{ angle, distance, growth: 0.17 }]);
      const receding = extent(a, direction).max;
      expect(receding).toBeLessThan(old.max);
      expect(receding).toBeGreaterThan(domeProfile.radius);
      a.grow(1, 0, [{ angle, distance, growth: budStart, child: true }], true);
      expect(a.brood[i].isEnabled()).toBe(false);
      expect(a.brood[1 - i].isEnabled()).toBe(true);
      expect(extent(a, direction).max).toBeCloseTo(domeProfile.radius, 2);
      // First frame precedes the first simulated tick on a newly saved site.
      b.grow(0, 0, [towardMother], true, true);
      const first = extent(b, direction);
      expect(Math.abs(first.max - old.max)).toBeLessThan(0.012);
      expect(first.height).toBeCloseTo(3.29, 2);
      expect(first.min).toBeLessThan(wallRadius(0));
      expect(b.veins.neck).toBe(0);
      expect(b.fan.isEnabled()).toBe(false);
      expect(b.doors.isEnabled()).toBe(false);
      expect(b.forest.trees.isEnabled()).toBe(false);
      b.grow(0.72, 1, [towardMother], true, true);
      expect(b.forest.trees.isEnabled()).toBe(true);
      const garden = b.forest.trees.parent;
      if (!(garden instanceof TransformNode)) throw Error('Missing forest');
      expect(garden.scaling.asArray()).toEqual(b.bell.scaling.asArray());
      b.grow(1, 2, [towardMother], true, true);
      expect(b.bell.position.length()).toBeCloseTo(0);
      expect(b.bell.scaling.asArray()).toEqual([1, 1, 1]);
      expect(b.doors.isEnabled()).toBe(true);
      expect(b.brood.filter((node) => node.isEnabled())).toHaveLength(1);
    }
    a.grow(1, 0);
    expect(a.brood.every((node) => node.isEnabled())).toBe(true);
    b.grow(budStart, 0, [], false, true);
    expect(b.veins.neck).toBe(0);
    expect(b.bell.scaling.x).toBeCloseTo(domeProfile.budScale);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

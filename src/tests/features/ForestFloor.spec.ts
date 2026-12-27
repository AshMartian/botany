import '@/stores/terrainStore';
import { it, expect } from 'vitest';
import { Mesh, NullEngine, PBRMaterial, Scene, TransformNode } from '@babylonjs/core';
import { groundField, understory } from '@/models/biology/ForestFloor';
import { grassLimit } from '@/models/biology/Grass';
import { gardenBeds } from '@/models/biology/Garden';
import { buildLivingDome } from '@/models/biology/FungalGeometry';

it('clears every walking direction and shades the root and garden contacts', () => {
  const roots = [{ x: -2.9, z: -1.9 }];
  for (const a of [1.13, -1.3, 2.27, -Math.PI, Math.PI / 2]) {
    const field = groundField([a], roots);
    for (const heading of [0, a])
      for (let i = 0; i <= 70; i++) {
        const r = i / 10;
        const p = field(r * Math.sin(heading), r * Math.cos(heading));
        expect(p.path).toBe(0);
        expect(p.clear).toBeLessThan(-0.7);
      }
    for (const { x, z } of [...gardenBeds, ...roots]) {
      const p = field(x, z);
      expect(p.shade).toBeLessThan(0.5);
      expect(p.clear).toBeLessThan(0);
    }
  }
});

it('shares the normal tile, draws curved grass in one bounded batch and releases it beyond range', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const dome = new TransformNode('loam', scene);
    const model = buildLivingDome(dome);
    model.grow(1, 0);
    const floor = scene.getMeshByName('loam_floor_tissue');
    if (!(floor instanceof Mesh) || !(floor.material instanceof PBRMaterial))
      throw Error('Missing soil');
    const before = floor.getVerticesData('position')?.slice();
    const m = floor.material;
    const draw = understory(floor, model.forest.trunkBases);
    if (!draw) throw Error('Missing soil shader');
    const route = [1.18];
    const blades = () => scene.meshes.filter((v) => v.name.endsWith('_grass'));
    draw(route, 50, 1, true);
    expect(blades()).toHaveLength(0);
    draw(route, 3, 1, true);
    expect(m.bumpTexture).toBeTruthy();
    expect(m.ambientTexture).toBeTruthy();
    expect(blades()).toHaveLength(1);
    const grass = blades()[0];
    const near = grass.subMeshes[0].indexCount;
    expect(near).toBeGreaterThan(0);
    expect(near).toBeLessThanOrEqual(grassLimit * 15);
    expect(grass.checkCollisions || grass.isPickable).toBe(false);
    expect(grass.parent).toBe(floor);
    const points = grass.getVerticesData('position');
    const colors = grass.getVerticesData('color');
    if (!points || !colors) throw Error('Missing blades');
    const field = groundField(route, model.forest.trunkBases);
    let clearance = Infinity;
    for (let i = 0; i < points.length; i += 21) {
      const x = (points[i] + points[i + 3]) / 2,
        z = (points[i + 2] + points[i + 5]) / 2;
      clearance = Math.min(clearance, field(x, z).clear);
    }
    expect(clearance).toBeGreaterThan(0);
    expect(colors[1]).toBeLessThan(colors[25]);
    expect(points[19]).toBeGreaterThan(points[1]);
    draw(route, 20, 1, true);
    expect(grass.subMeshes[0].indexCount).toBeLessThan(near);
    expect(grass.subMeshes[0].indexCount).toBeGreaterThan(0);
    draw(route, 32, 1, true);
    expect(grass.isEnabled()).toBe(false);
    draw(route, 45, 1, true);
    expect(grass.isDisposed()).toBe(true);
    draw(route, 4, 1, true);
    expect(blades()[0].getVerticesData('position')?.slice(0, 84)).toEqual(points.slice(0, 84));
    const map = m.ambientTexture;
    draw([-1.15], 3, 1, true);
    expect(blades()).toHaveLength(1);
    expect(m.ambientTexture).not.toBe(map);
    expect(floor.getVerticesData('position')).toEqual(before);
    draw([], 4, 1, false);
    expect(blades()).toHaveLength(0);
  } finally {
    engine.dispose();
  }
});

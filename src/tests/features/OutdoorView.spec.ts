import '@/stores/terrainStore';
import { FreeCamera, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { expect, it } from 'vitest';
import { SEEDER } from '@/models/machines/Irrigation';
import { pioneerSeed } from '@/models/biology/FlowerGenes';
import { outdoorView } from '@/services/OutdoorView';
import type { OutdoorStand } from '@/models/biology/Outdoor';
import { setSurfaceQuality } from '@/models/scene/SurfaceMaterials';

function patch(): OutdoorStand {
  return {
    plants: [{ id: 1, genes: pioneerSeed('moss'), x: 2, z: 3, growth: 0.35, health: 1, age: 10 }],
    water: 1,
    spray: 4,
    serial: 1,
    status: 'Growing',
  };
}

it('roots saved seeds in the sampled slope, animates spray, and disposes cleared plots', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    new FreeCamera('player', Vector3.Zero(), scene);
    const site = {
      id: 's',
      blueprintId: SEEDER,
      position: { x: 5, y: 2, z: -4 },
      rotation: { x: 0, y: 1, z: 0, w: 0 },
    };
    const s = patch();
    const plant = s.plants[0];
    const draw = outdoorView(scene, (x, z) => 2 + 0.1 * x - 0.2 * z);
    const step = (dt = 0.25) => draw([site], { s }, dt);
    const mesh = () => scene.meshes.find((m) => m.metadata?.speciesKey === plant.genes.key);
    step();
    const water = scene.getMeshByName('outdoor_s_spray');
    const initial = mesh();
    if (!initial || !water) throw Error('Missing plant or spray');
    initial.computeWorldMatrix(true);
    expect(initial.getAbsolutePosition().x).toBeCloseTo(7);
    expect(initial.getAbsolutePosition().z).toBeCloseTo(-1);
    expect(initial.getAbsolutePosition().y).toBeCloseTo(2.9, 1);
    expect(water.isPickable).toBe(false);
    const points = water.getVerticesData('position')?.slice();
    step(0.017);
    expect(water.getVerticesData('position')).not.toEqual(points);
    expect(plant.growth).toBe(0.35);
    expect(s.water).toBe(1);
    expect(mesh()).toBe(initial);
    site.position.x -= 2;
    s.spray = 0;
    step();
    expect(water.isDisposed()).toBe(true);
    initial.computeWorldMatrix(true);
    expect(initial.getAbsolutePosition().x).toBeCloseTo(5);
    expect(initial.getAbsolutePosition().y).toBeCloseTo(2.7, 1);
    plant.growth = 1;
    step();
    expect(initial.isDisposed()).toBe(true);
    const adult = mesh();
    plant.health = 0;
    plant.wither = 9;
    step();
    expect(mesh()).toBe(adult);
    expect(adult?.parent?.getClassName()).toBe('TransformNode');
    expect(
      scene.getTransformNodeByName('outdoor_s')?.getChildTransformNodes()[0].scaling.y
    ).toBeLessThan(1);
    s.plants = [];
    step();
    expect(adult?.isDisposed()).toBe(true);
    expect(scene.meshes).toHaveLength(0);
  } finally {
    engine.dispose();
  }
});

it('keeps a distance budget and releases a seeder when its building disappears', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    new FreeCamera('player', Vector3.Zero(), scene);
    const sites = [8, 42, 4, 3, 21].map((x) => ({
      id: String(x),
      blueprintId: SEEDER,
      position: { x, y: 0, z: 0 },
    }));
    const stands = Object.fromEntries(sites.map((site) => [site.id, patch()]));
    const draw = outdoorView(scene, () => 0);
    setSurfaceQuality(scene, 'high');
    draw(sites, stands, 0.3);
    const shown = () => scene.meshes.filter((m) => m.metadata?.speciesKey);
    expect(shown()).toHaveLength(3);
    expect(scene.getTransformNodeByName('outdoor_42')).toBeNull();
    setSurfaceQuality(scene, 'low');
    draw(sites, stands, 0.3);
    expect(shown()).toHaveLength(1);
    expect(scene.getTransformNodeByName('outdoor_3')).toBeTruthy();
    draw([], stands, 0.3);
    expect(scene.meshes).toHaveLength(0);
  } finally {
    engine.dispose();
  }
});

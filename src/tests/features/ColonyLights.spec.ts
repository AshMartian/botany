import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { NullEngine, Scene, TransformNode, Vector3, Quaternion } from '@babylonjs/core';
import { expect, it } from 'vitest';
import { districtLights, mountFixture } from '@/models/scene/ColonyLights';
import { FLOODLIGHT } from '@/models/building/FloodlightSpec';
import { dispatchFactoryEnergy } from '@/models/machines/FactoryEnergy';
import { newProduction } from '@/models/machines/Production';
import { requestedLight } from '@/models/machines/GrowLights';

it('uses actual local dusk power, forecasts the full night and draws nothing on standby', () => {
  const state = newProduction();
  const site = (id: string) => ({
    id,
    blueprintId: id,
    position: Vector3.Zero(),
    rotation: Quaternion.Identity(),
  });
  const flood = site(FLOODLIGHT.id);
  const solar = site('solar_array_01');
  const run = (sun: number, power: number, paused = false) =>
    dispatchFactoryEnergy(
      state,
      [flood, solar],
      { [flood.id]: paused },
      new Map([[solar.id, power / 12]]),
      new Map([[flood.id, requestedLight(sun, flood.id)]])
    );
  const noon = run(0.8, 0);
  expect(noon.demandKw).toBe(0);
  expect(noon.nightLightingKw).toBe(0.3);
  expect(run(0, 12).growLights.get(flood.id)).toEqual({ level: 1, demandKw: 0.3 });
  expect(run(0.09, 12).growLights.get(flood.id)).toEqual({ level: 0.5, demandKw: 0.15 });
  expect(run(0, 0.15).growLights.get(flood.id)?.level).toBeCloseTo(0.5);
  expect(run(0, 0).growLights.get(flood.id)?.level).toBe(0);
  expect(run(0, 12, true).growLights.has(flood.id)).toBe(false);
});
it('moves the beam with the paid post, reuses slots and clears removed or unpowered sites', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const lights = districtLights(scene);
    const root = new TransformNode('post', scene);
    const levels = new Map([['post', { level: 1 }]]);
    mountFixture(root, 'post', FLOODLIGHT.id);
    const frame = () => lights.frame(Vector3.Zero(), levels, 'post');
    frame();
    const beam = lights.beams[0];
    expect(beam.position.asArray()).toEqual([0, 4.2, 0.9]);
    expect(beam.direction.asArray()).toEqual([0, -0.8, 0.6]);
    root.rotationQuaternion = Quaternion.RotationYawPitchRoll(Math.PI / 2, 0, 0);
    root.position.set(6, 1, 2);
    frame();
    expect(beam.position.x).toBeCloseTo(6.9);
    expect(beam.position.z).toBeCloseTo(2);
    expect(beam.direction.x).toBeCloseTo(0.6);
    expect(beam.direction.z).toBeCloseTo(0);
    expect(beam.range).toBe(16);
    expect(beam.angle).toBeGreaterThan(Math.PI / 2);
    const intensity = beam.intensity;
    expect(intensity).toBeGreaterThan(200);
    levels.set('post', { level: 0.5 });
    frame();
    expect(beam.intensity).toBe(intensity / 2);
    levels.clear();
    frame();
    expect(beam.intensity).toBe(0);
    for (let i = 0; i < 30; i++) {
      const other = new TransformNode('other' + i, scene);
      mountFixture(other, other.name, 'hydroponics_01');
      levels.set(other.name, { level: 1 });
    }
    levels.set('post', { level: 1 });
    frame();
    expect(lights.beams).toHaveLength(2);
    expect(beam.metadata).toBe('post');
    root.dispose();
    frame();
    expect(beam.metadata).not.toBe('post');
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

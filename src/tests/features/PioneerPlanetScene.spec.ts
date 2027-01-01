import { expect, it } from 'vitest';
import { Color4, FreeCamera, MeshBuilder, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { createPioneerPlanetScene } from '@/services/PioneerPlanetScene';
import { COMPRESSED_MARS, PIONEER_VEHICLE } from '@/models/starship/PlanetFlightConfig';

it('presents a curved reference surface in space, preserves radial camera framing and restores the terrain view', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.fogEnabled = true;
  scene.clearColor = new Color4(0.8, 0.5, 0.3, 1);
  const sky = MeshBuilder.CreateBox('Mars sky', {}, scene);
  sky.visibility = 0.8;
  const terrain = MeshBuilder.CreateGround('terrain_chunk_0_0', {}, scene);
  terrain.visibility = 0.7;
  const camera = new FreeCamera('test', Vector3.Zero(), scene);
  const adapter = createPioneerPlanetScene(scene),
    R = COMPRESSED_MARS.radius;
  const position = { x: R + 8000, y: 20 - R, z: 0 };
  const p = new Vector3(position.x, position.y, position.z);
  camera.position.copyFrom(p.add(new Vector3(0, 10, 30)));
  camera.setTarget(p);
  try {
    adapter.update(
      {
        position,
        velocity: { x: 0, y: 0, z: 0 },
        fuel: 0.3,
        throttle: 0,
        pitch: 0,
        yaw: 0,
        roll: 0,
      },
      { planet: COMPRESSED_MARS, vehicle: PIONEER_VEHICLE, anchor: { x: 0, y: 20, z: 0 } },
      camera
    );
    expect(scene.getMeshByName('Pioneer curved Mars')!.isEnabled()).toBe(true);
    expect(scene.getMeshByName('Pioneer orbital stars')!.isEnabled()).toBe(true);
    expect(scene.fogEnabled).toBe(false);
    expect(sky.visibility).toBe(0);
    expect(terrain.visibility).toBe(0);
    expect(camera.position.x - p.x).toBeCloseTo(0, 6);
    expect(camera.position.y - p.y).toBeCloseTo(10, 6);
    expect(camera.maxZ).toBeGreaterThan(100000);
    adapter.restore();
    expect(scene.fogEnabled).toBe(true);
    expect(sky.visibility).toBe(0.8);
    expect(terrain.visibility).toBe(0.7);
    expect(scene.getMeshByName('Pioneer curved Mars')!.isEnabled()).toBe(false);
  } finally {
    adapter.dispose();
    scene.dispose();
    engine.dispose();
  }
});

it('keeps a continuously climbing shuttle in the helper camera aim instead of reusing the previous frame target', async () => {
  const { createPioneerFlightCamera } = await import('@/services/PioneerFlightCamera');
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const helper = createPioneerFlightCamera(scene),
    adapter = createPioneerPlanetScene(scene);
  scene.activeCamera = helper.camera;
  const environment = {
    planet: COMPRESSED_MARS,
    vehicle: PIONEER_VEHICLE,
    anchor: { x: 0, y: 20, z: 0 },
  };
  try {
    for (let i = 0; i < 100; i++) {
      const p = new Vector3(0, 20 + i * 1.5, 0);
      helper.update(p, 0, 0.05);
      adapter.update(
        {
          position: p,
          velocity: { x: 0, y: 30, z: 0 },
          fuel: 0.3,
          throttle: 1,
          pitch: 0,
          yaw: 0,
          roll: 0,
        },
        environment,
        helper.camera
      );
      const wanted = p
        .add(new Vector3(0, 4, 0))
        .subtract(helper.camera.position)
        .normalize();
      const actual = helper.camera.getForwardRay().direction.normalize();
      expect(Vector3.Dot(actual, wanted), `climb frame ${i}`).toBeGreaterThan(0.9999);
      expect(helper.camera.getTarget().y).toBeCloseTo(p.y + 4, 3);
    }
  } finally {
    adapter.dispose();
    helper.dispose();
    scene.dispose();
    engine.dispose();
  }
});

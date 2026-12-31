import { expect, it } from 'vitest';
import {
  FreeCamera,
  NullEngine,
  Texture,
  Vector3,
  Vector4,
  type UniformBuffer,
} from '@babylonjs/core';
import { createAtlasMapMaterial, createAtlasScene } from '@/models/navigation/PlanetRenderer';
import { trackGlobeSun } from '@/models/navigation/GlobeSun';
import { toGlobe } from '@/models/navigation/AtlasCoordinates';
import { GLOBE_RADIUS } from '@/models/navigation/AtlasViewScale';
import { sampleMars, sunAtGlobe, SOL_SECONDS } from '@/models/MarsClimate';

it('aligns the moving atlas terminator to local sun elevation and fades it out for the survey', () => {
  const engine = new NullEngine();
  const scene = createAtlasScene(engine);
  try {
    const camera = new FreeCamera('view', new Vector3(8, 0, 0), scene);
    let t = 0;
    const sun = trackGlobeSun(scene, () => sunAtGlobe(t, 360));
    const material = createAtlasMapMaterial('tile', scene, new Texture(null, scene));
    const plugin = material.pluginManager!.getPlugin('GlobeSun')!;
    const frame = new Vector4();
    const bind = () => {
      scene.onBeforeRenderObservable.notifyObservers(scene);
      plugin.bindForSubMesh(
        {
          updateVector4: (_: string, value: Vector4) => frame.copyFrom(value),
        } as unknown as UniformBuffer,
        scene,
        engine,
        null!
      );
    };
    for (t of [0, SOL_SECONDS / 2, SOL_SECONDS * 168.1]) {
      bind();
      const toSun = new Vector3(frame.x, frame.y, frame.z);
      expect(frame.w).toBe(1);
      expect(Vector3.Distance(toSun, sun.direction.negate())).toBeLessThan(1e-6);
      for (const p of [
        { x: 8192, z: 4608 },
        { x: 0, z: 1 },
        { x: 18200, z: 9210 },
      ]) {
        const v = toGlobe(p, 1);
        expect(Vector3.Dot(new Vector3(v.x, v.y, v.z), toSun)).toBeCloseTo(
          sampleMars(p, t, 360).up,
          6
        );
      }
    }
    camera.position.x = GLOBE_RADIUS + 0.005;
    bind();
    expect(frame.w).toBe(0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

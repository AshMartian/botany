import { FreeCamera, NullEngine, PBRMaterial, RawTexture, Scene, Vector3 } from '@babylonjs/core';
import { createPinia, setActivePinia } from 'pinia';
import { expect, it, vi } from 'vitest';
import { sampleMars } from '@/models/MarsClimate';
import { QUALITY_PRESETS } from '@/models/performance/QualityProfiles';
import { constructionFogDensity, installAtmosphere, localClimate } from '@/models/scene/Atmosphere';
import { TerrainBiomePlugin } from '@/models/terrain/TerrainMaterial';
import { usePerformanceStore } from '@/stores/performanceStore';

it.each(['low', 'balanced', 'high'] as const)(
  'keeps the visible work area legible at oblique and overhead zoom on %s',
  (quality) => {
    const density =
      localClimate(1, 9, 0).density * Math.sqrt(800 / QUALITY_PRESETS[quality].fogEnd);
    for (const down of [Math.sin(0.36), Math.sin(0.56), Math.sin(1.5), 1]) {
      let last = density;
      for (const distance of [7, 30, 55, 88, 138, 340]) {
        const height = down * distance;
        const fog = constructionFogDensity(density, height, down);
        expect(fog).toBeLessThan(last);
        expect(fog).toBeGreaterThan(constructionFogDensity(density / 2, height, down));
        expect(Math.exp(-fog * distance)).toBeGreaterThan(0.72);
        last = fog;
      }
    }
    expect(constructionFogDensity(density, 0, 1)).toBe(density);
    expect(constructionFogDensity(density, 50, 0)).toBe(density);
    expect(constructionFogDensity(density, 50, -1)).toBe(density);
  }
);

it('updates during orbit without resampling weather and restores walking fog on handoff', () => {
  setActivePinia(createPinia());
  const engine = new NullEngine();
  const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
  try {
    const scene = new Scene(engine);
    const walk = new FreeCamera('player', new Vector3(0, 300, 0), scene);
    const drone = new FreeCamera('construction-view', new Vector3(0, 355, -80), scene);
    vi.stubGlobal('camera', { meshHead: { position: walk.position } });
    usePerformanceStore().mode = 'low';
    scene.fogEnd = QUALITY_PRESETS.low.fogEnd;
    let samples = 0;
    let dust = 0.7;
    installAtmosphere(scene, (p) => {
      samples++;
      return { ...sampleMars(p, 0, 0), dust };
    });
    const frame = (camera: FreeCamera, pitch: number) => {
      scene.activeCamera = camera;
      camera.rotation.x = pitch;
      camera.getViewMatrix(true);
      scene.onBeforeRenderObservable.notifyObservers(scene);
      return scene.fogDensity;
    };
    const surface = frame(walk, 0);
    const top = frame(drone, 1.5);
    expect(top).toBeLessThan(surface);
    expect(frame(drone, 0.56)).toBeLessThan(top);
    expect(samples).toBe(2);
    expect(scene.metadata.climate.dust).toBe(0.7);
    expect(scene.fogEnd).toBe(250);
    expect(frame(walk, 1.5)).toBeCloseTo(surface, 8);
    frame(drone, 0.56);
    dust = 1;
    expect(frame(walk, 0)).toBeGreaterThan(surface);
  } finally {
    now.mockRestore();
    vi.unstubAllGlobals();
    engine.dispose();
  }
});

it('reserves the work radius only for the drone and keeps the seam centered on the player', () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const walk = new FreeCamera('player', new Vector3(1, 300, 3), scene);
    const drone = new FreeCamera('construction-view', new Vector3(70, 355, -80), scene);
    vi.stubGlobal('camera', { meshHead: { getAbsolutePosition: () => walk.position } });
    const material = new PBRMaterial('worksite', scene);
    const map = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene);
    const plugin = new TerrainBiomePlugin(material, {} as never, map, map);
    const buffer = material._uniformBuffer;
    const writes = vi.spyOn(buffer, 'updateFloat4').mockImplementation(() => {});
    vi.spyOn(buffer, 'updateFloat3').mockImplementation(() => {});
    vi.spyOn(buffer, 'updateFloat').mockImplementation(() => {});
    vi.spyOn(buffer, 'setTexture').mockImplementation(() => {});
    scene.fogEnd = 250;
    for (const camera of [walk, drone, walk]) {
      scene.activeCamera = camera;
      plugin.bindForSubMesh(buffer, scene);
    }
    expect(writes.mock.calls.filter(([name]) => name === 'tbView')).toEqual([
      ['tbView', 1, 3, 250, 0],
      ['tbView', 1, 3, 250, 80],
      ['tbView', 1, 3, 250, 0],
    ]);
  } finally {
    vi.unstubAllGlobals();
    engine.dispose();
  }
});

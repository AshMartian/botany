import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DirectionalLight,
  MaterialDefines,
  Mesh,
  NullEngine,
  PointLight,
  Scene,
  ShadowGenerator,
  SpotLight,
  Vector3,
} from '@babylonjs/core';
import { PrepareDefinesForLights } from '@babylonjs/core/Materials/materialHelper.functions';
import {
  finishTerrainLightDefines,
  terrainLightDefaults,
} from '@/models/terrain/TerrainLightDefines';
let engine: NullEngine, scene: Scene, sun: DirectionalLight, lamp: PointLight;
function definitions(stable = true, maximum = 4) {
  const declarations = Object.fromEntries(
    Object.entries(stable ? terrainLightDefaults(maximum) : {}).map(([key, value]) => [
      key,
      { type: 'boolean', default: value },
    ])
  );
  return new MaterialDefines(declarations);
}
function prepare(mesh: Mesh, defines: MaterialDefines, maximum = 4) {
  defines.markAsLightDirty();
  PrepareDefinesForLights(scene, mesh, defines as any, true, maximum);
  finishTerrainLightDefines(defines);
}
const macros = (defines: MaterialDefines) => defines.toString().trim().split('\n').sort();
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  sun = new DirectionalLight('sun', new Vector3(0, -1, 0), scene);
  lamp = new PointLight('excavation', Vector3.Zero(), scene);
  lamp.setEnabled(false);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});
describe('terrain light shader cache identity', () => {
  it('reuses the same key when a lamp is active initially or enabled after initial preparation', () => {
    const old = definitions(),
      unseeded = definitions(false),
      first = new Mesh('existing', scene);
    prepare(first, unseeded);
    prepare(first, old);
    old.markAsProcessed();
    lamp.setEnabled(true);
    prepare(first, old);
    prepare(first, unseeded);
    const replacement = new Mesh('replacement', scene),
      fresh = definitions(),
      unseededFresh = definitions(false);
    prepare(replacement, fresh);
    prepare(replacement, unseededFresh);
    expect(macros(unseeded)).toEqual(macros(unseededFresh));
    expect(unseeded.toString()).not.toBe(unseededFresh.toString());
    expect(macros(old)).toEqual(macros(fresh));
    expect(old.toString()).toBe(fresh.toString());
  });
  it('retains that key through lamp disable/re-enable and a different mesh', () => {
    lamp.setEnabled(true);
    const mesh = new Mesh('existing', scene),
      old = definitions();
    prepare(mesh, old);
    const initial = old.toString();
    lamp.setEnabled(false);
    prepare(mesh, old);
    expect(old.toString()).not.toContain('#define POINTLIGHT1\n');
    lamp.setEnabled(true);
    prepare(mesh, old);
    const fresh = definitions();
    prepare(new Mesh('replacement', scene), fresh);
    expect(old.toString()).toBe(initial);
    expect(fresh.toString()).toBe(initial);
  });
  it('preserves the active-light budget and shader semantics with additional work lights', () => {
    for (let i = 0; i < 3; i++) new PointLight('work' + i, new Vector3(i, 1, 0), scene);
    const mesh = new Mesh('native', scene);
    for (const enabled of [false, true]) {
      lamp.setEnabled(enabled);
      const stable = definitions(),
        reference = definitions(false);
      prepare(mesh, stable);
      prepare(mesh, reference);
      expect(macros(stable)).toEqual(macros(reference));
      expect((stable as any).LIGHTCOUNT).toBe(4);
      expect(mesh.lightSources.includes(lamp)).toBe(enabled);
      expect(lamp.intensity).toBe(1);
    }
  });
  it('keeps real shadow flags and spotlight replacement visible in the serialized shader', () => {
    const mesh = new Mesh('native', scene);
    mesh.receiveShadows = true;
    const stable = definitions();
    prepare(mesh, stable);
    const shadow = new ShadowGenerator(32, sun);
    shadow.addShadowCaster(mesh);
    prepare(mesh, stable);
    const reference = definitions(false);
    prepare(mesh, reference);
    expect(macros(stable)).toEqual(macros(reference));
    expect((stable as any).SHADOW0).toBe(true);
    expect(stable.toString()).toContain('#define SHADOW0\n');
    new SpotLight('work', Vector3.Zero(), new Vector3(0, -1, 0), Math.PI / 3, 2, scene);
    prepare(mesh, stable);
    expect(stable.toString()).toContain('#define SPOTLIGHT1\n');
    shadow.dispose();
  });
  it('retains cache identity when existing room lighting grows from four to five slots', () => {
    const old = definitions(),
      mesh = new Mesh('existing', scene);
    prepare(mesh, old, 4);
    lamp.setEnabled(true);
    for (let i = 0; i < 3; i++) new PointLight('room' + i, Vector3.Zero(), scene);
    prepare(mesh, old, 5);
    const fresh = definitions(true, 5);
    prepare(new Mesh('fresh', scene), fresh, 5);
    expect((old as any).LIGHTCOUNT).toBe(5);
    expect(macros(old)).toEqual(macros(fresh));
    expect(old.toString()).toBe(fresh.toString());
  });
  it('does not alias different light counts or native and volume features', () => {
    const mesh = new Mesh('native', scene),
      stable = definitions();
    prepare(mesh, stable);
    const native = stable.toString();
    lamp.setEnabled(true);
    prepare(mesh, stable);
    expect(stable.toString()).not.toBe(native);
    const lit = stable.toString();
    (stable as any).TERRAIN_VOLUME = true;
    stable.markAsUnprocessed();
    finishTerrainLightDefines(stable);
    expect(stable.toString()).not.toBe(lit);
    expect(stable.toString()).toContain('#define TERRAIN_VOLUME\n');
  });
});

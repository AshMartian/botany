import { it, expect, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  NullEngine,
  Scene,
  FreeCamera,
  Vector3,
  MeshBuilder,
  Animation,
  PrecisionDate,
} from '@babylonjs/core';
import GlobalMap from '@/models/terrain/GlobalMap';
import { useAppStore } from '@/stores/appStore';

it('keeps world updates running without drawing terrain behind the full-screen atlas', async () => {
  setActivePinia(createPinia());
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('world', new Vector3(0, 0, -6), scene);
  camera.setTarget(Vector3.Zero());
  camera.layerMask = 4;
  const terrain = MeshBuilder.CreateSphere('terrain-preview', { diameter: 2 }, scene);
  const evaluate = vi.spyOn(terrain, 'computeWorldMatrix');
  const candidates = scene.getActiveMeshCandidates;
  let updates = 0;
  scene.onBeforeRenderObservable.add(() => {
    updates++;
  });
  const map = new GlobalMap(scene);
  try {
    scene.render();
    expect(scene.getActiveMeshes().length).toBe(1);
    await map.open();
    evaluate.mockClear();
    scene.render();
    expect(evaluate).not.toHaveBeenCalled();
    expect(scene.animationsEnabled).toBe(false);
    expect(scene.getActiveMeshes().length).toBe(0);
    expect(updates).toBe(2);
    useAppStore().setMapOpen(false);
    scene.render();
    expect(scene.getActiveMeshes().length).toBe(1);
    expect(updates).toBe(3);
    expect(camera.layerMask).toBe(4);
    expect(scene.animationsEnabled).toBe(true);
    expect(scene.getActiveMeshCandidates).toBe(candidates);
  } finally {
    map.dispose();
    scene.dispose();
    engine.dispose();
  }
});

it('resumes hidden animations without catching up the entire time spent in the atlas', async () => {
  setActivePinia(createPinia());
  const engine = new NullEngine();
  const scene = new Scene(engine);
  new FreeCamera('world', new Vector3(0, 0, -6), scene);
  let now = 1000;
  const clock = vi.spyOn(PrecisionDate, 'Now', 'get').mockImplementation(() => now);
  const target = { value: 0 };
  const animation = new Animation('visible-motion', 'value', 60, Animation.ANIMATIONTYPE_FLOAT);
  animation.setKeys([
    { frame: 0, value: 0 },
    { frame: 120, value: 120 },
  ]);
  scene.beginDirectAnimation(target, [animation], 0, 120, true);
  const map = new GlobalMap(scene);
  try {
    scene.render();
    now += 100;
    scene.render();
    const before = target.value;
    await map.open();
    now += 60000;
    scene.render();
    expect(target.value).toBe(before);
    useAppStore().setMapOpen(false);
    now += 16;
    scene.render();
    expect(scene.deltaTime).toBeLessThan(20);
    expect(target.value - before).toBeCloseTo(0.96, 3);
  } finally {
    map.dispose();
    clock.mockRestore();
    scene.dispose();
    engine.dispose();
  }
});

it('disposal while open preserves existing animation and render settings', async () => {
  setActivePinia(createPinia());
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('world', Vector3.Zero(), scene);
  camera.layerMask = 8;
  scene.animationsEnabled = false;
  scene.renderTargetsEnabled = false;
  const candidates = scene.getActiveMeshCandidates;
  const map = new GlobalMap(scene);
  try {
    await map.open();
    map.dispose();
    expect(scene.animationsEnabled).toBe(false);
    expect(scene.renderTargetsEnabled).toBe(false);
    expect(scene.getActiveMeshCandidates).toBe(candidates);
    expect(camera.layerMask).toBe(8);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

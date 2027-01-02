import { readFileSync } from 'node:fs';
import { test, expect, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { MeshBuilder, Color3, LoadAssetContainerAsync, NullEngine, Scene } from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { usePlayerStore } from '@/stores/playerStore';
import Animation, { animationSnapshot } from '@/models/common/character/Animation';
import {
  animationCameraDirector,
  animationCameraSnapshot,
} from '@/models/playerSelf/AnimationCamera';
import { Vector3 } from '@babylonjs/core';

test('Terr-A keeps a continuous walk and normalized weights through interrupted transitions', async () => {
  setActivePinia(createPinia());
  const engine = new NullEngine();
  const scene = new Scene(engine);
  globalThis.scene = scene;
  vi.spyOn(engine, 'getDeltaTime').mockReturnValue(1000 / 60);
  const store = usePlayerStore();
  const id = 'gait';
  store.setPlayerId(id);
  store.addPlayer(id, Color3.White());
  store.setIsFlying(id, false);
  try {
    const bytes = readFileSync('public/resources/graphics/characters/SpaceGirl.glb');
    const source = await LoadAssetContainerAsync(new Uint8Array(bytes), scene, {
      pluginExtension: '.glb',
      pluginOptions: { gltf: { skipMaterials: true } },
    });
    const instance = source.instantiateModelsToScene((n) => n);
    for (const clip of instance.animationGroups) clip.name += '_' + id;
    MeshBuilder.CreateBox('playerFoot_' + id, { height: 1.78 }, scene);
    const controller = new Animation(id);
    const active = () => instance.animationGroups.filter((g) => g.isPlaying);
    const advance = (frames: number) => {
      for (let i = 0; i < frames; i++) {
        scene.onBeforeAnimationsObservable.notifyObservers(scene);
        const clips = active();
        expect(clips.reduce((sum, g) => sum + g.weight, 0)).toBeCloseTo(1, 6);
        for (const clip of clips) {
          expect(clip.weight).toBeGreaterThan(0);
          expect(clip.animatables.every((a) => a.weight === clip.weight)).toBe(true);
        }
      }
    };
    expect(active().map((g) => g.name)).toEqual(['Idle_gait']);
    store.setSpeedType(id, 'Walk');
    store.setSpeed(id, 1.25 / 60);
    advance(16);
    expect(active().map((g) => g.name)).toEqual(['Walk_gait']);
    const walk = active()[0];
    const ankle = instance.skeletons[0].bones
      .find((b) => b.name.endsWith(':LeftFoot'))
      ?.getTransformNode();
    if (!ankle) throw Error('Missing left ankle');
    walk.goToFrame(walk.from);
    const start = ankle.computeWorldMatrix(true).getTranslation();
    walk.goToFrame(walk.to);
    expect(ankle.computeWorldMatrix(true).getTranslation().equalsWithEpsilon(start, 0.001)).toBe(
      true
    );
    for (const gait of ['Run', 'Sprint', 'Run', 'Walk', 'Idle']) {
      store.setSpeedType(id, gait);
      advance(3);
    }
    advance(16);
    expect(active().map((g) => g.name)).toEqual(['Idle_gait']);
    store.setIsFlying(id, true);
    advance(24);
    store.setIsFlying(id, false);
    advance(14);
    expect(active().map((g) => g.name)).toEqual(['JumpFinish_gait']);
    advance(20);
    expect(active().map((g) => g.name)).toEqual(['Idle_gait']);
    // A launch uses the anticipation pose. The same airtime should land
    // differently when only the descent speed changes.
    store.setJumpRunning(id, true);
    advance(7);
    expect(active().map((g) => g.name)).toEqual(['JumpStart_gait']);
    store.setIsFlying(id, true);
    advance(16);
    store.setJumpRunning(id, false);
    store.setSpeedGravity(id, 11.5 / 60);
    advance(40);
    expect(controller.falling).toBe(1);
    store.setIsFlying(id, false);
    advance(8);
    expect(controller.rollPhase).toBe(0);
    expect(store.selfPlayer?.move.rollSpeed).toBe(0);
    advance(35);
    store.setIsFlying(id, true);
    store.setSpeedGravity(id, 17 / 60);
    advance(40);
    store.setIsFlying(id, false);
    advance(22);
    expect(controller.rollPhase).toBeGreaterThan(0.35);
    expect(store.selfPlayer?.move.rollSpeed).toBeGreaterThan(3);
    expect(animationSnapshot(scene, id)?.clip).toBe('JumpFinish');
    expect(animationCameraSnapshot(scene, id).pending).toBe(1);
    animationCameraDirector(scene, id).resolve({
      anchor: new Vector3(0, 1, 0),
      eye: new Vector3(0, 1.6, 0.26),
      yaw: 0,
    });
    expect(animationCameraSnapshot(scene, id).owner).toBe('landing-roll');
    advance(45);
    expect(controller.rollPhase).toBe(0);
    expect(store.selfPlayer?.move.rollSpeed).toBe(0);
    expect(animationCameraSnapshot(scene, id).pending).toBe(0);
    expect(active().map((g) => g.name)).toEqual(['Idle_gait']);
    const wall = MeshBuilder.CreateBox('rock', { size: 1 }, scene);
    wall.position.z = 1.4;
    wall.checkCollisions = true;
    wall.computeWorldMatrix(true);
    store.setIsFlying(id, true);
    store.setSpeedGravity(id, 17 / 60);
    advance(40);
    store.setIsFlying(id, false);
    advance(14);
    expect(controller.rollPhase).toBe(0);
    expect(active().map((g) => g.name)).toEqual(['JumpFinish_gait']);
    controller.dispose();
    expect(active()).toHaveLength(0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

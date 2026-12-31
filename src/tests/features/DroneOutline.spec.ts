import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  Color3,
  MeshBuilder,
  NullEngine,
  Scene,
  SelectionOutlineLayer,
  StandardMaterial,
} from '@babylonjs/core';
import { droneGlow } from '@/services/DroneHighlight';

let scene: Scene, engine: NullEngine;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});

it('groups the glass and its enclosed lamps without tinting any finish or selecting sibling instances', () => {
  const dome = MeshBuilder.CreateSphere('shell', {}, scene);
  const glass = new StandardMaterial('glass', scene);
  glass.alpha = 0.3;
  dome.material = glass;
  const garden = dome.createInstance('garden');
  const neighbor = dome.createInstance('neighbor');
  const lamp = MeshBuilder.CreateBox('lamp', {}, scene);
  const light = new StandardMaterial('bloom', scene);
  light.emissiveColor = new Color3(0.4, 0.3, 0.1);
  lamp.material = light;
  lamp.metadata = garden.metadata = { buildingId: 'garden' };
  neighbor.metadata = { buildingId: 'other' };
  const stop = droneGlow(scene, 'garden');
  const layer = scene.effectLayers?.[0] as SelectionOutlineLayer;
  expect(layer).toBeInstanceOf(SelectionOutlineLayer);
  expect(layer.hasMesh(garden)).toBe(true);
  expect(layer.hasMesh(lamp)).toBe(true);
  expect(layer.hasMesh(neighbor)).toBe(false);
  expect(layer.useDepthOcclusion).toBe(false);
  expect(scene.meshes.length).toBe(4);
  expect(garden.material).toBe(glass);
  expect(glass.alpha).toBe(0.3);
  expect(light.emissiveColor).toEqual(new Color3(0.4, 0.3, 0.1));
  stop?.();
  expect(scene.effectLayers).toHaveLength(0);
  expect(dome.instancedBuffers?.instanceSelectionId).toBeUndefined();
});

it('keeps selection through a model replacement and cancels pending reloads on exit', () => {
  const shell = MeshBuilder.CreateBox('phase 1', {}, scene);
  shell.metadata = { buildingId: 'site' };
  const stop = droneGlow(scene, 'site');
  shell.dispose();
  const built = MeshBuilder.CreateBox('phase 2', {}, scene);
  built.metadata = { buildingId: 'site' };
  scene.onNewMeshAddedObservable.notifyObservers(built);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(scene.effectLayers?.[0].hasMesh(built)).toBe(true);
  const add = MeshBuilder.CreateBox('extra', {}, scene);
  add.metadata = built.metadata;
  scene.onNewMeshAddedObservable.notifyObservers(add);
  stop?.();
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(scene.effectLayers).toHaveLength(0);
});

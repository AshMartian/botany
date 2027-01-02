import { afterEach, expect, it, vi } from 'vitest';
import { Mesh, NullEngine, PickingInfo, Scene, Vector3 } from '@babylonjs/core';
import { hideBrush, showAuger, showBrush } from '@/services/ToolPreview';

let engine: NullEngine;
afterEach(() => {
  engine?.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('reuses one fixed wire envelope without raycasts or geometry uploads while aiming', () => {
  engine = new NullEngine();
  const scene = new Scene(engine),
    ground = new Mesh('ground', scene);
  const hit = new PickingInfo();
  hit.pickedMesh = ground;
  hit.pickedPoint = new Vector3(2, 3, 4);
  const ray = vi.spyOn(scene, 'pickWithRay');
  showAuger(hit, 1.5, false);
  const wire = scene.getMeshByName('Auger cut envelope')!;
  const vertices = wire.getVerticesData('position');
  const indices = wire.getIndices();
  expect(indices!.length / 2).toBe(72);
  expect(wire.isPickable).toBe(false);
  expect(wire.checkCollisions).toBe(false);
  const upload = vi.spyOn(wire, 'updateVerticesData');
  for (let i = 0; i < 1000; i++) {
    hit.pickedPoint.set(i / 10, -2, 4);
    showAuger(hit, 0.75 + (i % 3) / 2, i % 2 === 0);
  }
  expect(scene.meshes).toHaveLength(2);
  expect(wire.getVerticesData('position')).toBe(vertices);
  expect(wire.getIndices()).toBe(indices);
  expect(upload).not.toHaveBeenCalled();
  expect(ray).not.toHaveBeenCalled();
  expect(wire.position.asArray()).toEqual([99.9, -2, 4]);
  hideBrush();
  expect(wire.isVisible).toBe(false);
  showAuger(hit, 1, false);
  expect(wire.isVisible).toBe(true);
});

it('samples the stationary shovel footprint once and refreshes after an actual terrain revision', () => {
  engine = new NullEngine();
  const scene = new Scene(engine),
    ground = new Mesh('ground', scene);
  ground.metadata = { terrainNormalRevision: 1 };
  const hit = new PickingInfo();
  hit.pickedMesh = ground;
  hit.pickedPoint = Vector3.Zero();
  const sample = vi.fn(() => ({ y: 0 }));
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: sample });
  vi.spyOn(performance, 'now').mockReturnValue(100);
  showBrush(hit, 'Dig', false);
  const ring = scene.getMeshByName('Shovel footprint')!;
  for (let n = 0; n < 1000; n++) showBrush(hit, 'Dig', false);
  expect(sample).toHaveBeenCalledTimes(49);
  expect(scene.meshes).toHaveLength(2);
  ground.metadata.terrainNormalRevision++;
  showBrush(hit, 'Dig', false);
  expect(sample).toHaveBeenCalledTimes(98);
  hit.pickedPoint.x = 0.03;
  showBrush(hit, 'Dig', true);
  expect(sample).toHaveBeenCalledTimes(98);
  expect(ring.position.x).toBe(0.03);
  hit.pickedPoint.x = 0.25;
  showBrush(hit, 'Dig', false);
  expect(sample).toHaveBeenCalledTimes(147);
});

it('retires its scene-owned mesh and rejects nonfinite targets', () => {
  engine = new NullEngine();
  const scene = new Scene(engine),
    ground = new Mesh('ground', scene);
  const hit = new PickingInfo();
  hit.pickedMesh = ground;
  hit.pickedPoint = new Vector3(NaN, 0, 0);
  showAuger(hit, 1, false);
  expect(scene.meshes).toHaveLength(1);
  hit.pickedPoint.set(0, 0, 0);
  showAuger(hit, 1, false);
  const old = scene.getMeshByName('Auger cut envelope')!;
  scene.dispose();
  expect(old.isDisposed()).toBe(true);
  const next = new Scene(engine),
    other = new Mesh('ground', next);
  hit.pickedMesh = other;
  showAuger(hit, 2.5, false);
  expect(next.meshes).toHaveLength(2);
  expect(next.getMeshByName('Auger cut envelope')).not.toBe(old);
});

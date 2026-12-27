import { expect, it } from 'vitest';
import {
  FreeCamera,
  Mesh,
  MirrorTexture,
  NullEngine,
  PBRMaterial,
  Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { glasshouseFloor, groundField, wetBank } from '@/models/biology/ForestFloor';
import { setSurfaceQuality } from '@/models/scene/SurfaceMaterials';

it('keeps the irrigation margins away from dry footpaths, trunks and doorways', () => {
  const field = groundField([], [{ x: -1.67, z: 0.98 }], true);
  for (let j = 0; j < 100; j++) {
    expect(wetBank(0, j * 0.1, true)).toBe(0);
    expect(wetBank(-0.73, j * 0.1, true)).toBe(0);
    expect(wetBank(0.73, j * 0.1, true)).toBe(0);
  }
  expect(field(-1.67, 0.98).wet).toBe(0);
  expect(field(1.57, 2.24).wet).toBeGreaterThan(0.9);
  expect(wetBank(-1.71, 5.67, true)).toBeGreaterThan(0.9);
  expect(wetBank(-1.71, 5.67, false)).toBe(0);
  expect(field(0.99, 3.75).shade).toBeLessThan(0.54);
});

it('schedules one shared mirror only on the nearest High floor and releases it with the last forest', () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const camera = new FreeCamera('walk', new Vector3(0, 2, 4), scene);
    const a = new TransformNode('a', scene),
      b = new TransformNode('b', scene);
    const left = glasshouseFloor(a, 'a', 0.12, []),
      right = glasshouseFloor(b, 'b', 0.12, []);
    b.position.set(18, 2, 0);
    const active = (floor: Mesh) => floor.material?.getRenderTargetTextures?.().length;
    const renders = () =>
      scene.textures.filter((t): t is MirrorTexture => t instanceof MirrorTexture);
    const update = () => {
      camera.setTarget(new Vector3(camera.position.x, 0, 0));
      scene.incrementRenderId();
      scene.onBeforeRenderObservable.notifyObservers(scene);
    };
    for (let i = 0; i < 20; i++) new Mesh('grove_' + i + '_flower_tissue', scene).parent = a;
    new Mesh('vault_glass', scene).parent = a;
    setSurfaceQuality(scene, 'balanced');
    update();
    expect(renders()).toHaveLength(0);
    setSurfaceQuality(scene, 'high');
    update();
    const mirror = renders()[0];
    expect(mirror.getSize().width).toBeLessThanOrEqual(320);
    expect(mirror.refreshRate).toBeGreaterThan(1);
    expect(mirror.mirrorPlane.d).toBeCloseTo(0.12);
    expect([active(left), active(right)]).toEqual([1, 0]);
    const reflected = mirror.getCustomRenderList?.(0, null, 0);
    expect(reflected).toHaveLength(8);
    expect(reflected).not.toContain(left);
    camera.position.set(18, 4, 4);
    update();
    expect(renders()).toEqual([mirror]);
    expect(mirror.mirrorPlane.d).toBeCloseTo(2.12);
    expect([active(left), active(right)]).toEqual([0, 1]);
    right.isVisible = false;
    update();
    expect(active(right)).toBe(0);
    right.isVisible = true;
    update();
    expect(active(right)).toBe(1);
    camera.position.y = 1;
    update();
    expect(active(right)).toBe(0);
    camera.position.y = 4;
    setSurfaceQuality(scene, 'low');
    update();
    expect(active(right)).toBe(0);
    const material = right.material as PBRMaterial;
    const tile = material.albedoTexture?.getInternalTexture();
    expect(tile).toBeTruthy();
    expect((left.material as PBRMaterial).albedoTexture?.getInternalTexture()).toBe(tile);
    a.dispose(false, true);
    expect(material.albedoTexture?.getInternalTexture()).toBe(tile);
    setSurfaceQuality(scene, 'high');
    update();
    expect(active(right)).toBe(1);
    b.dispose(false, true);
    update();
    expect(renders()).toHaveLength(0);
  } finally {
    engine.dispose();
  }
});

import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  FreeCamera,
  MeshBuilder,
  MirrorTexture,
  NullEngine,
  PBRMaterial,
  Scene,
  StandardMaterial,
  UniformBuffer,
  Vector3,
} from '@babylonjs/core';
import { addVentPool, setWaterQuality } from '@/models/terrain/SurfaceWater';

let engine: NullEngine, scene: Scene, camera: FreeCamera, ice: PBRMaterial;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  camera = new FreeCamera('test', new Vector3(0, 4, -4), scene);
  camera.setTarget(Vector3.Zero());
  ice = new PBRMaterial('ice', scene);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});

function vent(z: number) {
  const mound = MeshBuilder.CreateSphere('ice', { diameter: 2 }, scene);
  mound.position.z = z;
  mound.material = ice;
  mound.rotation.set(0.07, 1.56, -0.04);
  const pool = addVentPool(mound, 1);
  return {
    mound,
    pool,
    mirror: () => (pool.material as StandardMaterial).reflectionTexture as MirrorTexture | null,
  };
}
function update() {
  camera.getViewMatrix(true);
  camera.getProjectionMatrix(true);
  scene.onBeforeRenderObservable.notifyObservers(scene);
}

it('keeps the film horizontal through seeded tilt and origin shifts, without adding pick targets', () => {
  setWaterQuality(scene, 'balanced');
  const { mound, pool, mirror } = vent(0);
  expect(addVentPool(mound, 1)).toBe(pool);
  expect(pool.isPickable).toBe(false);
  const normal = Vector3.TransformNormal(new Vector3(0, 0, -1), pool.computeWorldMatrix(true));
  expect(normal.y).toBeCloseTo(1, 6);
  expect(pool.position.y).toBeCloseTo(0.345, 6);
  const position = pool.getAbsolutePosition().clone();
  mound.position.addInPlace(new Vector3(15, 3, 2));
  pool.computeWorldMatrix(true);
  expect(
    pool
      .getAbsolutePosition()
      .subtract(position)
      .equalsWithEpsilon(new Vector3(15, 3, 2), 1e-5)
  ).toBe(true);
  expect(mirror()).toBeFalsy();
  expect(ice.forceDepthWrite).toBe(true);
  expect(ice.needDepthPrePass).toBe(false);
  expect(mound.alphaIndex).toBeLessThan(pool.alphaIndex);
  setWaterQuality(scene, 'low');
  expect(pool.isEnabled()).toBe(false);
});

it('uses one throttled mirror for the nearest visible High pool and filters its draw list', () => {
  const a = vent(0),
    b = vent(1);
  setWaterQuality(scene, 'high');
  update();
  const mirror = a.mirror();
  if (!mirror) throw Error('Missing planar reflection');
  expect(mirror).toBeInstanceOf(MirrorTexture);
  expect(mirror.refreshRate).toBe(3);
  expect(mirror.renderParticles).toBe(false);
  expect(mirror.mirrorPlane.d).toBeCloseTo(a.pool.getAbsolutePosition().y, 6);
  expect(b.mirror()).toBeFalsy();
  const terrain = MeshBuilder.CreateBox('terrain_chunk_0', { size: 10 }, scene);
  const target = MeshBuilder.CreateBox('tower', { size: 4 }, scene);
  const far = MeshBuilder.CreateBox('far', { size: 4 }, scene);
  far.position.z = 123;
  far.computeWorldMatrix(true);
  const list = mirror.getCustomRenderList?.(0, [], 0);
  if (!list) throw Error('Missing reflection draw list');
  expect(list.includes(target)).toBe(true);
  expect([terrain, far, a.mound, a.pool, b.pool].some((m) => list.includes(m))).toBe(false);
  a.mound.dispose();
  update();
  expect(b.mirror()).toBe(mirror);
  expect(scene.textures.filter((t) => t instanceof MirrorTexture)).toHaveLength(1);
  camera.position.z = -30;
  camera.setTarget(Vector3.Zero());
  update();
  expect(b.mirror()).toBeFalsy();
  camera.position.z = -4;
  camera.setTarget(Vector3.Zero());
  update();
  expect(b.mirror()).toBe(mirror);
  setWaterQuality(scene, 'balanced');
  expect(b.mirror()).toBeFalsy();
});

it('strengthens grazing reflections, respects camera masks and prioritizes nearby surfaces', () => {
  const { pool, mirror } = vent(0);
  setWaterQuality(scene, 'high');
  update();
  const target = mirror();
  const mat = pool.material as StandardMaterial;
  const tint = mat.emissiveFresnelParameters;
  const reflect = mat.reflectionFresnelParameters;
  if (!target?.getCustomRenderList || !tint || !reflect) throw Error('Expected reflective film');
  expect(mat.emissiveColor.b).toBeGreaterThan(0);
  expect(tint.leftColor.b).toBeGreaterThan(tint.rightColor.b);
  expect(reflect.leftColor.b).toBeGreaterThan(reflect.rightColor.b);
  expect(pool.receiveShadows).toBe(true);
  for (let i = 0; i < 36; i++) {
    const prop = MeshBuilder.CreateBox('prop', {}, scene);
    prop.position.z = 9;
    prop.computeWorldMatrix(true);
  }
  const tower = MeshBuilder.CreateBox('tower', { height: 33 }, scene);
  tower.position.set(2, 16.5, 0);
  tower.computeWorldMatrix(true);
  const masked = MeshBuilder.CreateBox('hidden', {}, scene);
  masked.layerMask = 0;
  const list = target.getCustomRenderList(0, [], 0);
  expect(list?.length).toBe(32);
  expect(list?.includes(tower)).toBe(true);
  expect(list?.includes(masked)).toBe(false);
  pool.layerMask = 2;
  camera.layerMask = 1;
  update();
  expect(mirror()).toBeFalsy();
});

it('binds the caustic plane separately per ice mound and suppresses it past the water LOD', () => {
  const a = vent(0),
    b = vent(2);
  b.mound.position.y = 2;
  // Resolve the moved parent once, as active-mesh evaluation does before material binding.
  b.pool.computeWorldMatrix(true);
  setWaterQuality(scene, 'balanced');
  update();
  const caustics = ice.pluginManager?.getPlugin('VentCaustics');
  if (!caustics) throw Error('Missing caustics');
  const planes: number[] = [];
  const ubo = {
    updateFloat2: (_name: string, _time: number, height: number) => planes.push(height),
  } as unknown as UniformBuffer;
  const draw = (m: typeof a) =>
    caustics.hardBindForSubMesh(ubo, scene, engine, m.mound.subMeshes[0]);
  draw(a);
  draw(b);
  expect(planes[0]).toBeCloseTo(a.pool.getAbsolutePosition().y);
  expect(planes[1]).toBeCloseTo(b.pool.getAbsolutePosition().y);
  expect(planes[1] - planes[0]).toBeCloseTo(2);
  camera.position.z = -37;
  update();
  draw(a);
  expect(planes[2]).toBeLessThan(-10000);
  setWaterQuality(scene, 'low');
  draw(a);
  expect(planes).toHaveLength(3);
});

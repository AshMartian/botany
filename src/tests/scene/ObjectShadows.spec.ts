import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { reactive } from 'vue';
import {
  Color3,
  Color4,
  DirectionalLight,
  FreeCamera,
  ImageProcessingConfiguration,
  Matrix,
  MeshBuilder,
  NullEngine,
  PBRMaterial,
  Scene,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import Environment from '@/models/scene/Environment';
import BuildingSpawnService from '@/services/BuildingSpawnService';
import WorldDropService from '@/services/WorldDropService';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePerformanceStore } from '@/stores/performanceStore';
import { bindQuality } from '@/models/performance/ApplyQuality';
import { IronSpawner } from '@/models/terrain/spawners/IronSpawner';
import { WaterSpawner } from '@/models/terrain/spawners/WaterSpawner';

let engine: NullEngine;
let scene: Scene;
let environment: Environment;

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  engine = new NullEngine();
  scene = new Scene(engine);
  globalThis.scene = scene;
  environment = new Environment();
  environment.setupLightAndShadow();
});

afterEach(() => {
  scene.dispose();
  engine.dispose();
  globalThis.environment = undefined;
  localStorage.clear();
});

it('placed and restored building geometry casts shadows and unregisters when despawned', async () => {
  const store = useBuildingStore();
  const site = {
    id: 'shadow-tank',
    blueprintId: 'water_tank_01',
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'shadow-audit',
  };
  store.placedBuildings.push(site);
  // Saved structures and newly placed ones both use the same production spawn path.
  // Game is held by a Vue component, so placed buildings receive a reactive scene.
  await BuildingSpawnService.spawnPlacedBuildings(reactive(scene) as Scene, store);
  const geometry = scene.meshes.filter(
    (mesh) => mesh.metadata?.buildingId === site.id && mesh.getTotalVertices() > 0
  );
  expect(geometry.length).toBeGreaterThan(0);
  const casters = environment.shadowGenerator?.getShadowMap()?.renderList;
  if (!casters) throw Error('Expected registered shadow casters');
  expect(geometry.every((mesh) => casters.includes(mesh))).toBe(true);
  expect(geometry.every((mesh) => mesh.receiveShadows)).toBe(true);
  BuildingSpawnService.despawnSingleBuilding(scene, site.id);
  expect(casters.some((mesh) => geometry.includes(mesh))).toBe(false);
});

it('resources and excavation piles created on Low regain their shadows on Balanced', async () => {
  const quality = usePerformanceStore();
  quality.setMode('low');
  bindQuality(scene, true);
  const node = {
    nodeId: 'iron_0_0_0',
    type: 'iron',
    quantity: 100,
    x: 1,
    y: 1,
    z: 0,
    mined: false,
    loose: false,
  };
  const iron = await new IronSpawner(scene).spawn(node, Vector3.Zero());
  const water = await new WaterSpawner(scene).spawn(
    { ...node, nodeId: 'water_0_0_0', type: 'water' },
    new Vector3(3, 0, 0)
  );
  const pile = WorldDropService.spawnRegolithDrop(scene, Vector3.Zero(), 5, 0);
  expect(iron).not.toBeNull();
  expect(water).not.toBeNull();
  expect(pile).not.toBeNull();
  if (!iron || !water || !pile) throw Error('Missing resource geometry');
  const objects = [iron, water, pile];
  const casters = environment.shadowGenerator?.getShadowMap()?.renderList;
  if (!casters) throw Error('Expected registered shadow casters');
  expect(scene.shadowsEnabled).toBe(false);
  quality.setMode('balanced');
  expect(scene.shadowsEnabled).toBe(true);
  expect(objects.every((mesh) => casters.includes(mesh))).toBe(true);
  for (const mesh of objects) mesh.dispose();
  expect(objects.some((mesh) => casters.includes(mesh))).toBe(false);
});

it('keeps the terrain beyond a caster inside the sun depth range so shadows are not cut short', () => {
  const light = environment.shadowGenerator?.getLight();
  if (!(light instanceof DirectionalLight)) throw Error('Missing sun');
  light.position.set(10, 320, 10);
  const object = MeshBuilder.CreateBox('caster', { width: 2, height: 3, depth: 2 }, scene);
  object.position.set(0, 301.5, 0);
  object.computeWorldMatrix(true);
  const view = Matrix.LookAtLH(light.position, light.position.add(light.direction), Vector3.Up());
  light.setShadowProjectionMatrix(Matrix.Identity(), view, [object]);
  // Follow the sun ray through the upper corner to its ground intersection.
  const corner = new Vector3(-1, 303, -1);
  const receiver = corner.add(light.direction.scale(-3 / light.direction.y));
  const receiverDepth = Vector3.TransformCoordinates(receiver, view).z;
  expect(receiverDepth).toBeGreaterThan(light.shadowMinZ);
  expect(receiverDepth).toBeLessThan(light.shadowMaxZ);
});

it('projects a tower roof, a lower roof and the terrain onto one sun ray at a parented camera', () => {
  const camera = new FreeCamera('view', new Vector3(0, 2, 0), scene);
  const rig = new TransformNode('rig', scene);
  rig.position.set(155, 300, -175);
  camera.parent = rig;
  const generator = environment.shadowGenerator;
  const map = generator?.getShadowMap();
  if (!generator || !map?.getCustomRenderList) throw Error('Expected directional shadows');
  const tower = MeshBuilder.CreateBox('tower roof', { width: 6, depth: 6, height: 0.2 }, scene);
  tower.position.copyFrom(rig.position).addInPlace(new Vector3(12, 18, 12));
  tower.computeWorldMatrix(true);
  generator.addShadowCaster(tower, false);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  const list = map.renderList ?? [];
  expect(map.getCustomRenderList(0, list, list.length)).toContain(tower);
  const transform = generator.getTransformMatrix();
  const roof = Vector3.TransformCoordinates(tower.position, transform);
  let depth = roof.z;
  expect(Math.abs(roof.x)).toBeLessThan(1);
  expect(Math.abs(roof.y)).toBeLessThan(1);
  expect(depth).toBeGreaterThan(-1);
  const ray = (generator.getLight() as DirectionalLight).direction;
  for (const drop of [12, 18]) {
    const point = tower.position.add(ray.scale(-drop / ray.y));
    const receiver = Vector3.TransformCoordinates(point, transform);
    expect(receiver.x).toBeCloseTo(roof.x, 4);
    expect(receiver.y).toBeCloseTo(roof.y, 4);
    expect(receiver.z).toBeGreaterThan(depth);
    expect(receiver.z).toBeLessThan(1);
    depth = receiver.z;
  }
  camera.position.x += 0.0001;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  scene.incrementRenderId();
  const moved = Vector3.TransformCoordinates(tower.position, generator.getTransformMatrix());
  expect(moved.x).toBeCloseTo(roof.x, 5);
  expect(moved.y).toBeCloseTo(roof.y, 5);
});

it('uses effective emissive strength for bloom and keeps foreground depth occluders and ACES', () => {
  const camera = new FreeCamera('view', Vector3.Zero(), scene);
  camera.getViewMatrix(true);
  environment.setupGlow();
  environment.setupFog();
  const quality = usePerformanceStore();
  quality.setMode('high');
  bindQuality(scene, true);
  const glow = scene.getGlowLayerByName('glow');
  if (!glow?.mainTexture.getCustomRenderList || !glow.customEmissiveColorSelector)
    throw Error('Expected glow mask');
  const wall = MeshBuilder.CreateBox('wall', {}, scene);
  const lamp = MeshBuilder.CreateBox('lamp', {}, scene);
  const far = MeshBuilder.CreateBox('terrain_chunk_far', {}, scene);
  const pbr = new PBRMaterial('status LED', scene);
  lamp.material = pbr;
  wall.position.z = 3;
  lamp.position.z = 6;
  far.position.z = 123;
  const list = [lamp, wall, far];
  for (const mesh of list) mesh.computeWorldMatrix(true);
  const mask = () => glow.mainTexture.getCustomRenderList?.(0, list, list.length);
  pbr.emissiveColor = Color3.White();
  pbr.emissiveIntensity = 0;
  expect(mask()?.length).toBe(0);
  pbr.emissiveColor = new Color3(0.05, 0.1, 0.04);
  pbr.emissiveIntensity = 4;
  expect(mask()?.map((m) => m.name)).toEqual(['lamp', 'wall']);
  const signal = new Color4();
  glow.customEmissiveColorSelector(lamp, lamp.subMeshes[0], pbr, signal);
  expect(signal.g).toBeCloseTo(0.4);
  glow.addExcludedMesh(lamp);
  expect(mask()?.length).toBe(0);
  glow.removeExcludedMesh(lamp);
  const sign = new StandardMaterial('textured sign', scene);
  lamp.material = sign;
  sign.emissiveTexture = new Texture(null, scene);
  sign.emissiveTexture.level = 0.65;
  glow.customEmissiveColorSelector(lamp, lamp.subMeshes[0], sign, signal);
  expect(signal.r).toBeCloseTo(0.65);
  for (const q of ['low', 'balanced', 'high'] as const) {
    quality.setMode(q);
    expect(glow.isEnabled).toBe(q === 'high');
    expect(scene.shadowsEnabled).toBe(q !== 'low');
    expect(scene.imageProcessingConfiguration.toneMappingEnabled).toBe(true);
    expect(scene.imageProcessingConfiguration.toneMappingType).toBe(
      ImageProcessingConfiguration.TONEMAPPING_ACES
    );
    expect(scene.imageProcessingConfiguration.applyByPostProcess).toBe(false);
  }
});

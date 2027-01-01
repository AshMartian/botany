// Declared synthetic visual fixture. Not a live colony, progression or timing claim.
import {
  ArcRotateCamera,
  Color3,
  Color4,
  DirectionalLight,
  Engine,
  HemisphericLight,
  MeshBuilder,
  PBRMaterial,
  Plane,
  Scene,
  Vector3,
} from '@babylonjs/core';
import { createPinia, setActivePinia } from 'pinia';
import { createProceduralBuilding } from '../../src/models/building/ProceduralBuildingBuilder';
import { BuildRegistry } from '../../src/models/building/BuildRegistry';
import { placedStructure } from '../../src/services/IndustrialInstances';
import { solarAnimator } from '../../src/services/SolarAnimation';
setActivePinia(createPinia());
const canvas = document.querySelector('canvas')!;
const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true });
const scene = new Scene(engine);
scene.clearColor = new Color4(0.14, 0.19, 0.23, 1);
const camera = new ArcRotateCamera('view', -1.05, 1.05, 7, new Vector3(0, 1.5, 0), scene);
camera.attachControl(canvas, true);
const sun = new DirectionalLight('sun', new Vector3(-0.6, -0.8, 0.3), scene);
sun.intensity = 2.2;
sun.diffuse = new Color3(1, 0.85, 0.7);
const fill = new HemisphericLight('sky', Vector3.Up(), scene);
fill.intensity = 0.65;
const ground = MeshBuilder.CreateGround('ground', { width: 60, height: 60 }, scene);
const soil = new PBRMaterial('soil', scene);
soil.albedoColor = Color3.FromHexString('#a26f50');
soil.roughness = 1;
ground.material = soil;
const root = createProceduralBuilding('solar_array', 'probe', scene);
const animator = solarAnimator();
let clock = 0;
const day = { east: 0.6, north: 0, up: 0.8, dust: 0, localHour: 10, secondsToSunset: 480 };
function pose(weather = day, enabled = true, seconds = 0) {
  for (let f = 0; f < Math.max(1, Math.ceil(seconds * 60)); f++) {
    clock += seconds ? 1 / 60 : 0;
    animator.update(
      root,
      { x: 1000, z: 1000 },
      'raster',
      {
        ...weather,
        secondsToSunset: weather.secondsToSunset - f / 60,
        localHour: weather.localHour + f / 3600,
      },
      enabled,
      clock,
      1 / 60
    );
  }
  (engine as any)._drawCalls.fetchNewFrame();
  scene.render();
  const head = scene.getTransformNodeByName('probe_solar_head')!;
  return {
    metadata: head.metadata,
    normal: Vector3.TransformNormal(Vector3.Up(), head.getWorldMatrix()).normalize().asArray(),
    wipers: ['inner', 'outer'].map((part) => {
      const node = scene.getTransformNodeByName('probe_solar_' + part + '_wiper_0')!;
      return { part, local: node.position.asArray(), world: node.getAbsolutePosition().asArray() };
    }),
    meshes: root.getChildMeshes().length,
    vertices: root.getChildMeshes().reduce((s, m) => s + m.getTotalVertices(), 0),
    uniqueGeometries: new Set(
      root.getChildMeshes().map((m: any) => m.geometry ?? m.sourceMesh?.geometry)
    ).size,
    drawCalls: (engine as any)._drawCalls.current,
  };
}
(window as any).solarLab = {
  pose,
  day,
  scene,
  camera,
  root,
  clock: () => clock,
  cutaway(enabled: boolean) {
    scene.clipPlane = enabled ? new Plane(1, 0, 0, 0) : undefined;
  },
  async many(count = 25) {
    root.setEnabled(false);
    const flowers = [];
    for (let i = 0; i < count; i++) {
      const placed = await placedStructure(
        BuildRegistry.getById('solar_array_01')!,
        'placed_perf_' + i,
        scene
      );
      placed.position.set(((i % 5) - 2) * 4, 0, (Math.floor(i / 5) - 2) * 4);
      animator.update(placed, { x: 1000, z: 1000 }, 'raster', day, true, clock, 0.016);
      flowers.push(placed);
    }
    camera.target.y = 1.5;
    camera.radius = 30;
    camera.beta = 0.65;
    await scene.whenReadyAsync();
    scene.render();
    const frames = [];
    for (let i = 0; i < 30; i++) {
      (engine as any)._drawCalls.fetchNewFrame();
      const start = performance.now();
      scene.render();
      frames.push(performance.now() - start);
    }
    frames.sort((a, b) => a - b);
    return {
      arrays: count,
      drawCalls: (engine as any)._drawCalls.current,
      medianCpuRenderMs: frames[15],
      sourceGeometries: new Set(
        flowers.flatMap((f) =>
          f.getChildMeshes().map((m: any) => m.geometry ?? m.sourceMesh?.geometry)
        )
      ).size,
      scope:
        'Synthetic isolated render on shared desktop host; not physical-device FPS or colony simulation benchmark',
    };
  },
};
pose();
engine.runRenderLoop(() => scene.render());
window.addEventListener('resize', () => engine.resize());

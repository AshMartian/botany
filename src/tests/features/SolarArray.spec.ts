import { signalMount } from '@/services/SignalMount';
import { afterEach, expect, it } from 'vitest';
import { InstancedMesh, Mesh, NullEngine, Quaternion, Scene, Vector3 } from '@babylonjs/core';
import { createPinia, setActivePinia } from 'pinia';
import { solarOperation } from '@/models/machines/SolarArray';
import { sampleMars, SOL_SECONDS } from '@/models/MarsClimate';
import { PLANET_HEIGHT, PLANET_WIDTH } from '@/models/terrain/PlanetTopology';
import { createProceduralBuilding } from '@/models/building/ProceduralBuildingBuilder';
import { solarAnimator, solarVisualStatus } from '@/services/SolarAnimation';
import { placedStructure } from '@/services/IndustrialInstances';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { localSun } from '@/models/scene/SunShadows';

const day = { east: 0.6, north: 0, up: 0.8, dust: 0, localHour: 10, secondsToSunset: 480 };
const point = { x: PLANET_WIDTH / 4, z: PLANET_HEIGHT / 2 };
let engine: NullEngine, scene: Scene;
afterEach(() => {
  scene?.dispose();
  engine?.dispose();
});
function setup() {
  setActivePinia(createPinia());
  engine = new NullEngine();
  scene = new Scene(engine);
}

it('preserves clear-day rating, shelters continuously in storms and never generates at night or when parked', () => {
  expect(solarOperation(day).powerFactor).toBe(0.8);
  expect(solarOperation({ ...day, up: 1 }).powerFactor).toBe(1);
  expect(solarOperation({ ...day, dust: 0.75 })).toMatchObject({
    opening: 0,
    powerFactor: 0,
    label: 'Storm shelter',
  });
  expect(solarOperation({ ...day, up: -0.1 })).toMatchObject({
    opening: 0,
    powerFactor: 0,
    label: 'Night · sheltered',
  });
  expect(solarOperation(day, false)).toMatchObject({ opening: 0, powerFactor: 0, label: 'Parked' });
  let previous = 1;
  for (let dust = 0.55; dust <= 0.8; dust += 0.001) {
    const n = solarOperation({ ...day, dust });
    expect(n.opening).toBeLessThanOrEqual(previous);
    previous = n.opening;
    expect(n.powerFactor).toBeGreaterThanOrEqual(0);
  }
});
it('runs bounded night cleaning after closure and handles polar day/night without infinite phases', () => {
  expect(solarOperation({ ...day, up: -0.01, dust: 0.9, secondsToSunset: 1430 }).label).toBe(
    'Night · cleaning'
  );
  expect(solarOperation({ ...day, up: -0.01, secondsToSunset: 1430 })).toMatchObject({
    cleaning: true,
    powerFactor: 0,
  });
  expect(solarOperation({ ...day, up: -0.01, secondsToSunset: 1400 }).cleaning).toBe(false);
  for (const z of [0, PLANET_HEIGHT])
    for (const t of [167, 502]) {
      const r = sampleMars({ x: 0, z }, t * SOL_SECONDS, 0);
      const op = solarOperation(r);
      expect(Number.isFinite(op.cleanPhase)).toBe(true);
      if (!r.daylight) expect(op.powerFactor).toBe(0);
    }
  expect(
    solarOperation({ ...day, up: -1, secondsToSunset: Infinity, localHour: 18.2 }).cleaning
  ).toBe(true);
});
it('aligns independently rotated, instanced arrays with the same real sun and survives disposal', async () => {
  setup();
  const blueprint = BuildRegistry.getById('solar_array_01')!;
  const a = await placedStructure(blueprint, 'placed_a', scene),
    b = await placedStructure(blueprint, 'placed_b', scene);
  b.position.x = 8;
  b.rotationQuaternion = Quaternion.RotationYawPitchRoll(1.3, 0, 0);
  const animator = solarAnimator();
  for (const root of [a, b]) animator.update(root, point, 'raster', day, true, 0, 0.016);
  for (const root of [a, b]) {
    const head = root.getChildTransformNodes(false).find((n) => n.name.endsWith('_solar_head'))!;
    const normal = Vector3.TransformNormal(Vector3.Up(), head.computeWorldMatrix(true)).normalize();
    expect(Vector3.Distance(normal, new Vector3(0.6, 0.8, 0))).toBeLessThan(1e-6);
  }
  expect(a.getChildMeshes().some((m) => m.getClassName() === 'InstancedMesh')).toBe(true);
  const geometries = new Set(
    a
      .getChildMeshes()
      .map((m) => (m instanceof InstancedMesh ? m.sourceMesh.geometry : (m as Mesh).geometry))
  );
  expect(geometries.size).toBeLessThanOrEqual(16);
  expect(a.getChildMeshes().filter((m) => m instanceof InstancedMesh).length).toBeGreaterThan(45);
  a.dispose();
  animator.update(b, point, 'raster', day, true, 1, 0.1);
  animator.dispose();
});
it('stows within swept bounds, limits motion, freezes after consuming elapsed simulation time and reconstructs on reload', () => {
  setup();
  const root = createProceduralBuilding('solar_array', 'placed_test', scene);
  const blade = root.getChildMeshes().find((m) => m.name.endsWith('_petal_inner_0'))!;
  expect(blade.getVerticesData('normal')![1]).toBeCloseTo(1);
  expect(blade.material!.backFaceCulling).toBe(true);
  const animator = solarAnimator();
  const head = scene.getTransformNodeByName('placed_test_solar_head')!;
  animator.update(root, point, 'raster', day, true, 0, 0.016);
  const storm = { ...day, dust: 1 };
  animator.update(root, point, 'raster', storm, true, 1, 0.1);
  expect(head.metadata.solarOpening).toBeCloseTo(0.98);
  for (let tick = 1; tick <= 12; tick++)
    for (let f = 0; f < 10; f++) {
      animator.update(root, point, 'raster', storm, true, tick, 0.1);
      for (const mesh of root.getChildMeshes()) {
        mesh.computeWorldMatrix(true);
        const box = mesh.getBoundingInfo();
        expect(box.boundingBox.minimumWorld.y, mesh.name).toBeGreaterThanOrEqual(-0.001);
        expect(box.boundingBox.maximumWorld.y).toBeLessThan(3.5);
        expect(
          Math.max(
            Math.abs(box.boundingBox.minimumWorld.x),
            Math.abs(box.boundingBox.maximumWorld.x),
            Math.abs(box.boundingBox.minimumWorld.z),
            Math.abs(box.boundingBox.maximumWorld.z)
          )
        ).toBeLessThan(1.8);
      }
    }
  expect(head.metadata.solarOpening).toBe(0);
  expect(signalMount(root, 'solar_array_01')?.seat.asArray()).toEqual([0.43, 0.155, 0]);
  const q = head.rotationQuaternion!.clone();
  for (let f = 0; f < 100; f++) animator.update(root, point, 'raster', storm, true, 12, 0.1);
  expect(head.rotationQuaternion!.equalsWithEpsilon(q)).toBe(true);
  const restored = solarAnimator();
  restored.update(root, point, 'raster', storm, true, 12, 0.016);
  expect(head.metadata.solarOpening).toBe(0);
});
it('tracks the correct true-north basis on both polar charts', () => {
  setup();
  const root = createProceduralBuilding('solar_array', 'placed_cap', scene);
  const anim = solarAnimator();
  for (const chart of ['north', 'south'] as const) {
    const pos = { x: PLANET_WIDTH * 0.3, z: chart === 'north' ? 2 : PLANET_HEIGHT - 2 };
    const expected = localSun(day, pos, chart, Vector3.Zero()).normalize();
    anim.dispose();
    anim.update(root, pos, chart, day, true, 2, 0.016);
    const head = scene.getTransformNodeByName('placed_cap_solar_head')!;
    const normal = Vector3.TransformNormal(Vector3.Up(), head.computeWorldMatrix(true)).normalize();
    expect(Vector3.Distance(normal, expected)).toBeLessThan(1e-6);
  }
});

it('reports transitions, supports its cap and wipes both faces before reconstructing a safe reload pose', () => {
  setup();
  const root = createProceduralBuilding('solar_array', 'placed_phases', scene),
    animator = solarAnimator();
  const head = scene.getTransformNodeByName('placed_phases_solar_head')!;
  animator.update(root, point, 'raster', day, true, 0, 0.1);
  const night = { ...day, up: -0.1, secondsToSunset: 1420 };
  for (let tick = 1; tick <= 3; tick++)
    for (let f = 0; f < 10; f++) animator.update(root, point, 'raster', night, true, tick, 0.1);
  expect(solarVisualStatus('phases')).toMatch(/^Closing/);
  const spindle = scene.getTransformNodeByName('placed_phases_solar_spindle')!,
    cap = scene.getTransformNodeByName('placed_phases_solar_cap')!;
  expect(spindle.scaling.y).toBeGreaterThan(cap.position.y);
  const restored = solarAnimator();
  restored.update(root, point, 'raster', night, true, 3, 0.1);
  expect(head.metadata.solarOpening).toBe(0); // Safe endpoint reconstruction, not persisted sub-frame motion.
  let innerMin = Infinity,
    innerMax = 0,
    outerMin = Infinity,
    outerMax = 0;
  for (let seconds = 8; seconds < 32; seconds += 0.2) {
    const weather = { ...night, secondsToSunset: 1440 - seconds };
    restored.update(root, point, 'raster', weather, true, seconds, 0.1);
    const inner = scene.getTransformNodeByName('placed_phases_solar_inner_wiper_0')!,
      outer = scene.getTransformNodeByName('placed_phases_solar_outer_wiper_0')!;
    innerMin = Math.min(innerMin, inner.position.z);
    innerMax = Math.max(innerMax, inner.position.z);
    outerMin = Math.min(outerMin, outer.position.z);
    outerMax = Math.max(outerMax, outer.position.z);
    expect(inner.position.y - 0.014 - 0.028).toBeCloseTo(0.003);
    expect(outer.position.y - 0.014 - 0.028).toBeCloseTo(0.003);
  }
  expect(innerMax - innerMin).toBeGreaterThan(0.6);
  expect(outerMax - outerMin).toBeGreaterThan(0.52);
  root.dispose();
  expect(solarVisualStatus('phases')).toBeUndefined();
});

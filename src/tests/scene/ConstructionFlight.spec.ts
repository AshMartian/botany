import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FreeCamera, NullEngine, Scene, Vector3, type Ray } from '@babylonjs/core';
import { ConstructionView, ORBIT_RADIANS_PER_PIXEL } from '@/services/ConstructionView';

let scene: Scene, pilot: FreeCamera, view: ConstructionView;
const home = { x: 0, y: 0, z: 0 };
function known<T>(value: T | undefined | null) {
  if (value == null) throw new Error('Missing camera or projected point');
  return value;
}
const eye = () => known(scene.activeCamera);
const step = (count = 1) => {
  for (let i = 0; i < count; i++) scene.onBeforeRenderObservable.notifyObservers(scene);
};

beforeEach(() => {
  const engine = new NullEngine({
    renderWidth: innerWidth,
    renderHeight: innerHeight,
    textureSize: 256,
    deterministicLockstep: false,
    lockstepMaxSteps: 4,
  });
  vi.spyOn(engine, 'getDeltaTime').mockReturnValue(20);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('terrainManager', {
    sampleHeightAtEngine: () => ({ y: 0 }),
    raycastTerrainFast: (ray: Ray) => {
      const t = -ray.origin.y / ray.direction.y;
      if (t > 0) return { point: ray.origin.add(ray.direction.scale(t)) };
    },
  });
  scene = new Scene(engine);
  pilot = new FreeCamera('player', new Vector3(0, 2, 4), scene);
  pilot.rotation.set(0.25, Math.PI - 0.01, 0);
  pilot.minZ = 0.02;
  scene.activeCamera = pilot;
  view = new ConstructionView(scene, home);
  view.setViewport(0.7);
});
afterEach(() => {
  const engine = scene.getEngine();
  scene.dispose();
  engine.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('lifts from the shoulder, animates the reserved viewport and keeps picks aligned every frame', () => {
  const end = eye().position.clone();
  const refresh = vi.fn();
  view.flyIn(refresh);
  expect(view.flying).toBe(true);
  expect(eye().viewport.width).toBe(1);
  expect(eye().position.equalsWithEpsilon(pilot.position, 0.00001)).toBe(true);
  expect(
    eye().getForwardRay().direction.equalsWithEpsilon(pilot.getForwardRay().direction, 0.00001)
  ).toBe(true);
  for (let i = 0; i < 28; i++) {
    const previous = view.height;
    step();
    expect(view.height).toBeGreaterThan(previous);
    expect(eye().viewport.width).toBe(1);
    if (i === 13) expect(view.viewportWidth / innerWidth).toBeCloseTo(0.85);
    const pixel = known(view.screenPoint(home));
    const picked = known(view.surface(pixel.x, pixel.y));
    expect(picked.x).toBeCloseTo(0, 2);
    expect(picked.z).toBeCloseTo(0, 2);
  }
  step();
  expect(view.flying).toBe(false);
  expect(eye().position.equalsWithEpsilon(end, 0.00001)).toBe(true);
  expect(eye().viewport.width).toBe(1);
  expect(view.viewportWidth / innerWidth).toBeCloseTo(0.7);
  expect(refresh).toHaveBeenCalled();
  const restoreMap = vi.fn();
  view.dispose(true, restoreMap);
  pilot.position.z = 8;
  pilot.rotation.y = -Math.PI + 0.02;
  step(20);
  expect(restoreMap).not.toHaveBeenCalled();
  expect(eye().viewport.width).toBe(1);
  expect(eye().position.z).toBeCloseTo(8, 0);
  expect(eye().getForwardRay().direction.z).toBeLessThan(-0.9);
  step(2);
  expect(restoreMap).toHaveBeenCalledTimes(1);
  expect(eye()).toBe(pilot);
  expect(scene.cameras).toHaveLength(1);
  expect(pilot.viewport.width).toBe(1);
  expect(pilot.minZ).toBe(0.02);
});

it('draws behind the inspector after lens rebuilds while clipping the interactive labels', () => {
  eye().getProjectionMatrix(true);
  const x = innerWidth * 0.89;
  const y = innerHeight * 0.5;
  const behind = known(view.surface(x, y));
  expect(known(view.screenPoint(behind)).x).toBeCloseTo(x, 1);
  expect(view.project(behind)).toBeUndefined();
  const center = known(view.screenPoint(home, 1));
  expect(center.x).toBeCloseTo(view.viewportWidth / 2, 2);
  view.setViewport(1);
  expect(known(view.screenPoint(home, 1)).x).toBeCloseTo(innerWidth / 2, 2);
  expect(eye().viewport.width).toBe(1);
});

it('reverses a partial launch and reopens mid-descent without a jump or stale camera owner', () => {
  view.flyIn(vi.fn());
  step(12);
  const high = view.height;
  const restoreMap = vi.fn();
  view.dispose(true, restoreMap);
  expect(view.height).toBeCloseTo(high, 5);
  step(4);
  expect(view.height).toBeLessThan(high);
  const descending = eye().position.clone();
  view = new ConstructionView(scene, home);
  view.flyIn(vi.fn());
  expect(eye().position.equalsWithEpsilon(descending, 0.00001)).toBe(true);
  step(2);
  view.pan(30, -10);
  expect(view.flying).toBe(false);
  const target = eye().position.clone();
  step(45);
  expect(eye().position.equals(target)).toBe(true);
  expect(restoreMap).not.toHaveBeenCalled();
  expect(scene.cameras).toHaveLength(2);
  view.dispose(true);
  const other = new FreeCamera('another-mode', Vector3.Zero(), scene);
  scene.activeCamera = other;
  step();
  expect(eye()).toBe(other);
  expect(scene.cameras).toHaveLength(2);
});

it('honors reduced motion for both directions', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  view.flyIn(vi.fn());
  expect(view.flying).toBe(false);
  expect(eye().viewport.width).toBe(1);
  expect(view.viewportWidth / innerWidth).toBeCloseTo(0.7);
  const restoreMap = vi.fn();
  view.dispose(true, restoreMap);
  expect(restoreMap).toHaveBeenCalledTimes(1);
  expect(eye()).toBe(pilot);
});

it('retargets takeoff smoothly and keeps the same turn if the pilot looks back during descent', () => {
  view.flyIn(vi.fn());
  step(8);
  const position = eye().position.clone();
  view.frameRoads();
  expect(eye().position.equalsWithEpsilon(position, 0.00001)).toBe(true);
  step(22);
  expect(view.flying).toBe(false);
  view.orbit(Math.PI / ORBIT_RADIANS_PER_PIXEL, 0);
  pilot.rotation.y -= 0.02;
  view.dispose(true);
  step(10);
  const before = eye().getForwardRay().direction;
  pilot.rotation.y += 0.04;
  step();
  expect(Vector3.Dot(before, eye().getForwardRay().direction)).toBeGreaterThan(0.94);
  step(11);
  expect(eye()).toBe(pilot);
});

it('keeps the camera above the uphill side of the orbit and still aims at its target', () => {
  vi.stubGlobal('terrainManager', {
    sampleHeightAtEngine: (_x: number, z: number) => ({ y: z * 0.75 }),
  });
  view.orbit(0, -200);
  const { position } = eye();
  expect(position.y).toBeGreaterThan(position.z * 0.75);
  const focus = known(view.screenPoint(home, 1));
  expect(focus.x).toBeCloseTo(view.viewportWidth / 2, 1);
  expect(focus.y).toBeCloseTo(innerHeight / 2, 1);
});

it('drags a ground anchor and retains it under wheel zoom and touch rotation', () => {
  const x = view.viewportWidth * 0.7,
    y = innerHeight * 0.52;
  const ground = known(view.surface(x, y));
  const follows = (u: number, v: number) => {
    const p = known(view.screenPoint(ground));
    expect(p.x).toBeCloseTo(u, 1);
    expect(p.y).toBeCloseTo(v, 1);
  };
  view.zoom(0.56, x, y);
  follows(x, y);
  view.orbit(1.2 / ORBIT_RADIANS_PER_PIXEL, -29, x, y);
  follows(x, y);
  view.pan(55, -75, x, y);
  follows(x + 55, y - 75);
  const previous = known(view.plane(view.viewportWidth / 2, innerHeight / 2, 1));
  view.pan(0, 60);
  const p = known(view.screenPoint(previous, 1));
  expect(p.x).toBeCloseTo(view.viewportWidth / 2, 1);
  expect(p.y).toBeGreaterThan(innerHeight / 2);
  view.pan(-1e5, 1e5);
  const { origin, direction } = eye().getForwardRay();
  const center = origin.add(direction.scale((1 - origin.y) / direction.y));
  expect(Math.hypot(center.x, center.z)).toBeCloseTo(80, 2);
});

it('glides between designs, retargets from the displayed pose, and gives control back on a pan', () => {
  const start = eye().position.clone();
  const refresh = vi.fn();
  view.frameDesign({ x: 0, z: 10 }, 44, refresh);
  expect(eye().position.equalsWithEpsilon(start, 0.00001)).toBe(true);
  step(9);
  const mid = eye().position.clone();
  expect(mid.y).toBeGreaterThan(start.y);
  view.frameDesign(home, 21, refresh);
  expect(eye().position.equalsWithEpsilon(mid, 0.00001)).toBe(true);
  step(4);
  view.pan(12, 4);
  expect(view.flying).toBe(false);
  expect(view.userAdjusted).toBe(true);
  const end = eye().position.clone();
  step(18);
  expect(eye().position.equalsWithEpsilon(end, 0.00001)).toBe(true);
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  view.frameDesign(home, 44, refresh);
  expect(view.flying).toBe(false);
});

it('keeps the same screen and picking anchor when panels change the usable area', () => {
  view.pan(48, -21);
  view.orbit(60, -30);
  view.zoom(0.82);
  const x = innerWidth * 0.35, y = innerHeight * 0.45;
  const ground = known(view.surface(x, y));
  const before = eye().position.clone(), fov = eye().fov;
  for (const width of [0.95, 0.5, 0.7]) {
    view.setWorkArea(width);
    step();
    const projected = known(view.screenPoint(ground)), picked = known(view.surface(x, y));
    expect(projected.x).toBeCloseTo(x, 1);
    expect(projected.y).toBeCloseTo(y, 1);
    expect(picked.x).toBeCloseTo(ground.x, 2);
    expect(picked.z).toBeCloseTo(ground.z, 2);
    expect(view.viewportWidth).toBeCloseTo(innerWidth * width);
    expect(eye().position.equalsWithEpsilon(before)).toBe(true);
    expect(eye().fov).toBe(fov);
  }
});

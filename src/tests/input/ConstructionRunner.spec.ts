import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Color3, FreeCamera, MeshBuilder, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { segmentClear, type GroundEnvironment } from '@/models/machines/GroundNavigation';
import { usePlayerStore } from '@/stores/playerStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { ConstructionRunner, runnerPath } from '@/services/ConstructionRunner';
import { ConstructionView } from '@/services/ConstructionView';
import { TAP_PROFILE } from '@/services/TapNavigation';
import Move from '@/models/common/Move';
import { useAppStore } from '@/stores/appStore';

vi.mock('@/services/RoverService', () => ({
  sceneGroundNavigation: vi.fn(() => ({ ground: { sample: () => 0, obstacles: [] } })),
}));

const start = { x: 0, y: 0, z: 0 };
const focus = { x: 12, z: 0 };
const flat: GroundEnvironment = { sample: () => 0, obstacles: [], profile: TAP_PROFILE };

it('finds a swept route around a building, even when the straight approach is blocked', () => {
  const ground = { ...flat, obstacles: [{ id: 'depot', x: 6, z: 0, radius: 2 }] };
  const path = runnerPath(start, focus, ground);
  expect(path.length).toBeGreaterThan(1);
  for (let i = 0; i < path.length; i++)
    expect(segmentClear(i ? path[i - 1] : start, path[i], ground)).toBe(true);
  const end = path[path.length - 1];
  expect(Math.hypot(end.x - focus.x, end.z)).toBeCloseTo(1.5);
});
it('uses another side of the ghost when the preferred exit is blocked', () => {
  const ground = { ...flat, obstacles: [{ id: 'rock', x: 2, z: 0, radius: 0.8 }] };
  const [exit] = runnerPath(start, focus, ground, { ...start, overlap: true, radius: 3 });
  expect(Math.hypot(exit.x, exit.z)).toBeGreaterThan(3);
  expect(segmentClear(start, exit, ground)).toBe(true);
  expect(Math.abs(exit.z)).toBeGreaterThan(1);
});
it('stops at missing terrain and does not cross a steep trench', () => {
  expect(runnerPath(start, focus, { ...flat, sample: () => null })).toEqual([]);
  expect(
    runnerPath(start, focus, { ...flat, sample: (p) => (p.x > 4 && p.x < 5 ? -10 : 0) })
  ).toEqual([]);
});

let scene: Scene, view: ConstructionView, runner: ConstructionRunner;
let site: { x: number; z: number; radius: number; overlap: boolean; outside?: boolean } | undefined;
let movement: Move | undefined;
const tick = () => scene.onBeforeAnimationsObservable.notifyObservers(scene);
const moving = () => usePlayerStore().selfPlayer?.move.forward.isMoving;
beforeEach(() => {
  setActivePinia(createPinia());
  scene = new Scene(new NullEngine());
  scene.activeCamera = new FreeCamera('player', new Vector3(0, 2, 0), scene);
  const p = usePlayerStore();
  p.setPlayerId('pilot');
  p.addPlayer('pilot', Color3.White());
  MeshBuilder.CreateBox('playerFoot_pilot', {}, scene);
  useBuildingStore().worldBuild = { focusId: '' };
  view = new ConstructionView(scene, start);
  runner = new ConstructionRunner(scene, () => site);
  view.onPan = runner.pan;
});
afterEach(() => {
  movement?.dispose();
  movement = undefined;
  site = undefined;
  runner.dispose();
  view.dispose();
  const engine = scene.getEngine();
  scene.dispose();
  engine.dispose();
});
function contextualRunner() {
  const mode = { value: 'structure' };
  runner.dispose();
  runner = new ConstructionRunner(
    scene,
    () => site,
    () => mode.value !== 'inspect'
  );
  view.onPan = runner.pan;
  return mode;
}
function enableMovement() {
  globalThis.scene = scene;
  globalThis.average = 1;
  useAppStore().isWorldLoading = false;
  useAppStore().isPlayerSpawned = true;
  MeshBuilder.CreateBox('playerHead_pilot', {}, scene);
  const foot = scene.getMeshByName('playerFoot_pilot');
  if (!foot) throw Error('Missing test player');
  foot.position.y = 2;
  foot.computeWorldMatrix(true);
  movement = new Move('pilot');
  return foot;
}
it('pans the inspection camera without issuing movement or moving the actual player', () => {
  const mode = contextualRunner();
  mode.value = 'inspect';
  const foot = enableMovement();
  const beforeFoot = foot.position.clone();
  const camera = scene.activeCamera;
  if (!camera) throw Error('Missing construction camera');
  const beforeCamera = camera.position.clone();
  view.pan(140, 0);
  for (let i = 0; i < 8; i++) tick();
  expect(camera.position.equalsWithEpsilon(beforeCamera)).toBe(false);
  expect(moving()).toBe(false);
  expect(foot.position.x).toBe(beforeFoot.x);
  expect(foot.position.z).toBe(beforeFoot.z);
});
it('cancels an active pan when inspection starts and requires a fresh pan after leaving', () => {
  const mode = contextualRunner();
  const foot = enableMovement();
  view.pan(140, 0);
  tick();
  expect(moving()).toBe(true);
  expect(Math.hypot(foot.position.x, foot.position.z)).toBeGreaterThan(0);
  const stopped = foot.position.clone();
  mode.value = 'inspect';
  for (let i = 0; i < 8; i++) tick();
  expect(moving()).toBe(false);
  expect(foot.position.x).toBe(stopped.x);
  expect(foot.position.z).toBe(stopped.z);
  view.pan(140, 0);
  tick();
  expect(moving()).toBe(false);
  mode.value = 'structure';
  tick();
  expect(moving()).toBe(false);
  expect(foot.position.x).toBe(stopped.x);
  expect(foot.position.z).toBe(stopped.z);
  view.pan(140, 0);
  tick();
  expect(moving()).toBe(true);
});
it('retains preview-overlap clearance even when inspection pan-follow is disabled', () => {
  const mode = contextualRunner();
  mode.value = 'inspect';
  site = { ...start, radius: 2, overlap: true };
  view.pan(140, 0);
  tick();
  expect(moving()).toBe(true);
  expect(runner.clearing.value).toBe(true);
  site = undefined;
  tick();
  expect(moving()).toBe(false);
  expect(runner.clearing.value).toBe(false);
});
it('ignores framing, zoom and orbit, follows a pan and releases movement on recenter', () => {
  view.frame(focus);
  view.zoom(0.8);
  view.orbit(12, 0);
  tick();
  expect(moving()).toBe(false);
  view.pan(140, 0);
  tick();
  expect(moving()).toBe(true);
  expect(scene.getMeshByName('playerFoot_pilot')?.position.length()).toBe(0);
  view.frame();
  tick();
  expect(moving()).toBe(false);
});
it('stops clearing when the site moves away or is cancelled', () => {
  site = { ...start, radius: 2, overlap: true };
  tick();
  expect(moving()).toBe(true);
  expect(runner.clearing.value).toBe(true);
  site = undefined;
  tick();
  expect(moving()).toBe(false);
  expect(runner.clearing.value).toBe(false);
});
it('releases active movement on blur, disposal and leaving the build session', () => {
  runner.pan(focus);
  tick();
  expect(moving()).toBe(true);
  window.dispatchEvent(new Event('blur'));
  tick();
  expect(moving()).toBe(false);
  runner.pan(focus);
  tick();
  expect(moving()).toBe(true);
  useBuildingStore().worldBuild = null;
  tick();
  expect(moving()).toBe(false);
  useBuildingStore().worldBuild = { focusId: '' };
  runner.pan(focus);
  tick();
  expect(moving()).toBe(true);
  runner.dispose();
  tick();
  expect(moving()).toBe(false);
});

it('lets a pilot pan freely and interrupts an explicit approach on a new pan', () => {
  view.onPan = runner.cancel;
  const foot = enableMovement(), start = foot.position.clone();
  view.pan(140, 0);
  for (let i = 0; i < 8; i++) tick();
  expect(moving()).toBe(false);
  // The simulated suit settles vertically under gravity during these ticks.
  expect([foot.position.x, foot.position.z]).toEqual([start.x, start.z]);
  runner.pan(focus);
  tick();
  expect(moving()).toBe(true);
  view.pan(-140, 0);
  tick();
  expect(moving()).toBe(false);
});

it('lets a click replace an inspection route and reach a precise nearby point', () => {
  const mode = contextualRunner();
  mode.value = 'inspect';
  const foot = scene.getMeshByName('playerFoot_pilot')!;
  runner.redirect({ x: 7, z: 0 });
  tick();
  expect(moving()).toBe(true);
  expect(foot.rotation.y).toBeCloseTo(Math.PI / 2);
  runner.redirect({ x: 0, z: -1 });
  tick();
  expect(runner.status.value).toBe('walking');
  expect(Math.abs(foot.rotation.y)).toBeCloseTo(Math.PI);
  foot.position.z = -1;
  tick();
  expect(runner.status.value).toBe('arrived');
  expect(moving()).toBe(false);
  expect(scene.getMeshByName('construction-trail')?.isPickable).toBe(false);
});

it('approaches an out-of-range preview, stops at reach and releases the ghost on cancel', () => {
  site = { ...focus, radius: 2, overlap: false, outside: true };
  tick();
  expect(moving()).toBe(true);
  site.outside = false;
  tick();
  expect(moving()).toBe(false);
});

it('can replace a blocked search mid-frame without leaking movement or continuing stale work', async () => {
  const { sceneGroundNavigation } = await import('@/services/RoverService');
  const sample = vi.fn((p: { x: number }) => (p.x > 3 && p.x < 5 ? null : 0));
  const world = (await import('@/models/terrain/WorldManager')).default;
  const origin = world.getTerrainOrigin();
  vi.mocked(sceneGroundNavigation).mockReturnValueOnce({
    engineOrigin: { x: 0, z: 0 },
    ground: { obstacles: [], sample: (p) => sample({ x: p.x - origin.x }) },
  });
  runner.redirect({ x: 10, z: 0 });
  tick();
  expect(runner.status.value).toBe('planning');
  expect(moving()).toBe(false);
  const before = sample.mock.calls.length;
  runner.redirect({ x: -1, z: 0 });
  tick();
  expect(sample.mock.calls).toHaveLength(before);
  expect(moving()).toBe(true);
  runner.dispose();
  expect(scene.getMeshByName('construction-trail')).toBeNull();
});

it('walks beside long, rotated buildings without crossing their walls', () => {
  const ground = {
    ...flat,
    obstacles: [
      { id: 'hall', x: 0, z: 0, radius: 7, box: { halfX: 6, halfZ: 1, yaw: Math.PI / 2 } },
    ],
  };
  expect(segmentClear({ x: 2, z: -8 }, { x: 2, z: 8 }, ground)).toBe(true);
  expect(segmentClear({ x: -3, z: 4 }, { x: 3, z: 4 }, ground)).toBe(false);
  expect(segmentClear({ x: 1.4, z: 3 }, { x: 3, z: 3 }, ground)).toBe(true);
  expect(segmentClear({ x: 1.4, z: 3 }, { x: -3, z: 3 }, ground)).toBe(false);
});

it('keeps sort bounds for the transparent trail as the remaining path shrinks', () => {
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0 }) });
  try {
    runner.redirect({ x: 8, z: 0 });
    tick();
    const trail = scene.getMeshByName('construction-trail')!;
    const full = trail.subMeshes[0].indexCount;
    scene.getMeshByName('playerFoot_pilot')!.position.x = 3;
    tick();
    expect(trail.subMeshes[0].indexCount).toBeLessThan(full);
    expect(trail.subMeshes[0].getBoundingInfo().boundingSphere.radius).toBeGreaterThan(0);
    expect(trail.isEnabled()).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

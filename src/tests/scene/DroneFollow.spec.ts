import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Color3, FreeCamera, Mesh, MeshBuilder, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { DroneFollow } from '@/services/DroneFollow';
import { ConstructionView } from '@/services/ConstructionView';
import Move from '@/models/common/Move';
import { usePlayerStore } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';

let engine: NullEngine, scene: Scene, foot: Mesh, follow: DroneFollow, move: Move;
let now: number;
let floor: (x: number, z: number) => number | undefined;
let previousTerrain: typeof window.terrainManager;
const id = 'drone-follower';
const input = { focus: { x: 20, z: 0 }, reach: 14, enabled: true, userAdjusted: true };
beforeEach(() => {
  setActivePinia(createPinia());
  now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  engine = new NullEngine();
  vi.spyOn(engine, 'getDeltaTime').mockReturnValue(1000 / 60);
  scene = new Scene(engine);
  globalThis.scene = scene;
  globalThis.average = 1;
  scene.activeCamera = new FreeCamera('construction-view', new Vector3(0, 10, -10), scene);
  foot = MeshBuilder.CreateBox(`playerFoot_${id}`, { width: 0.6, height: 1.78, depth: 0.6 }, scene);
  foot.position.y = 0.96;
  foot.ellipsoid.set(0.3, 0.89, 0.3);
  foot.computeWorldMatrix(true);
  MeshBuilder.CreateBox(`playerHead_${id}`, { size: 0.2 }, scene);
  const ground = MeshBuilder.CreateGround('terrain_chunk_0_0', { width: 100, height: 100 }, scene);
  ground.checkCollisions = true;
  ground.computeWorldMatrix(true);
  const players = usePlayerStore();
  players.setPlayerId(id);
  players.addPlayer(id, Color3.White());
  players.setIsFlying(id, false);
  useAppStore().isPlayerSpawned = true;
  previousTerrain = window.terrainManager;
  floor = () => 0;
  window.terrainManager = {
    sampleHeightAtEngine: (x: number, z: number) => {
      const y = floor(x, z);
      return y === undefined ? null : { y, chunkId: '0_0' };
    },
  } as typeof window.terrainManager;
  move = new Move(id);
  follow = new DroneFollow(scene);
});
afterEach(() => {
  follow.dispose();
  move.dispose();
  scene.dispose();
  engine.dispose();
  window.terrainManager = previousTerrain;
  vi.restoreAllMocks();
});
function frames(count: number, request = input) {
  for (let i = 0; i < count; i++) {
    now += 1000 / 60;
    follow.update(request);
    foot.computeWorldMatrix(true);
    scene.onBeforeAnimationsObservable.notifyObservers(scene);
  }
}
test('walks the real body through normal Move/collision and stops when the work target is in reach', () => {
  const collision = vi.spyOn(foot, 'moveWithCollisions');
  frames(650);
  expect(foot.position.x).toBeGreaterThan(5.5);
  expect(
    Vector3.Distance(new Vector3(foot.position.x, 0, foot.position.z), new Vector3(20, 0, 0))
  ).toBeLessThan(14);
  expect(foot.position.y).toBeCloseTo(0.96, 1);
  expect(collision).toHaveBeenCalled();
  expect(follow.status.state).toBe('idle');
  expect(usePlayerStore().selfPlayer?.move.forward.isMoving).toBe(false);
});
test('initial framing and paused or disabled modes do not walk, then close clears owned commands', () => {
  frames(20, { ...input, userAdjusted: false });
  expect(foot.position.x).toBe(0);
  frames(100);
  expect(foot.position.x).toBeGreaterThan(0.2);
  follow.update({ ...input, paused: true });
  expect(usePlayerStore().selfPlayer?.move.forward.isMoving).toBe(false);
  const position = foot.position.clone();
  frames(20, { ...input, enabled: false });
  expect(foot.position.x).toBeCloseTo(position.x);
  expect(follow.status.state).toBe('idle');
});
test.each(['cliff', 'unloaded'] as const)(
  'refuses a %s ahead without walking beyond safe ground',
  (kind) => {
    floor = (x) => (x < 2 ? 0 : kind === 'cliff' ? -8 : undefined);
    frames(300);
    expect(foot.position.x).toBeLessThan(1.65);
    expect(follow.status.state).toBe('blocked');
    expect(usePlayerStore().selfPlayer?.move.forward.isMoving).toBe(false);
  }
);
test('does not walk into an occupied base; collisions remain authoritative', () => {
  const base = MeshBuilder.CreateBox(
    'placed_base_collision',
    { width: 2, depth: 3, height: 4 },
    scene
  );
  base.position.set(4, 2, 0);
  base.checkCollisions = true;
  base.computeWorldMatrix(true);
  frames(650);
  const box = base.getBoundingInfo().boundingBox;
  const p = foot.position;
  const inside =
    p.x > box.minimumWorld.x - 0.25 &&
    p.x < box.maximumWorld.x + 0.25 &&
    p.z > box.minimumWorld.z - 0.25 &&
    p.z < box.maximumWorld.z + 0.25;
  expect(inside).toBe(false);
  expect(foot.position.x).toBeGreaterThan(5.5);
});
test('manual forward commands take ownership and are not erased by follower cleanup', () => {
  frames(100);
  const store = usePlayerStore();
  store.setForward(id, {
    front: false,
    back: true,
    left: false,
    right: false,
    walk: false,
    sprint: false,
    isMoving: true,
  });
  frames(1);
  expect(follow.status.state).toBe('paused');
  expect(store.selfPlayer?.move.forward.back).toBe(true);
  follow.dispose();
  expect(store.selfPlayer?.move.forward.back).toBe(true);
});
test('stalled body, focus loss and stale live updates stop safely without leftover observers', () => {
  const blocker = vi.spyOn(foot, 'moveWithCollisions').mockImplementation(() => foot);
  frames(200);
  expect(follow.status).toMatchObject({
    state: 'blocked',
    message: 'Walking is obstructed. Robot stopped.',
  });
  blocker.mockRestore();
  frames(30, { ...input, focus: { x: 21, z: 0 } });
  window.dispatchEvent(new Event('blur'));
  expect(usePlayerStore().selfPlayer?.move.forward.isMoving).toBe(false);
  frames(1, { ...input, focus: { x: 22, z: 0 } });
  now += 2100;
  scene.onBeforeAnimationsObservable.notifyObservers(scene);
  expect(follow.status.state).toBe('paused');
  const count = scene.onBeforeAnimationsObservable.observers.length;
  follow.dispose();
  expect(scene.onBeforeAnimationsObservable.observers.length).toBe(count - 1);
});
test('a live home update preserves camera focus and moves its work ring with the actual body', () => {
  const view = new ConstructionView(scene, { x: 0, y: 0, z: 0 });
  view.frame({ x: 20, z: 0 });
  view.showReach(14);
  const copy = view.focus;
  copy.x = 999;
  expect(view.focus.x).toBe(20);
  for (let i = 1; i <= 10; i++) view.setHome({ x: i / 10, y: 0, z: 0 });
  expect(view.focus).toEqual({ x: 20, z: 0 });
  const ring = scene.getMeshByName('construction-reach');
  expect(ring).not.toBeNull();
  const bounds = ring?.getBoundingInfo().boundingBox;
  expect(bounds?.centerWorld.x).toBeGreaterThan(0.5);
  view.dispose();
});

test('UI exits and a stale scene cancel actual movement immediately', () => {
  frames(100);
  expect(usePlayerStore().selfPlayer?.move.forward.isMoving).toBe(true);
  useAppStore().mapOpen = true;
  frames(1);
  expect(follow.status.state).toBe('paused');
  expect(usePlayerStore().selfPlayer?.move.forward.isMoving).toBe(false);
  useAppStore().mapOpen = false;
  frames(1, { ...input, focus: { x: 23, z: 0 } });
  const other = new Scene(engine);
  globalThis.scene = other;
  scene.onBeforeAnimationsObservable.notifyObservers(scene);
  expect(usePlayerStore().selfPlayer?.move.forward.isMoving).toBe(false);
  globalThis.scene = scene;
  other.dispose();
});
test('many small camera moves resume a latched pause, and disposal releases its scene closure', () => {
  frames(50);
  follow.stop();
  for (let i = 1; i <= 10; i++) frames(1, { ...input, focus: { x: 20 + i / 10, z: 0 } });
  expect(follow.status.state).toBe('following');
  const observers = scene.onDisposeObservable.observers.length;
  follow.dispose();
  expect(scene.onDisposeObservable.observers.length).toBe(observers - 1);
  expect(usePlayerStore().selfPlayer?.move.forward.isMoving).toBe(false);
});

test('low/mobile planning has a deterministic sample/node cap and ignores actual terrain metadata', () => {
  useAppStore().isMobile = true;
  const legacy = MeshBuilder.CreateGround('chunk_legacy', { width: 100, height: 100 }, scene);
  legacy.checkCollisions = true;
  legacy.metadata = { terrainChunk: {} };
  legacy.computeWorldMatrix(true);
  const manager = window.terrainManager;
  if (!manager) throw new Error('Terrain fixture unavailable');
  const sample = vi.spyOn(manager, 'sampleHeightAtEngine');
  frames(1, { ...input, focus: { x: 100, z: 0 } });
  const diagnostics = follow.diagnostics;
  expect(diagnostics.nodeLimit).toBe(80);
  expect(diagnostics.sampleLimit).toBe(384);
  expect(diagnostics.samples).toBeLessThanOrEqual(384);
  expect(sample.mock.calls.length).toBeLessThanOrEqual(384 * 5 + 100);
  expect(diagnostics.exhausted).toBe(false);
  expect(follow.status.state).toBe('following');
  // An on-demand snapshot cannot mutate the controller's counters.
  diagnostics.samples = 9999;
  expect(follow.diagnostics.samples).toBeLessThanOrEqual(384);
});
test('CPU deadline exhausts safely, without retries every frame or an unhandled exception', () => {
  useAppStore().isMobile = true;
  let cost = 0;
  vi.mocked(performance.now).mockImplementation(() => now + (cost += 0.5));
  frames(1);
  expect(follow.status).toMatchObject({
    state: 'blocked',
    message: expect.stringContaining('budget reached'),
  });
  expect(follow.diagnostics.exhausted).toBe(true);
  expect(usePlayerStore().selfPlayer?.move.forward.isMoving).toBe(false);
  const plans = follow.diagnostics.plans;
  frames(50);
  expect(follow.diagnostics.plans).toBe(plans);
});
test('retries a transient CPU deadline after bounded backoff and walks only a freshly verified route', () => {
  useAppStore().isMobile = true;
  let cost = 0;
  vi.mocked(performance.now).mockImplementation(() => now + (cost += 0.5));
  frames(1);
  expect(follow.status.state).toBe('blocked');
  expect(follow.diagnostics.deadlineRetries).toBe(1);
  expect(usePlayerStore().selfPlayer?.move.forward.isMoving).toBe(false);
  const stopped = foot.position.clone(),
    plans = follow.diagnostics.plans;
  frames(20);
  expect(follow.diagnostics.plans).toBe(plans);
  expect(foot.position.equals(stopped)).toBe(true);
  vi.mocked(performance.now).mockImplementation(() => now);
  now += 1100;
  frames(120);
  expect(follow.diagnostics.plans).toBeGreaterThan(plans);
  expect(follow.diagnostics.samples).toBeLessThanOrEqual(384);
  expect(follow.diagnostics.nodeLimit).toBe(80);
  expect(foot.position.x).toBeGreaterThan(stopped.x + 0.25);
});
test('repeated CPU deadline retries have a finite cap until the user changes the camera goal', () => {
  let cost = 0;
  vi.mocked(performance.now).mockImplementation(() => now + (cost += 0.5));
  for (let i = 0; i < 12; i++) {
    now += 2000;
    frames(1);
  }
  expect(follow.diagnostics.deadlineRetries).toBe(3);
  expect(follow.diagnostics.plans).toBe(4);
  expect(follow.status.state).toBe('blocked');
  expect(usePlayerStore().selfPlayer?.move.forward.isMoving).toBe(false);
  now += 20000;
  frames(20);
  expect(follow.diagnostics.plans).toBe(4);
  vi.mocked(performance.now).mockImplementation(() => now);
  frames(120, { ...input, focus: { x: 22, z: 0 } });
  expect(follow.diagnostics.deadlineRetries).toBe(0);
  expect(foot.position.x).toBeGreaterThan(0.25);
});

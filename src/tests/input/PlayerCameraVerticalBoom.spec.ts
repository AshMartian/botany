import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Color3, Matrix, MeshBuilder, NullEngine, Ray, Scene, Vector3 } from '@babylonjs/core';
import Camera from '@/models/playerSelf/Camera';
import { useAppStore } from '@/stores/appStore';
import { useMachineStore } from '@/stores/machineStore';
import { usePlayerStore } from '@/stores/playerStore';

let engine: NullEngine, scene: Scene, camera: Camera;
beforeEach(() => setActivePinia(createPinia()));
afterEach(() => {
  camera?.cleanup();
  scene?.dispose();
  engine?.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup(width = 390, height = 844, touch = true) {
  useAppStore().isMobile = touch;
  vi.stubGlobal('innerWidth', width);
  vi.stubGlobal('innerHeight', height);
  engine = new NullEngine({
    renderWidth: width,
    renderHeight: height,
    textureSize: 512,
    deterministicLockstep: false,
    lockstepMaxSteps: 4,
  });
  scene = new Scene(engine);
  vi.stubGlobal('scene', scene);
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0 }) });
  vi.spyOn(engine, 'getDeltaTime').mockReturnValue(1000 / 60);
  const players = usePlayerStore();
  players.setPlayerId('overhead');
  players.addPlayer('overhead', Color3.White());
  const head = MeshBuilder.CreateBox('playerHead_overhead', {}, scene);
  head.isVisible = false;
  head.position.y = 2.14;
  camera = new Camera();
  return head;
}
function settle() {
  for (let frame = 0; frame < 180; frame++) {
    scene.onBeforeRenderObservable.notifyObservers(scene);
    scene.onBeforeCameraRenderObservable.notifyObservers(camera.babylonCamera);
  }
  camera.babylonCamera.getViewMatrix(true);
}

it.each([
  [390, 844, true],
  [844, 390, true],
  [1280, 800, false],
] as const)('keeps central overhead rays clear of the glove at %s × %s', (width, height, touch) => {
  const head = setup(width, height, touch);
  // A non-colliding envelope around the glove seen across the portrait
  // reticle. It must not make camera obstruction solve the framing for us.
  const glove = MeshBuilder.CreateBox(
    'glove envelope',
    {
      width: 0.26,
      height: 0.32,
      depth: 0.3,
    },
    scene
  );
  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    head.rotation.set(-Math.PI / 2, yaw, 0);
    glove.position.set(-0.32 * Math.cos(yaw), 0.95, 0.32 * Math.sin(yaw));
    glove.computeWorldMatrix(true);
    settle();
    const view = camera.babylonCamera;
    expect(view.getForwardRay().direction.y).toBeCloseTo(1, 8);
    expect(view.rotation.z).toBe(0);
    expect(view.position.y).toBeGreaterThanOrEqual(0.179);
    const delta = view.position.subtract(head.position);
    const forward = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    expect(-Vector3.Dot(delta, forward)).toBeGreaterThanOrEqual(0.849);
    for (const [x, y] of [
      [0, 0],
      [-16, 0],
      [16, 0],
      [0, -16],
      [0, 16],
    ]) {
      const ray = scene.createPickingRay(width / 2 + x, height / 2 + y, Matrix.Identity(), view);
      expect(scene.pickWithRay(ray, (mesh) => mesh === glove)?.hit).toBe(false);
    }
    if (width === 390) {
      const legacyOrigin = view.position.subtract(forward.scale(Vector3.Dot(delta, forward)));
      const legacyRay = new Ray(legacyOrigin, Vector3.Up(), 4);
      expect(scene.pickWithRay(legacyRay, (mesh) => mesh === glove)?.hit).toBe(true);
    }
  }
});

it('lets an opaque wall shorten the overhead boom without changing aim or entering terrain', () => {
  const head = setup();
  head.rotation.x = -Math.PI / 2;
  const wall = MeshBuilder.CreateBox('wall', { width: 3, height: 3, depth: 0.05 }, scene);
  wall.position.set(0, 1, -0.55);
  wall.checkCollisions = true;
  wall.computeWorldMatrix(true);
  settle();
  const view = camera.babylonCamera;
  expect(view.position.z).toBeGreaterThan(-0.525);
  expect(view.position.z).toBeLessThan(-0.1);
  expect(view.position.y).toBeGreaterThanOrEqual(0.179);
  expect(view.getForwardRay().direction.y).toBeCloseTo(1, 8);
  const pivot = head.position.subtract(new Vector3(0, 1.25, 0));
  const span = view.position.subtract(pivot);
  const ray = new Ray(pivot, span.normalizeToNew(), span.length());
  expect(scene.pickWithRay(ray, (mesh) => mesh === wall)?.hit).toBe(false);
});

it('enters the upward standoff without a camera-position jump', () => {
  const head = setup();
  head.rotation.x = -Math.PI / 3 + 0.0001;
  settle();
  settle();
  settle();
  const before = camera.babylonCamera.position.clone();
  head.rotation.x = -Math.PI / 3 - 0.0001;
  settle();
  expect(Vector3.Distance(before, camera.babylonCamera.position)).toBeLessThan(0.003);
});

it('leaves level following and workshop inspection on their existing boom', () => {
  const head = setup();
  settle();
  expect(camera.babylonCamera.position.z - head.position.z).toBeCloseTo(camera.actualDistance, 8);
  expect(camera.babylonCamera.rotation.x).toBe(0);
  useMachineStore().workshop = { yaw: 0, pitch: -Math.PI / 2, zoom: 1 } as any;
  settle();
  const expected = 3.85 * Math.tan(camera.babylonCamera.fov / 2) * 0.32;
  expect(head.position.z - camera.babylonCamera.position.z).toBeCloseTo(expected, 7);
  expect(camera.babylonCamera.getForwardRay().direction.y).toBeCloseTo(1, 8);
});

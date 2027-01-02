import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  Color3,
  MeshBuilder,
  NullEngine,
  Scene,
  StandardMaterial,
  UniversalCamera,
  Vector3,
} from '@babylonjs/core';
import Camera from '@/models/playerSelf/Camera';
import Controller, { tapGameplayMouse } from '@/models/playerSelf/Controller';
import { usePlayerStore } from '@/stores/playerStore';
import { usePlayerCameraStore } from '@/stores/playerCameraStore';
import { useMachineStore } from '@/stores/machineStore';
import { useAppStore } from '@/stores/appStore';
import { useStarshipStore } from '@/stores/starshipStore';
import { useBuildingStore } from '@/stores/buildingStore';
import Rotation from '@/models/common/Rotation';
import { useNotificationStore } from '@/stores/notificationStore';

let scene: Scene, camera: Camera;
beforeEach(() => {
  setActivePinia(createPinia());
  const players = usePlayerStore();
  players.setPlayerId('eyes');
  players.addPlayer('eyes', Color3.White());
  scene = new Scene(new NullEngine());
  vi.stubGlobal('scene', scene);
  const head = MeshBuilder.CreateBox('playerHead_eyes', {}, scene);
  head.position.set(2, 3, 4);
  head.rotation.set(0.6, 0.3, 0);
  camera = new Camera();
});
afterEach(() => {
  camera.cleanup();
  scene.dispose();
  scene.getEngine().dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});
function frame() {
  scene.onBeforeRenderObservable.notifyObservers(scene);
  scene.onBeforeCameraRenderObservable.notifyObservers(camera.babylonCamera);
}
it('keeps shoulder zoom intact through first-person wheel, pinch and middle-click input', () => {
  camera.cleanup();
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  vi.spyOn(scene.getEngine(), 'getRenderingCanvas').mockReturnValue(canvas);
  camera = new Camera();
  vi.stubGlobal('camera', camera);
  const preference = usePlayerCameraStore();
  const scroll = () => canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 100 }));
  camera.zoomFactor = 1.2;
  preference.mode = 'first-person';
  for (let i = 0; i < 8; i++) scroll();
  expect(camera.zoomFactor).toBe(1.2);
  camera.zoomByRatio(0.5);
  expect(camera.zoomFactor).toBe(1.2);
  tapGameplayMouse(1);
  expect(camera.zoomFactor).toBe(1.2);

  useMachineStore().workshop = { yaw: 0, pitch: 0, zoom: 1 } as any;
  scroll();
  camera.zoomByRatio(1.5);
  expect(useMachineStore().workshop?.zoom).toBeCloseTo(1.65);
  useMachineStore().workshop = null;
  preference.mode = 'third-person';
  scroll();
  expect(camera.zoomFactor).toBeCloseTo(1.3);
  tapGameplayMouse(1);
  expect(camera.zoomFactor).toBe(1);
});
it('uses the collision eye only as a missing-rig loading fallback', () => {
  usePlayerCameraStore().mode = 'first-person';
  frame();
  const origin = camera.babylonCamera.position.clone();
  expect(origin.asArray()).toEqual([2 + Math.sin(0.3) * 0.26, 3 - 0.535, 4 + Math.cos(0.3) * 0.26]);
  expect(camera.actualDistance).toBe(0);
  const head = camera.meshHead!;
  head.rotation.x = Math.PI / 2;
  frame();
  expect(camera.babylonCamera.position.equalsWithEpsilon(origin)).toBe(true);
  expect(camera.babylonCamera.rotation.x).toBe(Math.PI / 2);
  expect(camera.babylonCamera.rotation.y).toBe(0.3);
  head.position.addInPlace(new Vector3(0, 1, 2));
  frame();
  expect(camera.babylonCamera.position.subtract(origin).asArray()).toEqual([0, 1, 2]);
});
it('keeps the visor inside the collision body when a suit has a deep chest', () => {
  const shell = MeshBuilder.CreateBox('Terr-A chassis', {}, scene);
  shell.metadata = { frame: { depth: 160 } };
  usePlayerCameraStore().mode = 'first-person';
  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    camera.meshHead!.rotation.y = yaw;
    frame();
    const offset = camera.babylonCamera.position.subtract(camera.meshHead!.position);
    expect(Math.hypot(offset.x, offset.z)).toBeCloseTo(0.28);
    expect(Math.hypot(offset.x, offset.z)).toBeLessThan(0.3 - camera.babylonCamera.minZ + 1e-9);
  }
});
it.each(['first-person', 'third-person'] as const)(
  'keeps exact vertical %s aim finite at both poles while turning',
  (mode) => {
    usePlayerCameraStore().mode = mode;
    vi.spyOn(scene.getEngine(), 'getDeltaTime').mockReturnValue(1000 / 60);
    vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0 }) });
    const head = camera.meshHead!;
    for (const pitch of [-Math.PI / 2, Math.PI / 2]) {
      for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
        head.rotation.set(pitch, yaw, 0);
        for (let n = 0; n < 100; n++) frame();
        const view = camera.babylonCamera.getViewMatrix(true);
        const forward = camera.babylonCamera.getForwardRay().direction;
        expect(Array.from(view.m).every(Number.isFinite)).toBe(true);
        expect(camera.babylonCamera.position.asArray().every(Number.isFinite)).toBe(true);
        expect(camera.babylonCamera.rotation.x).toBeCloseTo(pitch, 8);
        expect(forward.y).toBeCloseTo(-Math.sign(pitch), 7);
        expect(Math.hypot(forward.x, forward.z)).toBeLessThan(0.00001);
        expect(camera.babylonCamera.rotation.z).toBe(0);
        if (mode === 'third-person')
          expect(camera.babylonCamera.position.y).toBeGreaterThanOrEqual(0.179);
      }
    }
  }
);
it.each(['first-person', 'third-person'] as const)(
  'allows exact vertical input and pole recovery in %s',
  (mode) => {
    usePlayerCameraStore().mode = mode;
    vi.stubGlobal('average', 1);
    MeshBuilder.CreateBox('playerFoot_eyes', {}, scene);
    const rotation = new Rotation('eyes');
    const players = usePlayerStore();
    try {
      players.setRotate('eyes', 10, 0);
      expect(camera.meshHead!.rotation.x).toBe(Math.PI / 2);
      players.setRotate('eyes', -20, 0.3);
      expect(camera.meshHead!.rotation.x).toBe(-Math.PI / 2);
      players.setRotate('eyes', 0.2, 0);
      expect(camera.meshHead!.rotation.x).toBeCloseTo(-Math.PI / 2 + 0.2);
    } finally {
      rotation.dispose();
    }
  }
);
it('hides only helmet eye draws while preserving the full shadow and other camera materials', () => {
  const helmet = MeshBuilder.CreateBox('helmet', {}, scene);
  const material = new StandardMaterial('helmet finish', scene);
  helmet.material = material;
  helmet.metadata = { playerCameraHead: true };
  const body = MeshBuilder.CreateBox('body', {}, scene);
  body.material = material;
  const ship = new UniversalCamera('ship', Vector3.Zero(), scene);
  usePlayerCameraStore().mode = 'first-person';
  frame();
  const mask = helmet.getMaterialForRenderPass(camera.babylonCamera.renderPassId);
  expect(mask?.disableColorWrite).toBe(true);
  expect(mask?.disableDepthWrite).toBe(true);
  expect(helmet.material).toBe(material);
  expect(helmet.isVisible).toBe(true);
  expect(helmet.getMaterialForRenderPass(ship.renderPassId)).toBeUndefined();
  expect(body.getMaterialForRenderPass(camera.babylonCamera.renderPassId)).toBeUndefined();
  useMachineStore().workshop = { yaw: 0, pitch: 0, zoom: 1 } as any;
  frame();
  expect(helmet.getMaterialForRenderPass(camera.babylonCamera.renderPassId)).toBeUndefined();
  expect(camera.actualDistance).toBeLessThan(-1);
  useMachineStore().workshop = null;
  frame();
  expect(camera.actualDistance).toBe(0);
  usePlayerCameraStore().mode = 'third-person';
  frame();
  expect(camera.actualDistance).toBeLessThan(-1);
  expect(helmet.getMaterialForRenderPass(camera.babylonCamera.renderPassId)).toBeUndefined();
});
it('toggles once on V and leaves text, menus, placement and flight input alone', () => {
  useAppStore().isMobile = true;
  const controller = new Controller();
  const toggle = vi.spyOn(usePlayerCameraStore(), 'toggleMode').mockResolvedValue();
  const key = (target: EventTarget = window, options: KeyboardEventInit = {}) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyV', bubbles: true, ...options }));
  try {
    key();
    expect(toggle).toHaveBeenCalledOnce();
    key(window, { repeat: true });
    const input = document.createElement('input');
    document.body.append(input);
    key(input);
    useAppStore().menuOpen = true;
    key();
    useAppStore().menuOpen = false;
    useStarshipStore().piloting = true;
    key();
    useStarshipStore().piloting = false;
    useBuildingStore().isPlacing = true;
    key();
    expect(toggle).toHaveBeenCalledOnce();
  } finally {
    controller.cleanup();
  }
});

it('prioritizes a desktop V save failure once and clears it after a successful retry', async () => {
  useAppStore().isMobile = false;
  const controller = new Controller();
  const view = usePlayerCameraStore();
  const notices = useNotificationStore();
  const questId = notices.notify('quest', 'Quest complete', 'Gather Iron');
  let fail = true;
  const toggle = vi.spyOn(view, 'toggleMode').mockImplementation(async () => {
    view.request++;
    view.failed = fail;
  });
  const press = async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyV', bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  try {
    await press();
    expect(notices.queue).toHaveLength(2);
    expect(notices.queue[0]).toMatchObject({
      title: 'Camera view not saved',
      detail: 'Press V to try again.',
    });
    const noticeId = notices.queue[0].id;
    expect(notices.queue[1].id).toBe(questId);
    await press();
    expect(notices.queue.map((notice) => notice.id)).toEqual([noticeId, questId]);
    fail = false;
    await press();
    expect(toggle).toHaveBeenCalledTimes(3);
    expect(notices.queue.map((notice) => notice.id)).toEqual([questId]);
  } finally {
    controller.cleanup();
  }
});

import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  FreeCamera,
  MeshBuilder,
  NullEngine,
  Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { usePlayerStore } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import crosshair from '@/services/CrosshairService';
import { TapNavigation } from '@/services/TapNavigation';
import { isPlayerViewMesh } from '@/models/scene/ViewRay';

let scene: Scene;
beforeEach(async () => {
  setActivePinia(createPinia());
  scene = new Scene(new NullEngine());
  globalThis.scene = scene;
  usePlayerStore().setPlayerId('reaching');
  useAppStore().isWorldLoading = false;
  useAppStore().menuOpen = false;
  await crosshair.init();
});
afterEach(() => {
  crosshair.dispose();
  scene.dispose();
  scene.getEngine().dispose();
  vi.restoreAllMocks();
});

it.each([-0.26, -3])(
  'aims through the own body and attachments from camera z=%s, retaining world occlusion',
  (z) => {
    const camera = new FreeCamera('view', new Vector3(0, 1.5, z), scene);
    scene.activeCamera = camera;
    globalThis.camera = { babylonCamera: camera, zoomFactor: 1 } as typeof globalThis.camera;
    const root = new TransformNode('characterRoot_reaching', scene);
    const mount = new TransformNode('unnamed wrist mount', scene);
    mount.parent = root;
    const attachment = MeshBuilder.CreateBox(
      'new attachment',
      { width: 2, height: 1.7, depth: 1 },
      scene
    );
    attachment.parent = mount;
    attachment.position.y = 0.85;
    // Even an accidentally pickable later attachment cannot intercept the player's actions.
    attachment.isPickable = true;
    attachment.metadata = { isInteractable: true };
    const floor = MeshBuilder.CreateBox(
      'ground target',
      { width: 10, depth: 10, height: 0.1 },
      scene
    );
    floor.position.y = -0.05;
    const collect = vi.fn();
    crosshair.registerInteractionHandler({
      canInteract: (hit) => hit?.pickedMesh === floor,
      getInteractionText: () => ['Collect Regolith', 'F'],
      onInteract: collect,
    });
    camera.setTarget(new Vector3(0, 0, 0.7));
    const aim = () => {
      camera.getViewMatrix(true);
      (crosshair as unknown as { performCrosshairRaycast(): void }).performCrosshairRaycast();
    };
    aim();
    expect(usePlayerStore().interactions[0]?.text).toBe('Collect Regolith');
    Object.assign(globalThis.camera!, {
      isAnimationCameraActive: true,
      isAnimationCameraInputBlocked: true,
    });
    expect(crosshair.interact('F')).toBe(false);
    expect(crosshair.beginHold('animation', 'F')).toBe(false);
    expect(collect).not.toHaveBeenCalled();
    // A work-framing shot keeps the ongoing interaction usable.
    Object.assign(globalThis.camera!, { isAnimationCameraInputBlocked: false });
    expect(crosshair.interact('F')).toBe(true);
    expect(collect).toHaveBeenCalledTimes(1);
    const navigation = new TapNavigation(scene);
    const go = vi.spyOn(navigation, 'go').mockReturnValue(true);
    vi.spyOn(scene.getEngine(), 'getRenderingCanvasClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 800,
      height: 600,
    } as DOMRect);
    expect(navigation.tap(400, 300)).toBe(true);
    expect(go.mock.calls[0][0].mesh).toBe(floor);
    navigation.dispose();
    const wall = MeshBuilder.CreateBox('real obstacle', { width: 3, height: 0.2, depth: 8 }, scene);
    wall.position.y = 0.25;
    aim();
    expect(usePlayerStore().interactions).toEqual([]);
    expect(crosshair.interact('F')).toBe(false);
    expect(collect).toHaveBeenCalledTimes(1);
  }
);

it('excludes local proxies without making other players or ordinary world geometry transparent', () => {
  const foot = MeshBuilder.CreateBox('playerFoot_reaching', {}, scene);
  const head = MeshBuilder.CreateBox('playerHead_reaching', {}, scene);
  const other = new TransformNode('characterRoot_other', scene);
  const child = MeshBuilder.CreateBox('other player chassis', {}, scene);
  child.parent = other;
  expect(isPlayerViewMesh(foot, 'reaching')).toBe(true);
  expect(isPlayerViewMesh(head, 'reaching')).toBe(true);
  expect(isPlayerViewMesh(child, 'reaching')).toBe(false);
  expect(isPlayerViewMesh(child, '')).toBe(false);
  expect(isPlayerViewMesh(child, undefined)).toBe(false);
});

it.each([0.26, -3.85, -7])(
  'uses the same visible surface for reading and action reach from camera z=%s',
  (z) => {
    const camera = new FreeCamera('view', new Vector3(0, 1.5, z), scene);
    const head = MeshBuilder.CreateBox('playerHead_reaching', {}, scene);
    head.position.y = 1.5;
    scene.activeCamera = camera;
    const view = { babylonCamera: camera, meshHead: head, zoomFactor: 1 };
    globalThis.camera = view as unknown as typeof globalThis.camera;
    const tank = MeshBuilder.CreateBox('tank', { size: 2 }, scene);
    tank.metadata = { type: 'placedBuilding', blueprintId: 'water_tank_01', buildingId: 'tank' };
    const open = vi.fn();
    crosshair.registerInteractionHandler({
      canInteract: (h) => h?.pickedMesh === tank,
      getInteractionText: () => ['Open Water Tank', 'F'],
      onInteract: open,
    });
    const aim = (center: number) => {
      tank.position.set(0, 1.5, center);
      tank.computeWorldMatrix(true);
      camera.setTarget(tank.position);
      camera.getViewMatrix(true);
      (crosshair as unknown as { performCrosshairRaycast(): void }).performCrosshairRaycast();
    };
    const glance = useMachineGlanceStore();
    for (const zoom of [0.7, 1, 1.8, 2]) {
      view.zoomFactor = zoom;
      aim(14);
      expect(glance.target).toBe('tank');
      expect(glance.near).toBe(false);
      expect(usePlayerStore().interactions).toEqual([]);
      expect(crosshair.interact('F')).toBe(false);
    }
    // The boom must not shorten the 22 m inspection range or extend it.
    aim(22.9);
    expect(glance.target).toBe('tank');
    aim(23.1);
    expect(glance.target).toBe('');
    // The surface is reachable even though the tank center lies outside 10 m.
    aim(10.9);
    expect(glance.near).toBe(true);
    expect(usePlayerStore().interactions[0]?.text).toBe('Open Water Tank');
    aim(11.1);
    expect(glance.near).toBe(false);
    expect(crosshair.interact('F')).toBe(false);
    aim(10.9);
    expect(crosshair.interact('F')).toBe(true);
    expect(open).toHaveBeenCalledOnce();
    expect(open.mock.calls[0][0].distance).toBeCloseTo(9.9);
  }
);

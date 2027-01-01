import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Color3, MeshBuilder, NullEngine, Scene } from '@babylonjs/core';
import Camera from '@/models/playerSelf/Camera';
import ControllerJoystick, { CameraDrag } from '@/models/playerSelf/ControllerJoystick';
import { usePlayerStore } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';

let scene: Scene, camera: Camera, look: HTMLElement, stick: HTMLElement;
let input: ControllerJoystick, drag: CameraDrag;
const tap = vi.fn();
function finger(type: string, id: number, x: number, area = look) {
  const event = new MouseEvent(type, {
    clientX: x,
    clientY: 100,
    button: 0,
    bubbles: true,
    cancelable: true,
  });
  Object.assign(event, { pointerId: id, pointerType: 'touch', isPrimary: id === 1 });
  area.dispatchEvent(event);
}
beforeEach(() => {
  setActivePinia(createPinia());
  const player = usePlayerStore();
  player.setPlayerId('pinch');
  player.addPlayer('pinch', Color3.White());
  scene = new Scene(new NullEngine());
  vi.stubGlobal('scene', scene);
  MeshBuilder.CreateBox('playerHead_pinch', {}, scene);
  camera = new Camera();
  vi.stubGlobal('camera', camera);
  camera.zoomFactor = 1.2;
  look = document.createElement('div');
  stick = document.createElement('div');
  document.body.append(look, stick);
  input = new ControllerJoystick(null);
  drag = new CameraDrag(look, undefined, tap);
  tap.mockClear();
});
afterEach(() => {
  drag.dispose();
  input.dispose();
  camera.cleanup();
  scene.dispose();
  scene.getEngine().dispose();
  look.remove();
  stick.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('pinches with two non-primary look fingers while movement stays held, without walking or turning on release', () => {
  input.setForward({ distance: 50, angle: { degree: 90 } });
  finger('pointerdown', 1, 20, stick);
  finger('pointerdown', 2, 100);
  finger('pointerdown', 3, 200);
  finger('pointermove', 3, 300);
  expect(camera.zoomFactor).toBeCloseTo(0.7);
  expect(usePlayerStore().selfPlayer?.move.rotate.y).toBe(0);
  finger('pointerup', 2, 100);
  finger('pointerup', 3, 300);
  expect(tap).not.toHaveBeenCalled();
  expect(usePlayerStore().selfPlayer?.move.forward).toMatchObject({ front: true, sprint: true });
  input.moveEnd();
  expect(usePlayerStore().selfPlayer?.move.forward.isMoving).toBe(false);
});
it('does not count a thumb or action finger as a camera pinch, and retains ordinary world taps', () => {
  finger('pointerdown', 1, 10, stick);
  finger('pointerdown', 2, 100);
  finger('pointerdown', 3, 300, stick);
  finger('pointermove', 3, 500, stick);
  expect(camera.zoomFactor).toBe(1.2);
  finger('pointerup', 2, 100);
  expect(tap).toHaveBeenCalledOnce();
});
it('continues single-finger look after a pinch without a jump or a phantom tap', () => {
  finger('pointerdown', 2, 100);
  finger('pointerdown', 3, 200);
  finger('pointermove', 3, 250);
  finger('pointerup', 3, 250);
  finger('pointermove', 2, 110);
  expect(usePlayerStore().selfPlayer?.move.rotate.y).toBeCloseTo(0.04);
  finger('pointerup', 2, 110);
  expect(tap).not.toHaveBeenCalled();
  finger('pointerdown', 4, 130);
  finger('pointerup', 4, 130);
  expect(tap).toHaveBeenCalledOnce();
});
it('cancels all camera pointers on blur or a blocking menu', () => {
  finger('pointerdown', 2, 100);
  finger('pointerdown', 3, 200);
  window.dispatchEvent(new Event('blur'));
  finger('pointerup', 2, 100);
  finger('pointerup', 3, 200);
  expect(tap).not.toHaveBeenCalled();
  useAppStore().menuOpen = true;
  finger('pointerdown', 2, 100);
  finger('pointerdown', 3, 200);
  finger('pointermove', 3, 300);
  expect(camera.zoomFactor).toBe(1.2);
});
it('clamps both directions and uses workshop zoom independently', () => {
  camera.zoomByRatio(100);
  expect(camera.zoomFactor).toBe(2);
  camera.zoomByRatio(0.001);
  expect(camera.zoomFactor).toBe(0.7);
  camera.zoomByRatio(NaN);
  camera.zoomByRatio(-1);
  expect(camera.zoomFactor).toBe(0.7);
  useMachineStore().workshop = { yaw: 0, pitch: 0, zoom: 1 } as ReturnType<
    typeof useMachineStore
  >['workshop'];
  camera.zoomByRatio(0.001);
  expect(useMachineStore().workshop?.zoom).toBe(0.55);
  camera.zoomByRatio(100);
  expect(useMachineStore().workshop?.zoom).toBe(2);
  expect(camera.zoomFactor).toBe(0.7);
});

it('keeps movement and gameplay taps blocked while the inspector backdrop can look around', () => {
  const player = usePlayerStore();
  const rotate = vi.spyOn(player, 'setRotate');
  useMachineStore().openMachine('test', 'replicator_01');
  const menu = { tap: vi.fn(), droneOrbit: vi.fn() };
  const backdrop = new CameraDrag(stick, undefined, undefined, menu);
  try {
    input.setForward({ distance: 45, angle: { degree: 90 } });
    finger('pointerdown', 1, 30);
    finger('pointermove', 1, 80);
    finger('pointerup', 1, 80);
    expect(player.selfPlayer?.move.forward.isMoving).toBe(false);
    expect(rotate).not.toHaveBeenCalled();
    finger('pointerdown', 2, 100, stick);
    finger('pointermove', 2, 130, stick);
    finger('pointermove', 2, 100, stick);
    finger('pointerup', 2, 100, stick);
    expect(rotate).toHaveBeenCalledTimes(2);
    expect(menu.tap).not.toHaveBeenCalled();
    expect(menu.droneOrbit).not.toHaveBeenCalled();
    expect(tap).not.toHaveBeenCalled();
  } finally {
    backdrop.dispose();
  }
});

it('keeps the craft backdrop on the drone and forgets cancelled and disposed gestures', () => {
  const b = useBuildingStore();
  b.worldBuild = { focusId: '' };
  b.isBuildModeActive = true;
  const menu = { tap: vi.fn(), droneOrbit: vi.fn() };
  const backdrop = new CameraDrag(stick, undefined, undefined, menu);
  try {
    finger('pointerdown', 1, 20, stick);
    finger('pointerup', 1, 20, stick);
    expect(menu.tap).toHaveBeenCalledOnce();
    finger('pointerdown', 2, 100, stick);
    finger('pointermove', 2, 140, stick);
    finger('pointercancel', 2, 140, stick);
    finger('pointermove', 2, 180, stick);
    finger('pointerdown', 3, 100, stick);
    window.dispatchEvent(new Event('blur'));
    finger('pointerup', 3, 100, stick);
    useAppStore().mapOpen = true;
    finger('pointerdown', 4, 100, stick);
    finger('pointermove', 4, 120, stick);
    useAppStore().mapOpen = false;
    finger('pointerdown', 5, 100, stick);
  } finally {
    backdrop.dispose();
  }
  finger('pointermove', 5, 120, stick);
  expect(menu.droneOrbit).toHaveBeenCalledTimes(1);
  expect(menu.droneOrbit).toHaveBeenCalledWith(40, 0);
  expect(menu.tap).toHaveBeenCalledOnce();
  expect(usePlayerStore().selfPlayer?.move.rotate.y).toBe(0);
});

it('delegates craft pinches to the drone without zooming the walking camera or dismissing Craft', () => {
  const b = useBuildingStore();
  b.worldBuild = { focusId: '' };
  b.isBuildModeActive = true;
  const controls = { touchDown: vi.fn(), touchMove: vi.fn(() => true), touchUp: vi.fn() };
  const menu = { tap: vi.fn(), droneOrbit: vi.fn(), controls };
  const backdrop = new CameraDrag(stick, undefined, undefined, menu);
  try {
    finger('pointerdown', 1, 50, stick);
    finger('pointerdown', 2, 200, stick);
    finger('pointermove', 2, 270, stick);
    finger('pointerup', 1, 50, stick);
    finger('pointerup', 2, 270, stick);
    expect(controls.touchDown).toHaveBeenCalledTimes(2);
    expect(controls.touchMove).toHaveBeenCalledOnce();
    expect(controls.touchUp.mock.calls).toEqual([[1], [2]]);
    expect(camera.zoomFactor).toBe(1.2);
    expect(menu.tap).not.toHaveBeenCalled();
    expect(menu.droneOrbit).not.toHaveBeenCalled();
  } finally {
    backdrop.dispose();
  }
});

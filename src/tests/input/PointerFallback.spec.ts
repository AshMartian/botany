import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Color3, NullEngine, Scene } from '@babylonjs/core';
import Controller from '@/models/playerSelf/Controller';
import { usePlayerStore } from '@/stores/playerStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useAppStore } from '@/stores/appStore';
import { crosshairService } from '@/services/CrosshairService';

let canvas: HTMLCanvasElement, controller: Controller;
const tap = vi.fn((_key?: string) => true);
const event = (name: string, button = 0, x = 30, target: EventTarget = canvas) => {
  const e = new MouseEvent(name, {
    button,
    clientX: x,
    clientY: 30,
    buttons: name === 'pointerup' ? 0 : [1, 4, 2][button],
    bubbles: true,
    cancelable: true,
  });
  Object.assign(e, { pointerType: 'mouse', pointerId: 2 });
  target.dispatchEvent(e);
};
function click(button: number) {
  event('pointerdown', button);
  event('pointerup', button);
}
beforeEach(() => {
  setActivePinia(createPinia());
  const player = usePlayerStore();
  player.setPlayerId('p');
  player.addPlayer('p', Color3.White());
  canvas = document.createElement('canvas');
  canvas.id = 'canvas';
  document.body.append(canvas);
  globalThis.scene = new Scene(new NullEngine());
  vi.spyOn(crosshairService, 'interact').mockImplementation(tap);
  controller = new Controller();
});
afterEach(() => {
  controller.cleanup();
  globalThis.scene.getEngine().dispose();
  canvas.remove();
  tap.mockClear();
  Reflect.deleteProperty(document, 'pointerLockElement');
  vi.restoreAllMocks();
  vi.useRealTimers();
});
it.each([0, 1, 2])('turns on button %i without capture and never clicks after a drag', (button) => {
  canvas.setPointerCapture = () => {
    throw new DOMException('Denied', 'InvalidStateError');
  };
  event('pointerdown', button);
  event('pointermove', button, 70, window);
  expect(usePlayerStore().selfPlayer?.move.rotate.y).toBeCloseTo(0.16);
  event('pointermove', button, 30);
  event('pointerup', button);
  expect(tap).not.toHaveBeenCalled();
});
it('detects unsupported lock and routes taps to the crosshair and placement actions', () => {
  click(0);
  click(2);
  expect(canvas.dataset.lookMode).toBe('drag');
  useBuildingStore().isPlacing = true;
  useBuildingStore().canPlace = true;
  click(1);
  click(2);
  click(0);
  expect(tap.mock.calls.map((x) => x[0])).toEqual(['F', 'E', 'R', 'X', 'F']);
});
it('does not act through menus, blur, abandoned gestures or an invalid preview', () => {
  useAppStore().menuOpen = true;
  click(0);
  useAppStore().menuOpen = false;
  event('pointerdown');
  window.dispatchEvent(new Event('blur'));
  event('pointerup');
  event('pointerdown');
  event('pointercancel');
  event('pointerup');
  event('pointerdown');
  event('pointerup', 0, 30, window);
  useBuildingStore().isPlacing = true;
  click(0);
  expect(tap).not.toHaveBeenCalled();
});
it('remembers denial without requesting permission on every press', async () => {
  canvas.requestPointerLock = vi
    .fn()
    .mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
  controller.cleanup();
  controller = new Controller();
  click(0);
  await Promise.resolve();
  await Promise.resolve();
  click(0);
  expect(canvas.requestPointerLock).toHaveBeenCalledTimes(1);
  expect(canvas.dataset.lookMode).toBe('drag');
  expect(tap).toHaveBeenCalled();
});
it('handles a silent lock failure and a late success without double-turning', () => {
  vi.useFakeTimers();
  canvas.requestPointerLock = vi.fn();
  controller.cleanup();
  controller = new Controller();
  event('pointerdown');
  vi.advanceTimersByTime(1600);
  expect(canvas.dataset.lookMode).toBe('drag');
  Object.defineProperty(document, 'pointerLockElement', { value: canvas, configurable: true });
  document.dispatchEvent(new Event('pointerlockchange'));
  const e = new MouseEvent('pointermove', { clientX: 180, buttons: 1, bubbles: true });
  Object.assign(e, { pointerType: 'mouse', pointerId: 2, movementX: 10, movementY: 0 });
  const rotate = vi.spyOn(usePlayerStore(), 'setRotate');
  canvas.dispatchEvent(e);
  event('pointerup');
  expect(rotate).toHaveBeenCalledTimes(1);
  expect(rotate).toHaveBeenCalledWith('p', 0, 0.04);
  expect(tap).not.toHaveBeenCalled();
  expect(canvas.dataset.lookMode).toBe('locked');
  Reflect.deleteProperty(document, 'pointerLockElement');
});

it('handles an error event without a promise, keeping the camera usable', () => {
  canvas.requestPointerLock = vi.fn();
  controller.cleanup();
  controller = new Controller();
  event('pointerdown');
  document.dispatchEvent(new Event('pointerlockerror'));
  event('pointermove', 0, 80);
  event('pointerup', 0, 80);
  expect(canvas.dataset.lookMode).toBe('drag');
  expect(usePlayerStore().selfPlayer?.move.rotate.y).toBeCloseTo(0.2);
  expect(tap).not.toHaveBeenCalled();
});
it('does not treat the successful lock gesture or touch as an action', () => {
  canvas.requestPointerLock = vi.fn(() => {
    Object.defineProperty(document, 'pointerLockElement', { value: canvas, configurable: true });
    document.dispatchEvent(new Event('pointerlockchange'));
    return Promise.resolve();
  });
  controller.cleanup();
  controller = new Controller();
  click(0);
  expect(canvas.dataset.lookMode).toBe('locked');
  Reflect.deleteProperty(document, 'pointerLockElement');
  document.dispatchEvent(new Event('pointerlockchange'));
  for (const type of ['pointerdown', 'pointerup'])
    canvas.dispatchEvent(
      Object.assign(new MouseEvent(type, { bubbles: true, button: 0 }), {
        pointerType: 'touch',
        pointerId: 3,
      })
    );
  expect(tap).not.toHaveBeenCalled();
});

it('uses middle and right click to edit a locked preview and leaves primary clicks to placement', () => {
  Object.defineProperty(document, 'pointerLockElement', { value: canvas, configurable: true });
  click(1);
  click(2);
  useBuildingStore().isPlacing = true;
  useBuildingStore().canPlace = true;
  click(0);
  click(1);
  click(2);
  useAppStore().menuOpen = true;
  click(1);
  click(2);
  expect(tap.mock.calls.map((x) => x[0])).toEqual(['R', 'X']);
});

it.each([false, true])(
  'releases mouse-look before cancelling placement (native release first: %s)',
  (nativeFirst) => {
    let locked: Element | null = canvas;
    Object.defineProperty(document, 'pointerLockElement', {
      configurable: true,
      get: () => locked,
    });
    const previous = document.exitPointerLock;
    document.exitPointerLock = vi.fn(() => {
      locked = null;
      document.dispatchEvent(new Event('pointerlockchange'));
    });
    document.dispatchEvent(new Event('pointerlockchange'));
    const buildings = useBuildingStore();
    buildings.isPlacing = true;
    const cancel = vi.spyOn(buildings, 'cancelPlacement');
    try {
      if (nativeFirst) document.exitPointerLock();
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })
      );
      expect(locked).toBeNull();
      expect(cancel).not.toHaveBeenCalled();
      expect(buildings.isPlacing).toBe(true);
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', repeat: true, bubbles: true })
      );
      expect(cancel).not.toHaveBeenCalled();
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })
      );
      expect(cancel).toHaveBeenCalledOnce();
    } finally {
      document.exitPointerLock = previous;
    }
  }
);

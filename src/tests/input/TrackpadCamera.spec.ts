import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { NullEngine, Scene, Color3 } from '@babylonjs/core';
import Controller from '@/models/playerSelf/Controller';
import ControllerJoystick from '@/models/playerSelf/ControllerJoystick';
import { useAppStore } from '@/stores/appStore';
import { usePlayerStore } from '@/stores/playerStore';

let keys: Controller, look: ControllerJoystick, area: HTMLElement;
const tap = vi.fn();
function pointer(type: string, button: number, x: number, target: EventTarget = area) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button,
    buttons: type === 'pointerup' ? 0 : button === 2 ? 2 : 1,
    clientX: x,
    clientY: 50,
  });
  Object.assign(event, { pointerType: 'mouse', pointerId: 1 });
  target.dispatchEvent(event);
}
beforeEach(() => {
  setActivePinia(createPinia());
  useAppStore().isMobile = true;
  const player = usePlayerStore();
  player.setPlayerId('tablet');
  player.addPlayer('tablet', Color3.White());
  globalThis.scene = new Scene(new NullEngine());
  document.body.innerHTML = '<canvas id="canvas"></canvas><div id="look"></div>';
  const found = document.getElementById('look');
  if (!found) throw Error('Expected tablet look surface');
  area = found;
  keys = new Controller();
  look = new ControllerJoystick(area, undefined, tap);
  tap.mockClear();
});
afterEach(() => {
  look.dispose();
  keys.cleanup();
  globalThis.scene.getEngine().dispose();
  document.body.replaceChildren();
});

it('keeps left and right trackpad drags working after WASD, clicks and touch-control changes', () => {
  const rotate = vi.spyOn(usePlayerStore(), 'setRotate');
  for (const button of [0, 2, 0, 2]) {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    useAppStore().touchControls = false;
    pointer('pointerdown', button, 10);
    pointer('pointermove', button, 60);
    pointer('pointerup', button, 60);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
  }
  expect(rotate).toHaveBeenCalledTimes(4);
  expect(rotate.mock.calls.every(([, x, y]) => x === 0 && y === 0.2)).toBe(true);
  expect(tap).not.toHaveBeenCalled();
  pointer('pointerdown', 2, 30);
  pointer('pointerup', 2, 30);
  expect(tap).not.toHaveBeenCalled();
  pointer('pointerdown', 0, 30);
  pointer('pointerup', 0, 30);
  expect(tap).toHaveBeenCalledExactlyOnceWith(30, 50);
});

it('recovers a missing release at a fresh press without a camera jump or world tap', () => {
  const rotate = vi.spyOn(usePlayerStore(), 'setRotate');
  pointer('pointerdown', 0, 10);
  pointer('pointerdown', 2, 250);
  pointer('pointermove', 2, 270);
  pointer('pointerup', 2, 270);
  expect(rotate).toHaveBeenCalledExactlyOnceWith('tablet', 0, 0.08);
  expect(tap).not.toHaveBeenCalled();
});

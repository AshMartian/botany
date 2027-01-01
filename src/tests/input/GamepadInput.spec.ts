import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Color3 } from '@babylonjs/core';
import {
  GamepadInput,
  gamepadUI,
  activateMenu,
  finishGamepadText,
  navigateMenu,
} from '@/services/GamepadInput';
import { usePlayerStore } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { useMachineControlsStore } from '@/stores/machineControlsStore';
import { crosshairService } from '@/services/CrosshairService';
let input: GamepadInput, now: number;
const pad = {
  index: 0,
  connected: true,
  mapping: 'standard',
  buttons: Array.from({ length: 16 }, () => ({ pressed: false })),
  axes: [0, 0, 0, 0],
};
const sample = () => input.sample(pad as unknown as Gamepad, (now += 16));
const tap = (i: number) => {
  pad.buttons[i].pressed = true;
  sample();
  pad.buttons[i].pressed = false;
  sample();
};
beforeEach(() => {
  setActivePinia(createPinia());
  useAppStore().currentPage = 'LevelPage';
  const p = usePlayerStore();
  p.setPlayerId('p');
  p.addPlayer('p', Color3.White());
  input = new GamepadInput();
  now = 0;
  pad.axes.fill(0);
  pad.buttons.forEach((b) => (b.pressed = false));
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  sample();
});
afterEach(() => {
  input.stop();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});
it('moves, looks and jumps; releases on menu entry and disconnect cleanup', () => {
  const rotate = vi.spyOn(usePlayerStore(), 'setRotate');
  pad.axes = [0.5, -1, 0.7, 0];
  pad.buttons[0].pressed = true;
  sample();
  expect(usePlayerStore().selfPlayer?.move.forward).toMatchObject({
    front: true,
    right: true,
    isMoving: true,
  });
  expect(usePlayerStore().selfPlayer?.move.jump).toBe(true);
  expect(rotate).toHaveBeenCalled();
  tap(9);
  expect(useAppStore().menuOpen).toBe(true);
  expect(usePlayerStore().selfPlayer?.move.forward.isMoving).toBe(false);
  expect(usePlayerStore().selfPlayer?.move.jump).toBe(false);
  input.stop();
  expect(useMachineControlsStore().connected).toBe(false);
});
it('does not activate a held button on connect and toggles the pack with View', () => {
  input.stop();
  pad.buttons[8].pressed = true;
  sample();
  sample();
  expect(useInventoryStore().isOpen).toBe(false);
  pad.buttons[8].pressed = false;
  sample();
  tap(8);
  expect(useInventoryStore().isOpen).toBe(true);
  tap(8);
  expect(useInventoryStore().isOpen).toBe(false);
});
it('holds and releases primary actions without requiring a machine target', () => {
  const begin = vi.spyOn(crosshairService, 'beginHold').mockReturnValue(true);
  const end = vi.spyOn(crosshairService, 'endHold');
  pad.buttons[7].pressed = true;
  sample();
  sample();
  expect(begin).toHaveBeenCalledExactlyOnceWith('pad:7', 'F');
  pad.buttons[7].pressed = false;
  sample();
  expect(end).toHaveBeenCalledWith('pad:7');
});
it('browses only the current menu, skips disabled controls and activates once', () => {
  document.body.innerHTML =
    '<button id="outside">World</button><div role="dialog"><button id="one">First</button><button disabled>Skip</button><button id="two">Second</button></div>';
  useAppStore().menuOpen = true;
  const action = vi.fn();
  document.getElementById('two')!.onclick = action;
  navigateMenu('Down');
  expect(document.activeElement?.id).toBe('one');
  tap(13);
  expect(document.activeElement?.id).toBe('two');
  tap(0);
  expect(action).toHaveBeenCalledTimes(1);
  tap(13);
  expect(document.activeElement?.id).toBe('one');
});
it('adjusts a range without firing gameplay and edits or cancels text', () => {
  document.body.innerHTML =
    '<div role="dialog"><input id="range" type="range" min="0" max="10" value="3"><input id="text" value="Colony"></div>';
  const range = document.getElementById('range') as HTMLInputElement;
  const change = vi.fn();
  range.onchange = change;
  range.focus();
  navigateMenu('Right');
  expect(range.value).toBe('4');
  expect(change).toHaveBeenCalledTimes(1);
  const text = document.getElementById('text') as HTMLInputElement;
  text.focus();
  activateMenu();
  gamepadUI.draft = 'Mars';
  finishGamepadText(false);
  expect(text.value).toBe('Colony');
  activateMenu();
  gamepadUI.draft = 'Mars';
  finishGamepadText(true);
  expect(text.value).toBe('Mars');
  expect(document.activeElement).toBe(text);
});
it('keeps a configured console button as the close action', () => {
  useMachineStore().isOpen = true;
  const escape = vi.fn((e: Event) => e.preventDefault());
  document.body.addEventListener('keydown', escape, { once: true });
  tap(7);
  expect(escape).toHaveBeenCalledTimes(1);
});

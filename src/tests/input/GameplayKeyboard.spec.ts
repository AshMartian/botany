import { gamepadUI } from '@/services/GamepadState';
import GlobalMap from '@/models/terrain/GlobalMap';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Color3, NullEngine, Scene } from '@babylonjs/core';
import Controller from '@/models/playerSelf/Controller';
import { usePlayerStore } from '@/stores/playerStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useAppStore } from '@/stores/appStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { crosshairService } from '@/services/CrosshairService';

let controller: Controller,
  canvas: HTMLCanvasElement,
  button: HTMLButtonElement,
  field: HTMLInputElement;
const press = (code: string, target: EventTarget = document.body, init: KeyboardEventInit = {}) =>
  target.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code, ...init })
  );
const release = (code: string, target: EventTarget = document.body) =>
  target.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, code }));
const state = () => {
  const player = usePlayerStore().selfPlayer;
  if (!player) throw new Error('Expected a local player');
  return player.move;
};

beforeEach(async () => {
  setActivePinia(createPinia());
  useAppStore().isMobile = true;
  const player = usePlayerStore();
  player.setPlayerId('p');
  player.addPlayer('p', Color3.White());
  canvas = document.createElement('canvas');
  canvas.id = 'canvas';
  button = document.createElement('button');
  button.className = 'touch-interact';
  field = document.createElement('input');
  document.body.append(canvas, button, field);
  globalThis.scene = new Scene(new NullEngine());
  controller = new Controller();
  await crosshairService.init();
});
afterEach(() => {
  crosshairService.dispose();
  controller.cleanup();
  globalThis.scene.getEngine().dispose();
  canvas.remove();
  button.remove();
  field.remove();
  vi.restoreAllMocks();
});

it('walks, sprints, jumps and selects a slot without canvas focus', () => {
  press('', document.body, { key: 'w' });
  press('ShiftLeft', button);
  expect(state().forward).toMatchObject({ front: true, sprint: true, isMoving: true });
  expect(press('Space')).toBe(false);
  expect(state().jump).toBe(true);
  press('Unidentified', button, { key: '4' });
  expect(useInventoryStore().activeHotbarSlot).toBe(3);
  useAppStore().setMenuOpen(true);
  release('KeyW', field);
  release('ShiftLeft', canvas);
  release('Space', button);
  expect(state().forward).toMatchObject({ front: false, sprint: false, isMoving: false });
  expect(state().jump).toBe(false);
});

it('dispatches each canvas or HUD shortcut once, even with held keys', () => {
  const inventory = useInventoryStore();
  const build = vi.spyOn(useBuildingStore(), 'openConstruction').mockReturnValue(undefined);
  press('KeyB', canvas);
  press('KeyB', canvas, { repeat: true });
  expect(build).toHaveBeenCalledTimes(1);
  press('KeyI', button);
  expect(inventory.isOpen).toBe(true);
  press('KeyW');
  expect(state().forward.isMoving).toBe(false);
  press('KeyI');
  expect(inventory.isOpen).toBe(false);
});

it('starts and ends a shovel stroke when focus moves between a touch action and an input', () => {
  const onInteract = vi.fn(),
    endStroke = vi.fn();
  useInventoryStore().items.push({
    id: 'shovel',
    stackId: 'shovel-1',
    name: 'Shovel',
    iconPath: '',
    quantity: 1,
    maxStackSize: 1,
    stackable: false,
    position: { type: 'hotbar', index: 0 },
  });
  usePlayerStore().setInteraction('Dig', 'F', 1);
  crosshairService.registerInteractionHandler({
    canInteract: () => true,
    getInteractionText: () => ['Dig', 'F', 1],
    onInteract,
    endStroke,
  });
  press('', button, { key: 'f' });
  expect(onInteract).toHaveBeenCalledTimes(1);
  expect(endStroke).not.toHaveBeenCalled();
  release('KeyF', field);
  expect(endStroke).toHaveBeenCalledTimes(1);
});

it('respects editable fields, browser shortcuts, composing text and menus', () => {
  const interact = vi.spyOn(crosshairService, 'interact');
  for (const code of ['KeyW', 'KeyI', 'KeyF']) {
    press(code, field);
    press(code, document.body, { metaKey: true });
    press(code, document.body, { isComposing: true });
    useAppStore().setMenuOpen(true);
    press(code);
    useAppStore().setMenuOpen(false);
  }
  expect(state().forward.isMoving).toBe(false);
  expect(useInventoryStore().isOpen).toBe(false);
  expect(interact).not.toHaveBeenCalled();
});

it('releases movement on blur and detaches on cleanup', () => {
  press('KeyD', canvas);
  expect(state().forward.right).toBe(true);
  window.dispatchEvent(new Event('blur'));
  expect(state().forward.right).toBe(false);
  controller.cleanup();
  press('KeyD');
  expect(state().forward.right).toBe(false);
});

it('handles key-only atlas shortcuts and ignores text fields', () => {
  const map = new GlobalMap();
  try {
    press('', field, { key: 'm' });
    expect(useAppStore().mapOpen).toBe(false);
    press('', button, { key: 'm' });
    expect(useAppStore().mapOpen).toBe(true);
    press('', document.body, { key: 'Escape' });
    expect(useAppStore().mapOpen).toBe(false);
  } finally {
    map.dispose();
  }
});

it('blocks physical gameplay while the controller keyboard or pointer owns the field', () => {
  const action = vi.spyOn(crosshairService, 'pressKey');
  for (const mode of ['editing', 'pointer']) {
    if (mode === 'editing') gamepadUI.editing = field;
    else gamepadUI.pointer = true;
    press('KeyW', button);
    press('KeyF', button);
    press('Space', document.body);
    expect(state().forward.isMoving).toBe(false);
    expect(state().jump).toBe(false);
    expect(action).not.toHaveBeenCalled();
    gamepadUI.editing = null;
    gamepadUI.pointer = false;
  }
});

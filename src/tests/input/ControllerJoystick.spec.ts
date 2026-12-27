import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Color3 } from '@babylonjs/core';
import { usePlayerStore } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
import ControllerJoystick from '@/models/playerSelf/ControllerJoystick';

let controller: ControllerJoystick;
describe('touch movement safety', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    document.body.innerHTML = '<div id="controller"><div id="controller_look"></div></div>';
    const player = usePlayerStore();
    player.setPlayerId('touch');
    player.addPlayer('touch', Color3.White());
    controller = new ControllerJoystick();
  });
  afterEach(() => {
    controller.dispose();
  });
  it('keeps small stick drift inside the dead zone', () => {
    controller.setForward({ distance: 3, angle: { degree: 90 } });
    expect(usePlayerStore().selfPlayer?.move.forward.front).toBe(false);
    expect(usePlayerStore().selfPlayer?.move.forward.isMoving).toBe(false);
  });
  it('uses a light push to walk and a larger push to run', () => {
    controller.setForward({ distance: 18, angle: { degree: 90 } });
    expect(usePlayerStore().selfPlayer?.move.forward).toMatchObject({ walk: true, sprint: false });
    controller.setForward({ distance: 34, angle: { degree: 90 } });
    expect(usePlayerStore().selfPlayer?.move.forward).toMatchObject({ walk: false, sprint: false });
  });
  it('releases sprint as soon as the joystick is released', () => {
    controller.setForward({ distance: 50, angle: { degree: 90 } });
    expect(usePlayerStore().selfPlayer?.move.forward.sprint).toBe(true);
    controller.moveEnd();
    expect(usePlayerStore().selfPlayer?.move.forward.sprint).toBe(false);
    expect(usePlayerStore().selfPlayer?.move.forward.isMoving).toBe(false);
  });
  it('blocks movement commands while the atlas is open', () => {
    useAppStore().setMapOpen(true);
    controller.setForward({ distance: 50, angle: { degree: 90 } });
    expect(usePlayerStore().selfPlayer?.move.forward.isMoving).toBe(false);
  });
});

it('releases held movement and jump when the app loses focus', () => {
  setActivePinia(createPinia());
  const player = usePlayerStore();
  player.setPlayerId('blur');
  player.addPlayer('blur', Color3.White());
  const input = new ControllerJoystick(null);
  try {
    input.setForward({ distance: 50, angle: { degree: 90 } });
    input.jump(true);
    window.dispatchEvent(new Event('blur'));
    expect(player.selfPlayer?.move.forward.isMoving).toBe(false);
    expect(player.selfPlayer?.move.jump).toBe(false);
  } finally {
    input.dispose();
  }
});
it('does not retain camera gesture listeners after disposal', () => {
  setActivePinia(createPinia());
  const player = usePlayerStore();
  player.setPlayerId('look');
  player.addPlayer('look', Color3.White());
  const area = document.createElement('div');
  const input = new ControllerJoystick(area);
  function gesture(name: string, x: number) {
    const event = new Event(name);
    Object.assign(event, { pointerId: 7, pointerType: 'touch', clientX: x, clientY: 50 });
    area.dispatchEvent(event);
  }
  gesture('pointerdown', 50);
  gesture('pointermove', 80);
  expect(player.selfPlayer?.move.rotate.y).toBeCloseTo(0.12);
  input.dispose();
  const rotation = player.selfPlayer?.move.rotate.y;
  gesture('pointerdown', 50);
  gesture('pointermove', 110);
  expect(player.selfPlayer?.move.rotate.y).toBe(rotation);
});

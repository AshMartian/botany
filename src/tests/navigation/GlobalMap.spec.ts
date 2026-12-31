import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import GlobalMap from '@/models/terrain/GlobalMap';
import { useAppStore } from '@/stores/appStore';

let map: GlobalMap;
describe('shared atlas entry point', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    map = new GlobalMap();
  });
  afterEach(() => {
    map.dispose();
  });
  it('uses the same state for HUD opening, M and Escape', async () => {
    await map.open();
    expect(useAppStore().mapOpen).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
    expect(useAppStore().mapOpen).toBe(false);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM' }));
    expect(useAppStore().mapOpen).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM', repeat: true }));
    expect(useAppStore().mapOpen).toBe(true);
  });
  it('does not turn typed M into a navigation command', () => {
    const input = document.createElement('input');
    document.body.append(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM', bubbles: true }));
    expect(useAppStore().mapOpen).toBe(false);
    input.remove();
  });
  it('removes the keyboard listener when its game is disposed', () => {
    map.dispose();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM' }));
    expect(useAppStore().mapOpen).toBe(false);
  });
});

it('opening diagnostics releases held movement and blocks new joystick commands', async () => {
  setActivePinia(createPinia());
  const { usePlayerStore } = await import('@/stores/playerStore');
  const { usePerformanceStore } = await import('@/stores/performanceStore');
  const { default: ControllerJoystick } = await import('@/models/playerSelf/ControllerJoystick');
  const { Color3 } = await import('@babylonjs/core');
  const players = usePlayerStore();
  players.setPlayerId('diagnostics');
  players.addPlayer('diagnostics', Color3.White());
  const input = new ControllerJoystick(null);
  const navigation = new GlobalMap();
  try {
    input.setForward({ distance: 50, angle: { degree: 90 } });
    input.jump(true);
    expect(players.selfPlayer?.move.forward.isMoving).toBe(true);
    usePerformanceStore().panelOpen = true;
    expect(players.selfPlayer?.move.forward.isMoving).toBe(false);
    expect(players.selfPlayer?.move.jump).toBe(false);
    input.setForward({ distance: 50, angle: { degree: 90 } });
    expect(players.selfPlayer?.move.forward.isMoving).toBe(false);
  } finally {
    input.dispose();
    navigation.dispose();
  }
});

it('keeps atlas shortcuts inactive during an arrival or shuttle flight', () => {
  setActivePinia(createPinia());
  const map = new GlobalMap();
  useAppStore().cinematicActive = true;
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyM' }));
  expect(useAppStore().mapOpen).toBe(false);
  map.dispose();
});

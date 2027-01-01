import '@/stores/terrainStore';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, cleanup, fireEvent } from '@testing-library/vue';
import { nextTick } from 'vue';
import FlightHud from '@/views/gui/FlightHud.vue';
import { useStarshipStore } from '@/stores/starshipStore';
import { useAppStore } from '@/stores/appStore';
const service = vi.hoisted(() => ({
  setInput: vi.fn(),
  setThrottle: vi.fn(),
  setSas: vi.fn(),
  setAutopilot: vi.fn(),
  quote: vi.fn(() => null),
}));
vi.mock('@/services/PersonalStarship', () => ({ getPersonalStarship: () => service }));
beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  Object.assign(useAppStore(), { isMobile: true, touchControls: true, mapOpen: false });
  Object.assign(useStarshipStore(), {
    piloting: true,
    mode: 'manual',
    landed: false,
    flightEnvironment: null,
    flight: {
      position: { x: 0, y: 100, z: 0 },
      velocity: { x: 0, y: 0, z: 0 },
      pitch: 0,
      yaw: 0,
      roll: 0,
      fuel: 0.3,
      throttle: 0,
    },
    altitude: -0.01,
  });
});
afterEach(cleanup);
it('replaces pitch/yaw pads with one thumb stick while retaining independent roll and throttle', async () => {
  const v = render(FlightHud);
  expect(v.getByRole('group', { name: 'Pitch and yaw joystick' })).toBeTruthy();
  expect(v.queryByRole('button', { name: 'Pitch forward' })).toBeNull();
  expect(v.queryByRole('button', { name: 'Yaw right' })).toBeNull();
  expect(v.getByRole('button', { name: 'Roll right' })).toBeTruthy();
  await fireEvent.input(v.getByRole('slider', { name: 'Engine throttle' }), {
    target: { value: '45' },
  });
  expect(service.setThrottle).toHaveBeenCalledWith(0.45);
  expect(v.container.textContent).not.toContain('-0');
});
it('hides the stick on autopilot, neutralizes controls and leaves the readable navball', async () => {
  const v = render(FlightHud);
  useStarshipStore().mode = 'autopilot';
  await nextTick();
  expect(v.queryByRole('group', { name: 'Pitch and yaw joystick' })).toBeNull();
  expect(v.getByRole('img', { name: /Heading/ })).toBeTruthy();
  expect(service.setInput).toHaveBeenCalledWith({ pitch: 0, yaw: 0, roll: 0 });
});
it('neutralizes on atlas opening and does not add a touch joystick to desktop', async () => {
  const v = render(FlightHud);
  useAppStore().mapOpen = true;
  await nextTick();
  expect(v.queryByRole('group', { name: 'Pitch and yaw joystick' })).toBeNull();
  expect(service.setInput).toHaveBeenCalledWith({ pitch: 0, yaw: 0, roll: 0 });
  useAppStore().mapOpen = false;
  useAppStore().isMobile = false;
  await nextTick();
  expect(v.queryByRole('group', { name: 'Pitch and yaw joystick' })).toBeNull();
});

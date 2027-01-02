import { render } from '@testing-library/vue';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { afterEach, beforeEach, expect, it } from 'vitest';
import InputBindingHint from '@/views/gui/InputBindingHint.vue';
import ActionBindingHint from '@/views/gui/ActionBindingHint.vue';
import GamepadOverlay from '@/views/gui/GamepadOverlay.vue';
import { gamepadUI } from '@/services/GamepadState';
import { useMachineControlsStore } from '@/stores/machineControlsStore';
import { useMachineStore } from '@/stores/machineStore';
import { useAppStore } from '@/stores/appStore';
import { useBuildingStore } from '@/stores/buildingStore';
beforeEach(() => {
  setActivePinia(createPinia());
  useAppStore().currentPage = 'LevelPage';
  gamepadUI.pointer = false;
  gamepadUI.opener = null;
  gamepadUI.active = false;
  gamepadUI.family = 'xbox';
  gamepadUI.editing = null;
});
afterEach(() => {
  gamepadUI.pointer = false;
  gamepadUI.opener = null;
  gamepadUI.active = false;
  gamepadUI.family = 'xbox';
  gamepadUI.editing = null;
});

it('advertises RT only for the owned world menu, with A for text entry and placement', async () => {
  gamepadUI.active = true;
  useMachineControlsStore().bindings.pad.F = 'A';
  const buildings = useBuildingStore();
  buildings.enterWorldBuild('connection');
  const view = render(ActionBindingHint);
  expect(view.container.querySelector('[data-button=A]')).not.toBeNull();
  gamepadUI.opener = { menu: buildings.worldBuild!, pad: 0 };
  await nextTick();
  expect(view.container.querySelector('[data-button=RT]')).not.toBeNull();
  gamepadUI.editing = document.createElement('input');
  await nextTick();
  expect(view.container.querySelector('[data-button=A]')).not.toBeNull();
  gamepadUI.editing = null;
  buildings.isPlacing = true;
  await nextTick();
  expect(view.container.querySelector('[data-button=A]')).not.toBeNull();
});
it('changes from keyboard to the active controller family without changing the button name', async () => {
  const view = render(InputBindingHint, { props: { keyboard: 'Enter', gamepad: 'A' } });
  expect(view.container.querySelector('[data-label=Enter]')).not.toBeNull();
  expect(view.container.querySelector('kbd')?.getAttribute('data-key')).toBe('↵');
  gamepadUI.active = true;
  await nextTick();
  expect(view.container.querySelector('[data-label=A]')).not.toBeNull();
  gamepadUI.family = 'playstation';
  await nextTick();
  expect(view.container.querySelector('[data-label=Cross] svg')).not.toBeNull();
  expect(view.container.textContent).toBe('');
  expect(view.container.querySelector('.input-binding-hint')?.getAttribute('aria-hidden')).toBe(
    'true'
  );
});
it('uses the saved machine mapping and updates after a remap', async () => {
  const controls = useMachineControlsStore();
  controls.bindings = { key: { F: 'J', E: 'E', Power: 'Q' }, pad: { F: 'Y', E: 'X', Power: 'RT' } };
  const view = render(ActionBindingHint, { props: { action: 'F' } });
  expect(view.container.querySelector('[data-button=J]')).not.toBeNull();
  gamepadUI.active = true;
  gamepadUI.family = 'playstation';
  await nextTick();
  expect(view.container.querySelector('[data-label=Triangle]')).not.toBeNull();
  controls.bindings.pad.F = 'RT';
  await nextTick();
  expect(view.container.querySelector('[data-label=R2]')).not.toBeNull();
});
it('can explicitly render controller artwork for settings and help', () => {
  const view = render(InputBindingHint, {
    props: { device: 'gamepad', family: 'playstation', gamepad: 'X', decorative: false },
  });
  expect(view.getByRole('img', { name: 'Square button' }).getAttribute('data-button')).toBe('X');
});
it('advertises the alternate select button when A is mapped to closing the console', async () => {
  gamepadUI.active = true;
  useMachineStore().isOpen = true;
  useMachineControlsStore().bindings.pad.F = 'A';
  const view = render(ActionBindingHint);
  expect(view.container.querySelector('[data-button=RT]')).not.toBeNull();
  useMachineStore().isOpen = false;
  await nextTick();
  expect(view.container.querySelector('[data-button=A]')).not.toBeNull();
  useMachineStore().isOpen = true;
  gamepadUI.editing = document.createElement('input');
  await nextTick();
  expect(view.container.querySelector('[data-button=A]')).not.toBeNull();
});

it('draws the physical D-pad direction with an accessible standalone label', () => {
  const view = render(InputBindingHint, {
    props: { device: 'gamepad', gamepad: 'Right', decorative: false },
  });
  expect(
    view.getByRole('img', { name: 'Right button' }).querySelector('svg[data-dpad=Right]')
  ).not.toBeNull();
  expect(view.container.querySelector('path[transform]')?.getAttribute('transform')).toBe(
    'rotate(90 12 12)'
  );
});

it('uses owned-world selection in the mission and pointer shortcut footer', async () => {
  gamepadUI.active = true;
  const buildings = useBuildingStore();
  buildings.enterWorldBuild('connection');
  gamepadUI.opener = { menu: buildings.worldBuild!, pad: 0 };
  useAppStore().menuOpen = true;
  const view = render(GamepadOverlay);
  const hints = view.getByLabelText('Controller shortcuts');
  expect(hints.querySelector('[data-button=RT]')).not.toBeNull();
  expect(hints.querySelector('[data-button=A]')).toBeNull();
  gamepadUI.pointer = true;
  gamepadUI.family = 'playstation';
  await nextTick();
  expect(hints.querySelector('[data-label=R2]')).not.toBeNull();
  expect(hints.querySelector('[data-label=L2]')).not.toBeNull();
});
it('does not advertise a separate Back action when B is the console close binding', () => {
  gamepadUI.active = true;
  useMachineStore().isOpen = true;
  useMachineControlsStore().bindings.pad.F = 'B';
  const view = render(GamepadOverlay);
  const hints = view.getByLabelText('Controller shortcuts');
  expect(hints.querySelectorAll('[data-button=B]')).toHaveLength(1);
  expect(hints.textContent).toContain('Close console');
  expect(hints.textContent).not.toContain('Back');
});

it('does not advertise LT drag when that button owns dismissal', async () => {
  const buildings = useBuildingStore();
  buildings.enterWorldBuild('connection');
  gamepadUI.opener = { menu: buildings.worldBuild!, pad: 6 };
  gamepadUI.active = true;
  gamepadUI.pointer = true;
  useAppStore().menuOpen = true;
  const view = render(GamepadOverlay);
  const hints = view.getByLabelText('Controller shortcuts');
  expect(hints.querySelector('[data-button=LT]')).toBeNull();
  expect(hints.textContent).not.toContain('Drag');
  gamepadUI.opener = { menu: buildings.worldBuild!, pad: 7 };
  await nextTick();
  expect(hints.querySelector('[data-button=LT]')).not.toBeNull();
  expect(hints.textContent).toContain('Drag');
});
it('shows only Back when the console close binding is off', () => {
  gamepadUI.active = true;
  useMachineStore().isOpen = true;
  useMachineControlsStore().bindings.pad.F = '';
  const view = render(GamepadOverlay);
  const hints = view.getByLabelText('Controller shortcuts');
  expect(hints.querySelectorAll('[data-button=B]')).toHaveLength(1);
  expect(hints.textContent).toContain('Back');
  expect(hints.textContent).not.toContain('Close console');
});

import { render, cleanup } from '@testing-library/vue';
import { nextTick } from 'vue';
import { afterEach, expect, it, vi } from 'vitest';
import { gamepadUI } from '@/services/GamepadState';
import FocusedActionHint from '@/views/gui/FocusedActionHint.vue';

vi.mock('@/services/GamepadInput', () => ({ gamepadMenuActive: () => true }));
vi.mock('@/views/gui/ActionBindingHint.vue', () => ({
  default: { props: ['keyboard'], template: '<span :data-key="keyboard" />' },
}));

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  gamepadUI.active = false;
  gamepadUI.pointer = false;
  vi.restoreAllMocks();
});

it('shows focused activation rather than option-command shortcut metadata', async () => {
  let frame: FrameRequestCallback = () => {};
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frame = callback;
    return 1;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  gamepadUI.active = true;
  gamepadUI.pointer = false;
  const picker = document.createElement('button');
  picker.setAttribute('role', 'combobox');
  picker.setAttribute('aria-keyshortcuts', 'E F Q');
  vi.spyOn(picker, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 40, 120, 44));
  vi.spyOn(document, 'createRange').mockReturnValue({
    selectNodeContents() {},
    getBoundingClientRect: () => new DOMRect(20, 40, 80, 44),
  } as unknown as Range);
  document.body.append(picker);
  picker.focus();
  const view = render(FocusedActionHint);
  frame(0);
  await nextTick();
  expect(view.container.querySelector('[data-key=Enter]')).not.toBeNull();
  picker.setAttribute('data-gamepad-hold', '');
  frame(16);
  await nextTick();
  expect(view.container.querySelector('[data-key=Space]')).not.toBeNull();
});

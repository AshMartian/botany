import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { trackTouchControls } from '@/models/playerSelf/TouchControls';

const show = vi.fn();
let stop: () => void;
function pointer(type: string, pointerType: string, pointerId = 1) {
  const event = new Event(type);
  Object.assign(event, { pointerType, pointerId, movementX: 1 });
  window.dispatchEvent(event);
}
beforeEach(() => {
  show.mockClear();
  stop = trackTouchControls(show);
});
afterEach(() => stop());

it('responds to key-only tablet events, touch, trackpad movement, stylus and scrolling', () => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w' }));
  pointer('pointerdown', 'touch');
  pointer('pointerup', 'touch');
  window.dispatchEvent(new MouseEvent('mousemove'));
  pointer('pointermove', 'mouse');
  pointer('pointerdown', 'pen');
  pointer('pointerup', 'pen');
  window.dispatchEvent(new WheelEvent('wheel', { deltaY: 10 }));
  expect(show.mock.calls.flat()).toEqual([false, true, false, true, false]);
});

it('keeps controls available during multi-touch and forgets lost contacts on blur', () => {
  pointer('pointerdown', 'touch', 1);
  pointer('pointerdown', 'touch', 2);
  pointer('pointercancel', 'touch', 2);
  pointer('pointermove', 'mouse', 3);
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
  expect(show).not.toHaveBeenCalledWith(false);
  window.dispatchEvent(new Event('blur'));
  pointer('pointerdown', 'mouse', 3);
  expect(show).toHaveBeenLastCalledWith(false);
});

it('ignores forms, system shortcuts, pinch, repeated keys and input after disposal', () => {
  const field = document.createElement('input');
  document.body.append(field);
  field.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', bubbles: true }));
  field.remove();
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', metaKey: true }));
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', repeat: true }));
  window.dispatchEvent(new WheelEvent('wheel', { deltaY: 2, ctrlKey: true }));
  stop();
  pointer('pointermove', 'mouse');
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
  expect(show).not.toHaveBeenCalled();
});

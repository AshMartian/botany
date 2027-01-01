import { afterEach, expect, it, vi } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/vue';
import Stick from '@/views/gui/FlightAttitudeStick.vue';
import { flightStickInput } from '@/models/starship/FlightStick';
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function fixture() {
  const input = vi.fn(),
    view = render(Stick, { props: { onInput: input } }),
    el = view.getByRole('group', { name: 'Pitch and yaw joystick' });
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100));
  Object.assign(el, { setPointerCapture: vi.fn(), releasePointerCapture: vi.fn() });
  return { ...view, input, el };
}
function pointer(el: HTMLElement, type: string, id: number, x: number, y: number) {
  const e = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX: x,
    clientY: y,
  });
  Object.defineProperty(e, 'pointerId', { value: id });
  el.dispatchEvent(e);
}
it('uses a radial deadzone and bounds diagonal control amplitude', () => {
  expect(flightStickInput(1, 1, 50)).toEqual({ pitch: 0, yaw: 0 });
  const diagonal = flightStickInput(100, -100, 50);
  expect(Math.hypot(diagonal.pitch, diagonal.yaw)).toBeCloseTo(1);
  expect(diagonal.pitch).toBeGreaterThan(0);
  expect(diagonal.yaw).toBeGreaterThan(0);
  expect(flightStickInput(0, -25, 50).pitch).toBeGreaterThan(0.3);
  expect(flightStickInput(0, -25, 50).pitch).toBeLessThan(0.6);
});
it('captures the thumb pointer and ignores a second pointer until the first releases', () => {
  const { el, input } = fixture();
  pointer(el, 'pointerdown', 1, 50, 50);
  pointer(el, 'pointermove', 1, 80, 20);
  const held = input.mock.lastCall?.[0];
  expect(held.pitch).toBeGreaterThan(0);
  expect(held.yaw).toBeGreaterThan(0);
  expect(el.setPointerCapture).toHaveBeenCalledWith(1);
  pointer(el, 'pointerdown', 2, 0, 100);
  pointer(el, 'pointermove', 2, 0, 100);
  pointer(el, 'pointerup', 2, 0, 100);
  expect(input.mock.lastCall?.[0]).toEqual(held);
  pointer(el, 'pointerup', 1, 80, 20);
  expect(input.mock.lastCall?.[0]).toEqual({ pitch: 0, yaw: 0 });
});
it.each(['pointercancel', 'lostpointercapture'])('returns both axes to neutral on %s', (type) => {
  const { el, input } = fixture();
  pointer(el, 'pointerdown', 1, 100, 0);
  pointer(el, type, 1, 100, 0);
  expect(input.mock.lastCall?.[0]).toEqual({ pitch: 0, yaw: 0 });
});
it('neutralizes on browser blur, disable, map-equivalent active=false and unmount', async () => {
  const v = fixture();
  pointer(v.el, 'pointerdown', 1, 100, 0);
  window.dispatchEvent(new Event('blur'));
  expect(v.input.mock.lastCall?.[0]).toEqual({ pitch: 0, yaw: 0 });
  pointer(v.el, 'pointerdown', 2, 100, 0);
  await v.rerender({ active: false });
  expect(v.input.mock.lastCall?.[0]).toEqual({ pitch: 0, yaw: 0 });
  pointer(v.el, 'pointerdown', 3, 100, 0);
  expect(v.input.mock.lastCall?.[0]).toEqual({ pitch: 0, yaw: 0 });
  await v.rerender({ active: true, disabled: true });
  pointer(v.el, 'pointerdown', 4, 100, 0);
  expect(v.input.mock.lastCall?.[0]).toEqual({ pitch: 0, yaw: 0 });
  await v.rerender({ active: true, disabled: false });
  pointer(v.el, 'pointerdown', 5, 100, 0);
  v.unmount();
  expect(v.input.mock.lastCall?.[0]).toEqual({ pitch: 0, yaw: 0 });
});
it('supports focused arrow control and neutralizes on key release', async () => {
  const { el, input } = fixture();
  await fireEvent.keyDown(el, { key: 'ArrowUp' });
  expect(input.mock.lastCall?.[0]).toEqual({ pitch: 1, yaw: 0 });
  await fireEvent.keyUp(el, { key: 'ArrowUp' });
  expect(input.mock.lastCall?.[0]).toEqual({ pitch: 0, yaw: 0 });
});

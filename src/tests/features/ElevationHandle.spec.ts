import { fireEvent, render, waitFor } from '@testing-library/vue';
import { expect, it, vi } from 'vitest';
import ElevationHandle from '@/views/gui/ElevationHandle.vue';
const updates = vi.hoisted(() => vi.fn());
vi.mock('@/services/ElevationGizmo', () => ({
  createElevationGizmo: (_scene: unknown, project: (p: unknown[]) => void) => ({
    update: (...args: unknown[]) => {
      updates(...args);
      project([
        { direction: 1, x: 100, y: 100 },
        { direction: -1, x: 100, y: 180 },
      ]);
    },
    dispose: vi.fn(),
  }),
}));
vi.mock('@/services/ControlPointer', () => ({ captureControlPointer: vi.fn() }));
function pointer(el: Element, name: string, y: number) {
  const e = new Event(name, { bubbles: true, cancelable: true });
  Object.assign(e, {
    pointerId: 1,
    clientY: y,
    isPrimary: true,
    button: 0,
    altKey: true,
    shiftKey: false,
  });
  el.dispatchEvent(e);
}
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    disconnect() {}
  }
);
it('uses one tenth per tap, continuous vertical drag, and cancels without committing anything', async () => {
  const ui = render(ElevationHandle, {
    props: { anchor: { position: { x: 0, y: 0, z: 0 } }, value: 2, label: 'pipe bend' },
  });
  const up = ui.getByRole('button', { name: 'Raise pipe bend' });
  pointer(up, 'pointerdown', 100);
  pointer(up, 'pointerup', 100);
  expect(ui.emitted().change).toEqual([[2.1, false]]);
  pointer(up, 'pointerdown', 100);
  pointer(up, 'pointermove', 64);
  expect(ui.emitted().change.at(-1)).toEqual([2.3, false]);
  const command = new KeyboardEvent('keydown', {
    key: 'f',
    code: 'KeyF',
    bubbles: true,
    cancelable: true,
  });
  window.dispatchEvent(command);
  expect(command.defaultPrevented).toBe(true);
  expect(ui.emitted().change.at(-1)).toEqual([2.3, false]);
  await fireEvent.keyDown(window, { key: 'Escape' });
  expect(ui.emitted().cancel).toHaveLength(1);
  expect(ui.emitted().change.at(-1)).toEqual([2, false]);
  pointer(up, 'pointerup', 64);
  expect(ui.emitted().change.at(-1)).toEqual([2, false]);
  await fireEvent.click(ui.getByRole('button', { name: 'Lower pipe bend' }), { detail: 0 });
  expect(ui.emitted().change.at(-1)).toEqual([1.9, false]);
  expect(ui.emitted().save).toBeUndefined();
  ui.unmount();
});

it('keeps unselected route bends available as their projected positions move', async () => {
  const pin = document.createElement('button');
  pin.className = 'pin handle';
  let left = 140;
  pin.getBoundingClientRect = () => new DOMRect(left, 80, 44, 44);
  document.body.append(pin);
  const ui = render(ElevationHandle, {
    props: { anchor: { position: { x: 0, y: 0, z: 0 } }, value: 2, label: 'pipe bend' },
  });
  try {
    await waitFor(() =>
      expect(updates.mock.calls.at(-1)?.[4]).toContainEqual({
        left: 140,
        right: 184,
        top: 80,
        bottom: 124,
      })
    );
    left = 220;
    pin.style.left = '220px';
    await waitFor(() =>
      expect(updates.mock.calls.at(-1)?.[4]).toContainEqual({
        left: 220,
        right: 264,
        top: 80,
        bottom: 124,
      })
    );
  } finally {
    ui.unmount();
    pin.remove();
  }
});

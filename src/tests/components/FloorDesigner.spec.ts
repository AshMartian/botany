import { cleanup, fireEvent, render } from '@testing-library/vue';
import { afterEach, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { createPinia } from 'pinia';
import FloorDesigner from '@/views/gui/FloorDesigner.vue';

afterEach(cleanup);

function designer() {
  const view = render(FloorDesigner, {
    global: { plugins: [createPinia()] },
    props: { busy: false, error: '', placed: false },
  });
  const bays = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-bay]'));
  const names = (i: number, n: number) =>
    bays.slice(i, i + n).map((b) => b.getAttribute('aria-label')?.split(' · ')[1]);
  const click = (name: string | RegExp) => fireEvent.click(view.getByRole('button', { name }));
  // Simulate a quick swipe where the platform reports only the ends of a stroke.
  async function drag(first: number, last: number) {
    const grid = bays[0].parentElement;
    if (!grid) throw Error('Expected a floor grid');
    Object.defineProperty(grid, 'setPointerCapture', { value: vi.fn(), configurable: true });
    const previous = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: (x: number) => bays[x],
    });
    try {
      for (const [type, clientX] of [
        ['pointerdown', first],
        ['pointermove', last],
        ['lostpointercapture', last],
      ] as const) {
        const event = new MouseEvent(type, { bubbles: true, clientX });
        grid.dispatchEvent(Object.assign(event, { isPrimary: true, pointerId: 1 }));
      }
      await nextTick();
    } finally {
      if (previous) Object.defineProperty(document, 'elementFromPoint', previous);
      else Reflect.deleteProperty(document, 'elementFromPoint');
    }
  }
  return { click, names, drag, view };
}

it('connects a fast swipe across the floor and undoes the entire row at once', async () => {
  const { click, names, drag, view } = designer();
  await click('Workshop');
  await drag(4, 0);
  expect(names(0, 5)).toEqual(Array(5).fill('Workshop'));
  expect(view.getByRole('button', { name: /Use floor plan/ }).hasAttribute('disabled')).toBe(false);
  await click(/Undo/);
  expect(names(0, 5)).toEqual(Array(5).fill('Empty'));
});

it('respects the lift and restores erased support columns across the stack', async () => {
  const { click, names, drag } = designer();
  await click('Erase');
  await drag(10, 14);
  expect(names(10, 5)).toEqual(['Empty', 'Empty', 'Lift', 'Empty', 'Empty']);
  await click('Floor 2');
  expect(names(10, 5)).toEqual(['Empty', 'Empty', 'Lift', 'Empty', 'Empty']);
  await click(/Undo/);
  expect(names(10, 5)).toEqual(['Empty', 'Lounge', 'Lift', 'Lounge', 'Empty']);
});

it('fills only the supported bays in a vertical swipe on an upper floor', async () => {
  const { click, names, drag } = designer();
  await click('Floor 2');
  await click('Garden');
  await drag(1, 21);
  expect([1, 6, 11, 16, 21].map((i) => names(i, 1)[0])).toEqual([
    'Empty',
    'Garden',
    'Garden',
    'Garden',
    'Empty',
  ]);
});

it('connects a diagonal to the lift via one shared wall and never erases a corner', async () => {
  const { click, names, drag, view } = designer();
  await click('Workshop');
  await drag(12, 0);
  expect(names(0, 2)).toEqual(['Workshop', 'Workshop']);
  expect(names(5, 2)).toEqual(['Empty', 'Workshop']);
  expect(names(11, 2)).toEqual(['Lounge', 'Lift']);
  expect(view.getByRole('button', { name: /Use floor plan/ }).hasAttribute('disabled')).toBe(false);
  await click('Erase');
  await drag(0, 6);
  expect(names(0, 2)).toEqual(['Empty', 'Workshop']);
  expect(names(5, 2)).toEqual(['Empty', 'Empty']);
});

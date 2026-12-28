import { render } from '@testing-library/vue';
import { describe, it, expect, vi } from 'vitest';
import { vNoticeDismiss } from '@/views/gui/noticeDismiss';

function mount() {
  const activate = vi.fn(),
    dismiss = vi.fn(),
    close = vi.fn();
  const view = render({
    directives: { noticeDismiss: vNoticeDismiss },
    setup: () => ({ activate, dismiss, close }),
    template: `<aside>
    <article v-for="id in [1,2]" :key="id" v-notice-dismiss="{activate:()=>activate(id),dismiss:()=>dismiss(id)}">
      <button data-notice-action>Message</button> <button data-notice-close @click="close(id)">Close</button>
    </article>
   </aside>`,
  });
  const [first, second] = Array.from(view.container.querySelectorAll('article'));
  return { first, second, close, activate, dismiss, view };
}

function pointer(el: HTMLElement, type: string, x: number, y: number, pointerType = 'touch') {
  const event = Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }), {
    pointerId: 3,
    pointerType,
    isPrimary: true,
  });
  el.dispatchEvent(event);
}

describe('notice dismissal', () => {
  it('honors clicks and lets the close button dismiss independently', () => {
    const { first, second, close, activate, dismiss, view } = mount();
    first.querySelector<HTMLButtonElement>('[data-notice-action]')?.click();
    second.querySelector<HTMLButtonElement>('[data-notice-close]')?.click();
    expect(activate.mock.calls).toEqual([[1]]);
    expect(dismiss).not.toHaveBeenCalled();
    expect(close.mock.calls).toEqual([[2]]);
    view.unmount();
    first.click();
    expect(activate).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['touch', -80],
    ['mouse', 80],
  ] as const)('follows a %s drag and consumes its follow-up click', (kind, dx) => {
    const { first, dismiss, activate } = mount();
    pointer(first, 'pointerdown', 100, 30, kind);
    pointer(first, 'pointermove', 100 + dx, 35, kind);
    expect(first.style.transform).toContain(dx + 'px');
    pointer(first, 'pointerup', 100 + dx, 35, kind);
    first.click();
    expect(activate).not.toHaveBeenCalled();
    expect(dismiss.mock.calls).toEqual([[1]]);
  });

  it('ignores short drags, vertical scrolling and cancelled gestures', () => {
    const { first, dismiss, activate } = mount();
    for (const [x, y, end] of [
      [22, 0, 'pointerup'],
      [80, 120, 'pointerup'],
      [90, 0, 'pointercancel'],
    ] as const) {
      pointer(first, 'pointerdown', 0, 0);
      pointer(first, 'pointermove', x, y);
      pointer(first, end, x, y);
      first.click();
      expect(first.style.transform).toBe('');
    }
    expect(activate).not.toHaveBeenCalled();
    expect(dismiss).not.toHaveBeenCalled();
  });

  it('combines horizontal trackpad deltas and prevents inertia from dismissing a sibling', () => {
    const { first, second, dismiss } = mount();
    const time = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      const wheel = (el: HTMLElement, deltaX: number, deltaY = 0) =>
        el.dispatchEvent(
          new WheelEvent('wheel', { deltaX, deltaY, cancelable: true, bubbles: true })
        );
      expect(wheel(first, 70, 100)).toBe(true);
      expect(wheel(first, -24)).toBe(false);
      expect(dismiss).not.toHaveBeenCalled();
      wheel(first, -24);
      time.mockReturnValue(100);
      wheel(second, -90);
      expect(dismiss.mock.calls).toEqual([[1]]);
      time.mockReturnValue(500);
      wheel(second, 90);
      expect(dismiss.mock.calls).toEqual([[1], [2]]);
    } finally {
      time.mockRestore();
    }
  });
});

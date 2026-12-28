import { rememberHandledTouch } from './HandledTouchClick';
import type { ObjectDirective } from 'vue';

type Dismiss = () => void;
const cards = new WeakMap<HTMLElement, { dismiss: Dismiss; controller: AbortController }>();
// Momentum can hit the next card after the stack shifts under the cursor.
// Share the wheel burst across siblings, not across unrelated menus.
const wheelBursts = new WeakMap<
  HTMLElement,
  { last: number; spent: boolean; target: HTMLElement; dx: number }
>();
const threshold = 44;

export const vNoticeDismiss: ObjectDirective<HTMLElement, Dismiss> = {
  mounted(el, { value }) {
    const card = { dismiss: value, controller: new AbortController() };
    cards.set(el, card);
    const options = { signal: card.controller.signal };
    let start: { id: number; x: number; y: number } | undefined;
    let dragged = false;
    const stop = (event: Event) => event.stopPropagation();
    el.addEventListener('mousedown', stop, options);
    el.addEventListener('touchstart', stop, options);
    el.addEventListener(
      'pointerdown',
      (event) => {
        stop(event);
        if (!event.isPrimary || event.button !== 0 || (event.target as Element).closest('button'))
          return;
        dragged = false;
        start = { id: event.pointerId, x: event.clientX, y: event.clientY };
        el.setPointerCapture?.(event.pointerId);
      },
      options
    );

    function move(event: PointerEvent) {
      if (event.pointerId !== start?.id) return 0;
      stop(event);
      const dx = event.clientX - start.x,
        dy = event.clientY - start.y;
      dragged ||= Math.max(Math.abs(dx), Math.abs(dy)) >= 8;
      const swipe = dragged && Math.abs(dx) > Math.abs(dy) ? dx : 0;
      el.style.transform = swipe ? `translateX(${swipe}px)` : '';
      return swipe;
    }
    el.addEventListener('pointermove', move, options);
    function cancel(event: PointerEvent) {
      if (event.pointerId !== start?.id) return;
      start = undefined;
      el.style.transform = '';
    }
    el.addEventListener('pointercancel', cancel, options);
    el.addEventListener('lostpointercapture', cancel, options);
    el.addEventListener(
      'pointerup',
      (event) => {
        if (event.pointerId !== start?.id) return;
        const distance = move(event);
        cancel(event);
        if (event.pointerType === 'touch') {
          // A handled game touch may never synthesize click. If it does,
          // consume it before a newly exposed card or ground can receive it.
          rememberHandledTouch(event.pointerId, event.clientX, event.clientY);
          const tap = !dragged;
          dragged = true;
          if (tap) return card.dismiss();
        }
        if (Math.abs(distance) >= threshold) card.dismiss();
      },
      options
    );
    el.addEventListener(
      'click',
      (event) => {
        stop(event);
        // A short drag can still synthesize a browser click.
        if (!dragged && !(event.target as Element).closest('button')) card.dismiss();
      },
      options
    );

    el.addEventListener(
      'wheel',
      (event) => {
        if (event.ctrlKey || event.metaKey) return;
        const shifted = event.shiftKey && !event.deltaX;
        const delta = shifted ? event.deltaY : event.deltaX;
        if (!delta || (!shifted && Math.abs(delta) <= Math.abs(event.deltaY))) return;
        stop(event);
        event.preventDefault();
        const stack = el.parentElement ?? el;
        const now = performance.now();
        let burst = wheelBursts.get(stack);
        if (!burst || now - burst.last > 240) {
          burst = { last: now, spent: false, target: el, dx: 0 };
          wheelBursts.set(stack, burst);
        }
        burst.last = now;
        if (burst.spent || burst.target !== el) return;
        const pixels = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? threshold : 1;
        burst.dx += delta * pixels;
        if (Math.abs(burst.dx) >= threshold) {
          burst.spent = true;
          card.dismiss();
        }
      },
      { ...options, passive: false }
    );
  },
  updated(el, { value }) {
    const card = cards.get(el);
    if (card) card.dismiss = value;
  },
  beforeUnmount(el) {
    cards.get(el)?.controller.abort();
    cards.delete(el);
  },
};

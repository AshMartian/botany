import { acceptsShortcut, gameplayCode } from './GameplayKeyboard';

/** Track actual inputs. A connected trackpad does not make the tablet a desktop GPU. */
export function trackTouchControls(show: (visible: boolean) => void, keyboard?: () => void) {
  const listeners = new AbortController();
  const options = { capture: true, passive: true, signal: listeners.signal };
  const contacts = new Set<number>();
  let touch = true;
  function hardware() {
    // Never hide a held joystick or jump target under the player's fingers.
    if (!touch || contacts.size) return;
    touch = false;
    show(false);
  }
  window.addEventListener(
    'pointerdown',
    (event) => {
      if (event.pointerType === 'mouse') return hardware();
      if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return;
      contacts.add(event.pointerId);
      touch = true;
      show(true);
    },
    options
  );
  const end = (event: PointerEvent) => contacts.delete(event.pointerId);
  window.addEventListener('pointerup', end, options);
  window.addEventListener('pointercancel', end, options);
  window.addEventListener('blur', () => contacts.clear(), options);
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) contacts.clear();
    },
    options
  );
  // Use pointer events, since a touch tap can also synthesize mouse events.
  window.addEventListener(
    'pointermove',
    (event) => {
      if (touch && event.pointerType === 'mouse' && (event.movementX || event.movementY))
        hardware();
    },
    options
  );
  window.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey && (event.deltaX || event.deltaY)) hardware();
    },
    options
  );
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.repeat || !acceptsShortcut(event)) return;
      if (
        /^(Key[A-Z]|Digit[1-9]|Space|Tab|Arrow(Up|Down|Left|Right)|PageUp|PageDown)$/.test(
          gameplayCode(event)
        )
      ) {
        keyboard?.();
        hardware();
      }
    },
    options
  );
  return () => listeners.abort();
}

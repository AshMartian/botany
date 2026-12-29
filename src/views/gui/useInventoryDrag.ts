import { onBeforeUnmount } from 'vue';
import { useInventoryStore, type InventoryItemWithPosition } from '@/stores/inventoryStore';

export function stackGestureQuantity(quantity: number, modifiers: { shiftKey: boolean; ctrlKey: boolean; metaKey?: boolean }): number {
  if (modifiers.ctrlKey || modifiers.metaKey) return Math.min(1, quantity);
  if (modifiers.shiftKey) return Math.max(1, Math.floor(quantity / 2));
  return quantity;
}

// Only the owner of the source may resolve a drop or change game state. Never
// deserialize an item or a quantity from the DOM or an external drag payload.
export function useItemGesture() {
  let cancel: (() => void) | undefined;
  let ignoreUntil = 0;
  function suppressDragClick(event: MouseEvent) {
    if (event.detail && performance.now() < ignoreUntil) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }
  function drag(
    event: PointerEvent,
    options: {
      target: (element: Element) => HTMLElement | null;
      drop: (target: HTMLElement) => void;
      started?: () => void;
      ended?: () => void;
      hold?: boolean;
      prepareGhost?: (ghost: HTMLElement) => void;
      updateGhost?: (ghost: HTMLElement, target: HTMLElement | null) => void;
    }
  ) {
    if (event.button !== 0 || event.isPrimary === false) return;
    cancel?.();
    ignoreUntil = 0;
    const source = event.currentTarget as HTMLElement;
    const abort = new AbortController();
    const { signal } = abort;
    let ghost: HTMLElement | undefined,
      target: HTMLElement | null = null;
    const at = (e: PointerEvent) => {
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      return source.isConnected && hit ? options.target(hit) : null;
    };
    const finish = () => {
      abort.abort();
      cancel = undefined;
      target?.removeAttribute('data-drop-hover');
      if (ghost) {
        ghost.remove();
        ignoreUntil = performance.now() + 400;
        options.ended?.();
      }
    };
    cancel = finish;
    window.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerId !== event.pointerId) return;
        if (!ghost) {
          if (Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) < 7) return;
          if (options.hold && event.pointerType === 'touch' && e.timeStamp - event.timeStamp < 180)
            return finish();
          ghost = source.cloneNode(true) as HTMLElement;
          ghost.removeAttribute('data-testid');
          ghost.inert = true;
          Object.assign(ghost.style, {
            position: 'fixed',
            width: '52px',
            height: '52px',
            pointerEvents: 'none',
            zIndex: '10000',
            opacity: '.9',
            transform: 'none',
          });
          ghost.setAttribute('aria-hidden', 'true');
          options.prepareGhost?.(ghost);
          document.body.append(ghost);
          options.started?.();
        }
        e.preventDefault();
        ghost.style.left = e.clientX - 26 + 'px';
        ghost.style.top = e.clientY - 26 + 'px';
        const next = at(e);
        if (next !== target) {
          target?.removeAttribute('data-drop-hover');
          target = next;
          target?.setAttribute('data-drop-hover', '');
        }
        options.updateGhost?.(ghost, target);
      },
      { signal, passive: false }
    );
    window.addEventListener(
      'pointerup',
      (e) => {
        if (e.pointerId !== event.pointerId) return;
        const result = ghost && at(e);
        finish();
        if (result) options.drop(result);
      },
      { signal }
    );
    window.addEventListener('pointercancel', finish, { signal });
    window.addEventListener('blur', finish, { signal });
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' && ghost) {
          e.preventDefault();
          e.stopImmediatePropagation();
          // The pointer may remain held well beyond the normal click grace period.
          // Suppress its eventual click until the release has actually happened.
          const release = (up: PointerEvent) => {
            if (up.pointerId !== event.pointerId) return;
            window.removeEventListener('pointerup', release, true);
            window.removeEventListener('pointercancel', release, true);
            ignoreUntil = performance.now() + 400;
          };
          window.addEventListener('pointerup', release, true);
          window.addEventListener('pointercancel', release, true);
          finish();
          ignoreUntil = Infinity;
        }
      },
      { signal, capture: true }
    );
    source.addEventListener('dragstart', (e) => e.preventDefault(), { signal });
  }
  onBeforeUnmount(() => cancel?.());
  return { drag, suppressDragClick };
}

export function moveInventoryStack(
  inventory: ReturnType<typeof useInventoryStore>,
  stack: string,
  el: HTMLElement
) {
  const type = el.dataset.inventoryType,
    index = Number(el.dataset.inventoryIndex);
  if (
    inventory.currentPlayerId &&
    (type === 'inventory' || type === 'hotbar') &&
    Number.isInteger(index)
  )
    return inventory.moveItem(inventory.currentPlayerId, stack, { type, index });
}

export function useInventoryDrag(
  item: () => InventoryItemWithPosition,
  started: () => void,
  ended: () => void
) {
  const inventory = useInventoryStore();
  const { drag, suppressDragClick } = useItemGesture();
  function startPointer(event: PointerEvent) {
    if (!inventory.isOpen || (event.target as Element).closest('button')) return;
    const stack = item().stackId;
    drag(event, {
      started,
      ended,
      hold: true,
      target: (el) => el.closest<HTMLElement>('[data-inventory-type]'),
      drop: (el) => void moveInventoryStack(inventory, stack, el),
    });
  }
  return { startPointer, suppressDragClick };
}

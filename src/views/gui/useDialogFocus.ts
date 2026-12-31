import { nextTick, onBeforeUnmount, watch, type Ref } from 'vue';

function controls(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex]:not([tabindex="-1"])'
    )
  ).filter((e) => {
    if (!e.getClientRects().length || e.closest('[inert]')) return false;
    // Chromium retains layout boxes inside collapsed <details>. Only the
    // summary is reachable, including when accordions are nested.
    for (
      let parent = e.parentElement?.closest('details:not([open])');
      parent;
      parent = parent.parentElement?.closest('details:not([open])')
    ) {
      if (!parent.querySelector(':scope > summary')?.contains(e)) return false;
    }
    return true;
  });
}
/** Shared keyboard behavior for the two gameplay dialogs; workshop inspection stays nonmodal. */
export function useDialogFocus(open: Readonly<Ref<boolean>>, root: Ref<HTMLElement | null>) {
  let previous: HTMLElement | null = null;
  watch(
    open,
    async (show, _old, onCleanup) => {
      let cancelled = false;
      onCleanup(() => {
        cancelled = true;
      });
      if (show) {
        previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        await nextTick();
        // A child may have focused a requested task during this same opening.
        // Preserve that destination instead of moving back to the first control.
        if (!cancelled && open.value && root.value && !root.value.contains(document.activeElement))
          (controls(root.value)[0] ?? root.value).focus();
      } else if (
        previous?.isConnected &&
        (document.activeElement === document.body || root.value?.contains(document.activeElement))
      ) {
        previous.focus();
      }
    },
    { flush: 'post', immediate: true }
  );
  onBeforeUnmount(() => {
    if (previous?.isConnected && root.value?.contains(document.activeElement)) previous.focus();
  });
  return (event: KeyboardEvent) => {
    if (event.key !== 'Tab' || !open.value || !root.value) return;
    const items = controls(root.value),
      first = items[0],
      last = items[items.length - 1];
    if (!first) {
      event.preventDefault();
      root.value.focus();
      return;
    }
    const active = document.activeElement;
    if (active instanceof HTMLElement && root.value.contains(active) && !items.includes(active)) {
      const ordered = event.shiftKey ? [...items].reverse() : items;
      const relation = event.shiftKey
        ? Node.DOCUMENT_POSITION_PRECEDING
        : Node.DOCUMENT_POSITION_FOLLOWING;
      const next = ordered.find((item) => !!(active.compareDocumentPosition(item) & relation));
      event.preventDefault();
      (next ?? (event.shiftKey ? last : first)).focus();
      return;
    }
    if (
      event.shiftKey &&
      (document.activeElement === first || !root.value.contains(document.activeElement))
    ) {
      event.preventDefault();
      last.focus();
    } else if (
      !event.shiftKey &&
      (document.activeElement === last || !root.value.contains(document.activeElement))
    ) {
      event.preventDefault();
      first.focus();
    }
  };
}

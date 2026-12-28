import { shallowRef, onBeforeUnmount } from 'vue';

// The shelf may scroll independently of the world or move to a different
// column after rotation. Never leave a tooltip at its previous coordinates.
export function useItemTooltip() {
  const tip = shallowRef<{ key: string; rect: DOMRect }>();
  let hold: number | undefined;
  function hide() {
    window.clearTimeout(hold);
    tip.value = undefined;
    window.removeEventListener('scroll', hide, true);
    window.removeEventListener('resize', hide);
    window.removeEventListener('blur', hide);
    window.removeEventListener('pointerup', hide);
    window.removeEventListener('pointercancel', hide);
  }
  function show(event: Event, key: string) {
    const button = event.currentTarget as HTMLElement;
    if (event.type === 'focus' && !button.matches(':focus-visible')) return;
    if ('buttons' in event && event.buttons && event.type !== 'pointerdown') return;
    const touch = 'pointerType' in event && event.pointerType === 'touch';
    if (touch !== (event.type === 'pointerdown')) return;
    hide();
    const reveal = () => {
      tip.value = { key, rect: button.getBoundingClientRect() };
    };
    if (touch) {
      hold = window.setTimeout(reveal, 380);
      window.addEventListener('pointerup', hide);
      window.addEventListener('pointercancel', hide);
    } else reveal();
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    window.addEventListener('blur', hide);
  }
  onBeforeUnmount(hide);
  return { tip, show, hide };
}

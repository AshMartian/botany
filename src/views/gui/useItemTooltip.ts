import { shallowRef, onBeforeUnmount } from 'vue';

// Always anchor to the actual button. The panel can scroll independently of
// the world and may be teleported into a different column on rotation.
export function useItemTooltip() {
  const tip = shallowRef<{ key: string; rect: DOMRect }>();
  function hide() {
    tip.value = undefined;
    window.removeEventListener('scroll', hide, true);
    window.removeEventListener('resize', hide);
    window.removeEventListener('blur', hide);
  }
  function show(event: Event, key: string) {
    const button = event.currentTarget as HTMLElement;
    if ('pointerType' in event && event.pointerType === 'touch') return;
    if (event.type === 'focus' && !button.matches(':focus-visible')) return;
    tip.value = { key, rect: button.getBoundingClientRect() };
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    window.addEventListener('blur', hide);
  }
  onBeforeUnmount(hide);
  return { tip, show, hide };
}

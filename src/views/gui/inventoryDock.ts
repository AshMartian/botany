import {
  computed,
  inject,
  onMounted,
  onUnmounted,
  provide,
  ref,
  type InjectionKey,
  type ComputedRef,
} from 'vue';

const packDock: InjectionKey<ComputedRef<HTMLElement | undefined>> = Symbol('packDock');

// A console may offer a permanent pack column. Embedded inspectors and narrow
// screens use the very same grid inline, with no second selection or inventory.
export function provideInventoryDock(visible: () => boolean) {
  const dock = ref<HTMLElement>();
  const wide = ref(false);
  const screen = window.matchMedia?.('(orientation: landscape) and (min-width: 760px)');
  const resize = () => {
    wide.value = !!screen?.matches;
  };
  onMounted(() => {
    resize();
    screen?.addEventListener?.('change', resize);
  });
  onUnmounted(() => screen?.removeEventListener?.('change', resize));
  provide(
    packDock,
    computed(() => (visible() && wide.value ? dock.value : undefined))
  );
  return dock;
}
export const useInventoryDock = () => inject(packDock, undefined);

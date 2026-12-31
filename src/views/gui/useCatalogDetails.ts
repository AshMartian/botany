import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

// Crafting and construction share one transient preview. Selecting a tile pins
// its details so crossing another tile on the way to a material won't replace it.
export function useCatalogDetails(options: {
  panelId: () => string;
  busy: () => boolean;
  initial?: string;
}) {
  const root = ref<HTMLElement>();
  const dock = ref<HTMLElement | null>(null);
  const anchor = ref<HTMLElement | null>(null);
  const focusFallback = computed(
    () => root.value?.querySelector<HTMLElement>('input[type="search"]') ?? null
  );
  const current = ref(options.initial ?? '');
  const open = ref(false);
  const ingredient = ref<{ item: string; amount: number; name: string }>();
  const ingredientPending = ref(false);
  const busy = () => ingredientPending.value || options.busy();
  let pinned = false;
  let restoring: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const panel = () => document.getElementById(options.panelId());
  const enter = () => clearTimeout(timer);
  function pin() {
    enter();
    pinned = true;
  }
  function close() {
    if (busy() || !open.value) return;
    enter();
    pinned = false;
    open.value = false;
    ingredient.value = undefined;
    // CatalogPopover restores focus on the next tick. Don't reopen on that focus.
    restoring = anchor.value;
    setTimeout(() => (restoring = null), 0);
  }
  function leave() {
    enter();
    if (!pinned && !busy()) timer = setTimeout(close, 400);
  }
  function inspect(id: string, event: Event, select = false) {
    if (busy() || (event.type === 'focus' && restoring === event.currentTarget)) return;
    if (event.type === 'mouseenter' && (pinned || window.matchMedia?.('(hover: none)').matches))
      return;
    enter();
    current.value = id;
    const target = event.currentTarget as HTMLElement;
    anchor.value = target.querySelector<HTMLButtonElement>('button[aria-expanded]') ?? target;
    open.value = true;
    if (select) pin();
  }
  function outside(event: PointerEvent) {
    if (!open.value || !(event.target instanceof Element)) return;
    // Title actions are siblings of the trigger. Do not hide one halfway
    // through a pointer press, before its click can run.
    const tile = anchor.value?.closest('[data-catalog-tile]');
    if (!tile?.contains(event.target) && !panel()?.contains(event.target)) close();
  }
  function showIngredient(item: string, name: string, amount: number) {
    pin();
    ingredient.value = { item, name, amount };
  }
  async function returnToItem() {
    const name = ingredient.value?.name;
    ingredient.value = undefined;
    await nextTick();
    [...(panel()?.querySelectorAll('button') ?? [])]
      .find((button) => button.getAttribute('aria-label') === 'How to make ' + name)
      ?.focus();
  }
  watch(current, () => (ingredient.value = undefined));
  onMounted(() => {
    dock.value =
      root.value?.closest<HTMLElement>('.market-frame,.build-menu-container,.building-inspector') ??
      root.value ??
      null;
    window.addEventListener('pointerdown', outside, true);
  });
  onBeforeUnmount(() => {
    enter();
    window.removeEventListener('pointerdown', outside, true);
  });
  return {
    root,
    dock,
    anchor,
    focusFallback,
    current,
    open,
    inspect,
    enter,
    leave,
    close,
    pin,
    ingredient,
    ingredientPending,
    showIngredient,
    returnToItem,
  };
}

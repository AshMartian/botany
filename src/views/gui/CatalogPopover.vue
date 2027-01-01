<script setup lang="ts">
import { getCurrentInstance, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
const props = withDefaults(
  defineProps<{
    open: boolean;
    anchor: HTMLElement | null;
    dock?: HTMLElement | null;
    focusFallback?: HTMLElement | null;
    label: string;
    id?: string;
    dismissible?: boolean;
    suspended?: boolean;
    /** Long interactive ingredient flows may cover their anchor to remain readable. */
    reading?: boolean;
  }>(),
  { dismissible: true }
);
const emit = defineEmits<{ close: []; enter: []; leave: [] }>();
const generatedId = `catalog-popover-${getCurrentInstance()?.uid ?? 'panel'}`;
const panel = ref<HTMLElement>();
const layout = ref({
  left: '8px',
  top: '8px',
  width: '360px',
  maxHeight: 'calc(100dvh - 16px)',
  visibility: 'hidden' as 'hidden' | 'visible',
});
const placement = ref('bottom');
let frame = 0,
  observer: ResizeObserver | undefined,
  epoch = 0,
  keyAnchor: HTMLElement | null = null;
function viewport() {
  const v = window.visualViewport;
  return {
    left: v?.offsetLeft ?? 0,
    top: v?.offsetTop ?? 0,
    width: v?.width ?? innerWidth,
    height: v?.height ?? innerHeight,
  };
}
const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(value, Math.max(min, max)));
async function place() {
  const version = epoch;
  if (
    !props.open ||
    props.suspended ||
    (!props.anchor?.isConnected && !props.dock?.isConnected) ||
    !panel.value
  )
    return;
  const v = viewport(),
    left = v.left + 8,
    right = v.left + v.width - 8,
    bottom = v.top + v.height - 8;
  const dockRect = props.dock?.isConnected ? props.dock.getBoundingClientRect() : undefined;
  const dockRoom = dockRect ? dockRect.left - left - 8 : 0;
  const docked = !!dockRect && dockRoom >= 252 && v.width >= 320 && dockRect.left - 8 <= right;
  // A narrow inspector shares its column with recipe details. Keep its tabs
  // reachable and let long details scroll in the space beside the anchor.
  const inspector = !docked && props.anchor?.closest('.building-inspector');
  const tabs = inspector && inspector.querySelector('[role="tablist"]')?.getBoundingClientRect();
  // A full-width market sits below the drone toolbar. Its top edge is
  // the usable boundary for details even when the panel flips above a tile.
  const reserved = tabs ? tabs.bottom + 4 : (dockRect?.top ?? 0);
  const top = bottom - reserved >= 140 ? Math.max(v.top + 8, reserved) : v.top + 8;
  layout.value.width =
    Math.max(0, Math.min(360, v.width - 16, docked ? dockRoom : Infinity)) + 'px';
  await nextTick();
  if (version !== epoch || !props.open || !panel.value) return;
  const positionTarget = props.anchor?.isConnected ? props.anchor : props.dock;
  if (!positionTarget?.isConnected) return;
  const a = positionTarget.getBoundingClientRect(),
    rect = panel.value.getBoundingClientRect();
  const naturalHeight =
    (panel.value.querySelector('header')?.getBoundingClientRect().height ?? 0) +
    (panel.value.querySelector('.catalog-popover-body')?.scrollHeight ?? 0) +
    (panel.value.querySelector('.catalog-popover-footer')?.getBoundingClientRect().height ?? 0) +
    2;
  let maxHeight = Math.max(0, bottom - top),
    height = Math.min(naturalHeight, maxHeight);
  const width = rect.width;
  if (docked && dockRect) {
    const dockTop = clamp(dockRect.top, top, bottom - 64);
    placement.value = 'dock-left';
    layout.value = {
      ...layout.value,
      left: dockRect.left - width - 8 + 'px',
      top: dockTop + 'px',
      maxHeight: bottom - dockTop + 'px',
      visibility: 'visible',
    };
    return;
  }
  const candidates = [
    { side: 'bottom', x: clamp(a.left, left, right - width), y: a.bottom + 8 },
    { side: 'top', x: clamp(a.left, left, right - width), y: a.top - height - 8 },
    { side: 'right', x: a.right + 8, y: clamp(a.top, top, bottom - height) },
    { side: 'left', x: a.left - width - 8, y: clamp(a.top, top, bottom - height) },
  ];
  const fits = candidates.find(
    (c) => c.x >= left && c.y >= top && c.x + width <= right && c.y + height <= bottom
  );
  let chosen = fits ?? candidates[0];
  if (!fits) {
    const above = Math.max(0, a.top - top - 8),
      below = Math.max(0, bottom - a.bottom - 8);
    const room = Math.min(Math.max(above, below), maxHeight);
    if (!props.reading && room >= 64) {
      maxHeight = Math.floor(room);
      height = Math.min(naturalHeight, maxHeight);
      chosen = {
        side: above > below ? 'top' : 'bottom',
        x: clamp(a.left, left, right - width),
        y: above > below ? a.top - height - 8 : a.bottom + 8,
      };
    }
  }
  placement.value =
    fits?.side ?? (props.reading ? 'clamped' : maxHeight < v.height - 16 ? chosen.side : 'clamped');
  layout.value = {
    ...layout.value,
    maxHeight: maxHeight + 'px',
    left: clamp(chosen.x, left, right - width) + 'px',
    top: clamp(chosen.y, top, bottom - height) + 'px',
    visibility: 'visible',
  };
}
function schedule() {
  if (frame || !props.open || props.suspended) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    void place();
  });
}
function close() {
  if (props.dismissible === false) return;
  const anchor = props.anchor;
  emit('close');
  void nextTick(() => {
    const target = anchor?.isConnected ? anchor : props.focusFallback;
    if (target?.isConnected) target.focus({ preventScroll: true });
  });
}
function focusable() {
  return [
    ...(panel.value?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]'
    ) ?? []),
  ].filter((element) => element.getClientRects().length && !element.closest('[inert]'));
}
function enterFromAnchor(event: KeyboardEvent) {
  if (event.key !== 'ArrowDown' || !props.open) return;
  event.preventDefault();
  event.stopPropagation();
  focusable()[0]?.focus();
}
function panelKey(event: KeyboardEvent) {
  if (event.key !== 'Tab') return;
  event.stopPropagation();
  const controls = focusable();
  if (
    (event.shiftKey && document.activeElement === controls[0]) ||
    (!event.shiftKey && document.activeElement === controls[controls.length - 1])
  ) {
    const target = props.anchor?.isConnected ? props.anchor : props.focusFallback;
    if (target?.isConnected) {
      event.preventDefault();
      target.focus({ preventScroll: true });
    }
  }
}
function escape(event: KeyboardEvent) {
  if (
    !props.open ||
    props.suspended ||
    event.key !== 'Escape' ||
    document.querySelector('.icon-select-popup')
  )
    return;
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();
  close();
}
function pointerLeave() {
  if (!panel.value?.contains(document.activeElement)) emit('leave');
}
function focusLeave(event: FocusEvent) {
  if (!panel.value?.contains(event.relatedTarget as Node | null)) emit('leave');
}
function stop() {
  epoch++;
  cancelAnimationFrame(frame);
  frame = 0;
  keyAnchor?.removeEventListener('keydown', enterFromAnchor);
  keyAnchor = null;
  observer?.disconnect();
  observer = undefined;
  window.removeEventListener('keydown', escape, true);
  window.removeEventListener('resize', schedule);
  window.removeEventListener('scroll', schedule, true);
  window.visualViewport?.removeEventListener('resize', schedule);
  window.visualViewport?.removeEventListener('scroll', schedule);
}
watch(
  [() => props.open, () => props.anchor, () => props.suspended, () => props.dock],
  async () => {
    stop();
    const version = epoch;
    if (!props.open || props.suspended) return;
    layout.value.visibility = 'hidden';
    await nextTick();
    if (version !== epoch || !props.open) return;
    keyAnchor = props.anchor;
    keyAnchor?.addEventListener('keydown', enterFromAnchor);
    window.addEventListener('keydown', escape, true);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    window.visualViewport?.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('scroll', schedule);
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(schedule);
      if (panel.value) observer.observe(panel.value);
      if (props.anchor) observer.observe(props.anchor);
      if (props.dock) observer.observe(props.dock);
    }
    await place();
  },
  { immediate: true, flush: 'post' }
);
// Content navigation changes geometry, not dialog ownership or focus.
watch(() => props.reading, schedule, { flush: 'post' });
onBeforeUnmount(stop);
</script>
<template>
  <Teleport to="body"
    ><section
      v-if="open"
      v-show="!suspended"
      :id="id || generatedId"
      ref="panel"
      class="catalog-popover"
      :style="layout"
      :data-placement="placement"
      role="dialog"
      aria-modal="false"
      :aria-labelledby="(id || generatedId) + '-title'"
      @pointerenter="emit('enter')"
      @pointerleave="pointerLeave"
      @focusin="emit('enter')"
      @focusout="focusLeave"
      @keydown="panelKey"
    >
      <header>
        <h3 :id="(id || generatedId) + '-title'">{{ label }}</h3>
        <button
          type="button"
          :disabled="dismissible === false"
          :aria-label="'Close ' + label"
          @click="close"
        >
          <WorldBuildIcon name="cancel" />
        </button>
      </header>
      <div class="catalog-popover-body"><slot /></div>
      <footer v-if="$slots.footer" class="catalog-popover-footer">
        <slot name="footer" />
      </footer></section
  ></Teleport>
</template>
<style scoped>
.catalog-popover {
  position: fixed;
  z-index: 1800;
  display: flex;
  flex-direction: column;
  min-width: 0;
  box-sizing: border-box;
  border: 1px solid #547a8c;
  border-radius: 10px;
  background: #0d2331;
  color: #e5f3fa;
  box-shadow: 0 10px 30px #0008;
  font: 14px/1.45 system-ui;
  overflow: hidden;
  overflow-wrap: anywhere;
  letter-spacing: normal;
  text-transform: none;
}
header {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px;
  flex: none;
  border-bottom: 1px solid #36596b;
}
h3 {
  flex: 1;
  min-width: 0;
  margin: 0;
  padding: 10px 2px;
  font-size: 14px;
  line-height: 1.4;
}
button {
  display: grid;
  place-items: center;
  flex: 0 0 44px;
  width: 44px;
  min-width: 44px;
  min-height: 44px;
  padding: 0;
  border: 1px solid #4d7688;
  border-radius: 6px;
  color: inherit;
  background: #183a4c;
  cursor: pointer;
}
.catalog-popover header > button :deep(svg) {
  width: 16px;
  height: 16px;
}
button:disabled {
  filter: saturate(0);
  opacity: 0.5;
  cursor: default;
}
button:focus-visible {
  outline: 2px solid #99ece6;
  outline-offset: 2px;
}
.catalog-popover-body {
  padding: 12px;
  overflow: auto;
  overscroll-behavior: contain;
  min-height: 0;
  min-width: 0;
  scroll-padding-block: 8px;
}
.catalog-popover-footer {
  flex: none;
  min-width: 0;
}
.catalog-popover-body :deep(button),
.catalog-popover-body :deep(summary) {
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
  min-height: 44px;
  min-width: 44px;
  box-sizing: border-box;
}
.catalog-popover-body :deep(input:not([type='checkbox'])),
.catalog-popover-body :deep(select) {
  max-width: 100%;
  min-height: 44px;
  font-size: 16px;
}
</style>

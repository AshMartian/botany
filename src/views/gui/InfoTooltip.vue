<script setup lang="ts">
import { getCurrentInstance, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
const props = withDefaults(
  defineProps<{
    label: string;
    text: string;
    action?: boolean;
    hint?: boolean;
    pressed?: boolean;
    expanded?: boolean;
    controls?: string;
  }>(),
  { pressed: undefined, expanded: undefined }
);
const emit = defineEmits<{ activate: [] }>();
const id = `command-info-${getCurrentInstance()?.uid ?? 'tip'}`;
const button = ref<HTMLButtonElement>(),
  panel = ref<HTMLElement>();
const shown = ref(false),
  position = ref({ left: '12px', top: '12px', maxHeight: 'calc(100dvh - 24px)' });
let pinned = false,
  timer: ReturnType<typeof setTimeout> | undefined;
function close() {
  shown.value = false;
  pinned = false;
  clearTimeout(timer);
  window.removeEventListener('keydown', escape, true);
  window.removeEventListener('pointerdown', outside, true);
  window.removeEventListener('resize', close);
  window.removeEventListener('scroll', place, true);
}
async function place() {
  await nextTick();
  if (!shown.value || !button.value || !panel.value) return;
  const trigger = button.value,
    anchor = trigger.getBoundingClientRect(),
    tip = panel.value.getBoundingClientRect();
  const height = Math.min(
    panel.value.scrollHeight + panel.value.offsetHeight - panel.value.clientHeight,
    innerHeight - 24
  );
  const world = trigger.closest<HTMLElement>('.world');
  const band = (left: number) => {
    let top = 12,
      bottom = innerHeight - 12;
    // Leave global world commands and camera controls usable in the popup's column.
    for (const [node, edge] of [
      [world?.querySelector<HTMLElement>('.primary-toolbar'), 'top'],
      [world?.querySelector<HTMLElement>(':scope > .navigation'), 'bottom'],
    ] as const) {
      if (!node || node.contains(trigger)) continue;
      const rect = node.getBoundingClientRect(),
        style = getComputedStyle(node);
      if (
        !rect.width ||
        !rect.height ||
        style.visibility === 'hidden' ||
        style.display === 'none' ||
        rect.left >= left + tip.width ||
        rect.right <= left
      )
        continue;
      if (edge === 'top') top = Math.max(top, rect.bottom + 8);
      else bottom = Math.min(bottom, rect.top - 8);
    }
    return { top, bottom };
  };
  let left = Math.max(12, Math.min(anchor.right - tip.width, innerWidth - tip.width - 12));
  let limits = band(left);
  const below = limits.bottom - anchor.bottom - 8,
    above = anchor.top - limits.top - 8;
  let top: number,
    maxHeight = limits.bottom - limits.top;
  if (height <= below) top = anchor.bottom + 8;
  else if (height <= above) top = anchor.top - height - 8;
  else if (anchor.left - tip.width - 8 >= 12 || anchor.right + tip.width + 8 <= innerWidth - 12) {
    // Keep the triggering row available for a second tap on a short, wide screen.
    left = anchor.left - tip.width - 8 >= 12 ? anchor.left - tip.width - 8 : anchor.right + 8;
    limits = band(left);
    maxHeight = limits.bottom - limits.top;
    const visibleHeight = Math.min(height, maxHeight);
    top = Math.max(
      limits.top,
      Math.min(anchor.top - visibleHeight / 2, limits.bottom - visibleHeight)
    );
  } else {
    // Narrow screens can scroll a long detail instead of covering its own trigger.
    maxHeight = Math.max(44, Math.max(below, above));
    top = below >= above ? anchor.bottom + 8 : anchor.top - maxHeight - 8;
  }
  position.value = {
    left: left + 'px',
    top: Math.max(12, top) + 'px',
    maxHeight: maxHeight + 'px',
  };
}
function outside(event: PointerEvent) {
  const target = event.target as Node;
  if (!button.value?.contains(target) && !panel.value?.contains(target)) close();
}
function escape(event: KeyboardEvent) {
  if (!shown.value) return;
  if (
    ['PageUp', 'PageDown'].includes(event.key) &&
    panel.value &&
    panel.value.scrollHeight > panel.value.clientHeight
  ) {
    event.stopImmediatePropagation();
    event.preventDefault();
    panel.value.scrollTop += (event.key === 'PageDown' ? 1 : -1) * panel.value.clientHeight * 0.8;
    return;
  }
  if (event.key !== 'Escape') return;
  event.stopPropagation();
  event.stopImmediatePropagation();
  event.preventDefault();
  close();
}
function open() {
  clearTimeout(timer);
  if (!shown.value) {
    shown.value = true;
    window.addEventListener('keydown', escape, true);
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', place, true);
  }
  void place();
}
function stay() {
  clearTimeout(timer);
}
function hover() {
  if (window.matchMedia?.('(hover: hover)').matches) open();
}
function leave() {
  if (props.hint) return close();
  if (!pinned) timer = setTimeout(close, 100);
}
function tap() {
  if (props.hint) {
    close();
    emit('activate');
    return;
  }
  if (props.action) {
    emit('activate');
    open();
    return;
  }
  if (pinned) close();
  else {
    open();
    pinned = true;
  }
}
onBeforeUnmount(() => {
  close();
  window.removeEventListener('keydown', escape, true);
  window.removeEventListener('pointerdown', outside, true);
  window.removeEventListener('resize', close);
  window.removeEventListener('scroll', place, true);
});
watch(
  [() => props.label, () => props.text],
  () => {
    if (shown.value) void place();
  },
  { flush: 'post' }
);
</script>
<template>
  <span class="info-tooltip">
    <button
      ref="button"
      type="button"
      class="info-tooltip-trigger"
      :aria-label="label"
      :aria-describedby="shown ? id : undefined"
      :aria-expanded="hint ? expanded : shown"
      :aria-controls="controls"
      :aria-pressed="pressed"
      @click="tap"
      @focus="(!hint || button?.matches(':focus-visible')) && open()"
      @blur="close"
      @mouseenter="hover"
      @mouseleave="leave"
    >
      <slot><WorldBuildIcon name="info" /></slot>
    </button>
    <Teleport to="body">
      <div
        v-if="shown"
        :id="id"
        ref="panel"
        role="tooltip"
        class="command-tooltip"
        :class="{ hint }"
        :style="position"
        @mouseenter="stay"
        @mouseleave="leave"
      >
        <slot name="content">{{ props.text }}</slot>
      </div>
    </Teleport>
  </span>
</template>
<style scoped>
.info-tooltip {
  display: inline-flex;
  flex: none;
  align-items: center;
}
.info-tooltip > button.info-tooltip-trigger {
  display: inline-flex;
  box-sizing: border-box;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 44px;
  min-height: 44px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: #a9c8d4;
  padding: 6px;
  cursor: pointer;
}
.info-tooltip-trigger:focus-visible {
  outline: 2px solid #79e4fb;
  outline-offset: 2px;
}
.command-tooltip {
  position: fixed;
  z-index: 1800;
  max-width: min(300px, calc(100vw - 24px));
  width: max-content;
  padding: 12px 14px;
  box-sizing: border-box;
  border: 1px solid #527889;
  border-radius: 9px;
  background: #0a1a26;
  color: #e1edf3;
  box-shadow: 0 8px 28px #0005;
  font:
    13px/1.5 system-ui,
    sans-serif;
  letter-spacing: normal;
  text-transform: none;
  white-space: normal;
  overflow-wrap: anywhere;
  overflow-y: auto;
  overscroll-behavior: contain;
  touch-action: pan-y;
}
.command-tooltip.hint {
  padding: 6px 10px;
  max-width: min(225px, calc(100vw - 24px));
  pointer-events: none;
}
@media (pointer: coarse) {
  .info-tooltip-trigger {
    min-width: 44px;
    min-height: 44px;
  }
}
</style>

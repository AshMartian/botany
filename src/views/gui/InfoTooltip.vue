<script setup lang="ts">
import { getCurrentInstance, nextTick, onBeforeUnmount, ref } from 'vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
const props = defineProps<{ label: string; text: string; action?: boolean }>();
const emit = defineEmits<{ activate: [] }>();
const id = `command-info-${getCurrentInstance()?.uid ?? 'tip'}`;
const button = ref<HTMLButtonElement>(),
  panel = ref<HTMLElement>();
const shown = ref(false),
  position = ref({ left: '12px', top: '12px' });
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
  const anchor = button.value.getBoundingClientRect(),
    tip = panel.value.getBoundingClientRect();
  position.value = {
    left: Math.max(12, Math.min(anchor.right - tip.width, innerWidth - tip.width - 12)) + 'px',
    top:
      Math.max(
        12,
        anchor.bottom + tip.height + 8 < innerHeight - 12
          ? anchor.bottom + 8
          : anchor.top - tip.height - 8
      ) + 'px',
  };
}
function outside(event: PointerEvent) {
  const target = event.target as Node;
  if (!button.value?.contains(target) && !panel.value?.contains(target)) close();
}
function escape(event: KeyboardEvent) {
  if (!shown.value || event.key !== 'Escape') return;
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
  if (!pinned) timer = setTimeout(close, 100);
}
function tap() {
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
</script>
<template>
  <span class="info-tooltip">
    <button
      ref="button"
      type="button"
      class="info-tooltip-trigger"
      :aria-label="label"
      :aria-describedby="shown ? id : undefined"
      :aria-expanded="shown"
      @click="tap"
      @focus="open"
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
        :style="position"
        @mouseenter="stay"
        @mouseleave="leave"
      >
        {{ props.text }}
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
}
@media (pointer: coarse) {
  .info-tooltip-trigger {
    min-width: 44px;
    min-height: 44px;
  }
}
</style>

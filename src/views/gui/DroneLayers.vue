<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { droneLayers, useDroneLayersStore } from '@/stores/droneLayersStore';
import InfoTooltip from './InfoTooltip.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';

const layers = useDroneLayersStore();
const root = ref<HTMLElement>();
const panel = ref<HTMLElement>();
const warning = ref<HTMLElement>();
const open = ref(false);
const position = ref<Record<string, string>>({});
defineProps<{ waterUnavailable?: boolean }>();
defineExpose({ open, close });

function outside(event: Event) {
  const target = event.target;
  if (!(target instanceof Element) || root.value?.contains(target) || panel.value?.contains(target))
    return;
  // The ground handler consumes a dismissing tap but allows a camera drag.
  if (event.type === 'pointerdown' && target.closest('[data-testid="world-ground"]')) return;
  close();
}

function close() {
  open.value = false;
  window.removeEventListener('resize', close);
  window.removeEventListener('pointerdown', outside, true);
  window.removeEventListener('focusin', outside, true);
  window.removeEventListener('wheel', outside, true);
}
async function toggle() {
  if (open.value) return close();
  open.value = true;
  window.addEventListener('resize', close);
  window.addEventListener('pointerdown', outside, true);
  window.addEventListener('focusin', outside, true);
  window.addEventListener('wheel', outside, true);
  await nextTick();
  if (!panel.value) return;
  anchor(panel.value);
  panel.value.querySelector('button:enabled')?.focus({ preventScroll: true });
}
function anchor(element: HTMLElement) {
  if (!root.value) return;
  const rect = root.value.getBoundingClientRect();
  position.value = {
    left: Math.max(8, Math.min(rect.left, innerWidth - element.offsetWidth - 8)) + 'px',
    bottom: innerHeight - rect.top + 8 + 'px',
    maxHeight: Math.max(44, rect.top - 16) + 'px',
  };
}
// The dock scrolls on small screens. Keep a late save failure above its clipping edge.
watch(
  warning,
  (element, _, cleanup) => {
    if (!element) return;
    const place = () => anchor(element);
    place();
    window.addEventListener('resize', place);
    const timer = window.setTimeout(() => {
      layers.failed = false;
    }, 4500);
    cleanup(() => {
      window.removeEventListener('resize', place);
      clearTimeout(timer);
    });
  },
  { flush: 'post' }
);
function keys(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    close();
    root.value?.querySelector('button')?.focus({ preventScroll: true });
    return;
  }
  if (!panel.value || !['ArrowDown', 'ArrowUp', 'Tab'].includes(event.key)) return;
  event.preventDefault();
  const buttons = Array.from(panel.value.querySelectorAll('button:enabled'));
  const delta = event.key === 'ArrowUp' || event.shiftKey ? -1 : 1;
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (event.key === 'Tab' && (index + delta < 0 || index + delta >= buttons.length)) {
    close();
    root.value?.querySelector('button')?.focus();
  } else buttons[(index + delta + buttons.length) % buttons.length]?.focus();
}
onBeforeUnmount(close);
</script>

<template>
  <span ref="root" class="layers-trigger">
    <InfoTooltip
      hint
      label="Map layers"
      text="Map layers"
      :expanded="open"
      :controls="open ? 'drone-layers' : undefined"
      @activate="toggle"
    >
      <WorldBuildIcon name="eye" />
    </InfoTooltip>
  </span>
  <Teleport to="body">
    <span
      v-if="layers.failed && !open"
      ref="warning"
      :style="position"
      role="alert"
      class="save-error"
      >Couldn’t save layers</span
    >
    <div
      v-if="open"
      id="drone-layers"
      ref="panel"
      role="dialog"
      aria-label="Map layers"
      :style="position"
      @keydown.stop="keys"
      @wheel.stop
    >
      <button
        v-for="row in droneLayers"
        :key="row.key"
        type="button"
        role="switch"
        :disabled="row.key === 'water' && waterUnavailable"
        :aria-checked="row.key === 'water' && waterUnavailable ? false : layers[row.key]"
        @click="layers.setLayer(row.key, !layers[row.key])"
      >
        <WorldBuildIcon :name="row.icon" />{{
          row.key === 'water' && waterUnavailable ? 'Water unavailable' : row.label
        }}<i aria-hidden="true" />
      </button>
      <span v-if="layers.failed" role="alert">Couldn’t save layers</span>
    </div>
  </Teleport>
</template>

<style scoped>
.layers-trigger {
  display: inline-flex;
}
.save-error {
  position: fixed;
  z-index: 1780;
  pointer-events: none;
  padding: 6px;
  border-radius: 6px;
  background: #0a1a26;
  color: #ffbd98;
  white-space: nowrap;
}
button:disabled {
  color: #aec3cc;
  cursor: default;
}
#drone-layers {
  position: fixed;
  z-index: 1780;
  width: min(222px, calc(100vw - 16px));
  box-sizing: border-box;
  padding: 5px;
  border: 1px solid #527889;
  border-radius: 12px;
  background: #0a1a26fa;
  color: #e1edf3;
  box-shadow: 0 8px 28px #0005;
  overflow-y: auto;
  overscroll-behavior: contain;
}
button {
  display: grid;
  grid-template-columns: 18px 1fr 32px;
  align-items: center;
  gap: 9px;
  width: 100%;
  min-height: 44px;
  background: transparent;
  color: inherit;
  border: none;
  border-radius: 7px;
  font:
    13px system-ui,
    sans-serif;
  text-align: left;
  cursor: pointer;
  padding: 4px 8px;
}
button:hover {
  background: #215267;
}
button:focus-visible {
  outline: 2px solid #79e4fb;
}
i {
  background: #415b6a;
  border-radius: 11px;
  padding: 3px;
}
i::before {
  content: '';
  display: block;
  width: 14px;
  height: 14px;
  background: white;
  border-radius: 50%;
}
[aria-checked='true'] i {
  background: #8cebd1;
}
[aria-checked='true'] i::before {
  background: #0a1a26;
  margin-left: auto;
}
</style>

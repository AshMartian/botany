<script setup lang="ts">
import { computed } from 'vue';
import { gamepadUI } from '@/services/GamepadState';
import { controllerLabel, type ControllerFamily } from '@/models/InputHints';
const props = withDefaults(
  defineProps<{
    keyboard?: string;
    gamepad?: string;
    device?: 'auto' | 'keyboard' | 'gamepad';
    family?: ControllerFamily;
    decorative?: boolean;
  }>(),
  { device: 'auto', decorative: true }
);
const pad = computed(
  () => props.device === 'gamepad' || (props.device === 'auto' && gamepadUI.active)
);
const family = computed(() => props.family ?? gamepadUI.family);
const button = computed(() => (pad.value ? props.gamepad : props.keyboard));
const label = computed(() =>
  pad.value ? controllerLabel(button.value ?? '', family.value) : button.value
);
const shape = computed(() => pad.value && ['A', 'B', 'X', 'Y'].includes(button.value ?? ''));
const direction = computed(
  () => pad.value && ['Up', 'Right', 'Down', 'Left'].includes(button.value ?? '')
);
const directionTurn = computed(
  () => ['Up', 'Right', 'Down', 'Left'].indexOf(button.value ?? '') * 90
);
const keyGlyph = computed(
  () =>
    (
      ({
        Enter: '↵',
        Escape: 'Esc',
        Backspace: '⌫',
        ArrowUp: '↑',
        ArrowDown: '↓',
        ArrowLeft: '←',
        ArrowRight: '→',
      }) as Record<string, string>
    )[button.value ?? ''] ?? button.value?.replaceAll('Control', 'Ctrl').replaceAll('Meta', '⌘')
);
</script>
<template>
  <span
    v-if="button"
    class="input-binding-hint"
    :class="{ pad, face: shape, playstation: family === 'playstation' }"
    :data-button="button"
    :data-label="label"
    :aria-hidden="decorative || undefined"
    :role="decorative ? undefined : 'img'"
    :aria-label="decorative ? undefined : label + (pad ? ' button' : ' key')"
  >
    <svg
      v-if="shape && family === 'playstation'"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      aria-hidden="true"
    >
      <path v-if="button === 'A'" d="m6 6 12 12M18 6 6 18" />
      <circle v-else-if="button === 'B'" cx="12" cy="12" r="8" />
      <path v-else-if="button === 'X'" d="M5 5h14v14H5z" />
      <path v-else d="m12 4 9 16H3z" />
    </svg>
    <svg
      v-else-if="direction"
      :data-dpad="button"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      aria-hidden="true"
    >
      <path d="M8 3h8v5h5v8h-5v5H8v-5H3V8h5z" opacity=".5" />
      <path
        d="m9 8 3-3 3 3Z"
        fill="currentColor"
        stroke-linejoin="round"
        :transform="`rotate(${directionTurn} 12 12)`"
      />
    </svg>
    <kbd v-else-if="!pad" :data-key="keyGlyph" />
    <span v-else class="button-letter" :data-glyph="label" />
  </span>
</template>
<style scoped>
.input-binding-hint {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  min-width: 25px;
  height: 25px;
  padding: 0 5px;
  border: 1px solid #aec5d3;
  border-radius: 5px;
  background: linear-gradient(#243c4d, #102331);
  color: #edf8ff;
  box-shadow: 0 2px 0 #061420;
  font: 600 12px/1 system-ui;
  vertical-align: middle;
  pointer-events: none;
}
.input-binding-hint.face {
  width: 25px;
  padding: 2px;
  border-radius: 50%;
}
.input-binding-hint.pad:not(.face) {
  border-radius: 7px 7px 5px 5px;
}
.input-binding-hint.face[data-button='A']:not(.playstation) {
  color: #a9e8ac;
}
.input-binding-hint.face[data-button='B']:not(.playstation) {
  color: #ffb5ae;
}
.input-binding-hint.face[data-button='X']:not(.playstation) {
  color: #a3d5ff;
}
.input-binding-hint.face[data-button='Y']:not(.playstation) {
  color: #ffe29c;
}
svg {
  width: 20px;
  height: 20px;
}
kbd {
  font: inherit;
}
kbd::before {
  content: attr(data-key);
}
.button-letter::before {
  content: attr(data-glyph);
}
</style>

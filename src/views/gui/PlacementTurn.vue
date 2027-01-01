<script setup lang="ts">
import { computed } from 'vue';
import { activePlacement } from '@/services/BuildingPlacementService';
import { degree, turnStep, turnToDegrees, wholeDegrees } from '@/services/PlacementRotation';
import InputBindingHint from './InputBindingHint.vue';

const props = defineProps<{ disabled: boolean; field?: boolean }>();
const emit = defineEmits<{ turn: [delta: number]; editing: [active: boolean] }>();
const yaw = computed(() => activePlacement()?.placementYaw ?? 0);
const angle = computed(() => wholeDegrees(yaw.value));

let original = 0;
function begin(event: Event) {
  original = yaw.value;
  emit('editing', true);
  (event.target as HTMLInputElement).select();
}
function revert(event: Event) {
  if (original !== yaw.value) emit('turn', original - yaw.value);
  (event.target as HTMLInputElement).blur();
}
function edit(event: Event) {
  const input = event.target as HTMLInputElement;
  if (!props.disabled && Number.isFinite(input.valueAsNumber)) {
    const delta = turnToDegrees(yaw.value, input.valueAsNumber);
    if (Math.abs(delta) > 1e-8) emit('turn', delta);
  }
}
function finish(event: Event) {
  emit('editing', false);
  (event.target as HTMLInputElement).value = String(angle.value);
}
</script>

<template>
  <div class="turn-dial" :class="{ field }" role="group" aria-label="Building rotation">
    <button
      type="button"
      aria-label="Rotate left"
      title="Rotate left 15° (Z) · Hold Shift for 1°"
      aria-keyshortcuts="Z Shift+Z"
      :disabled="disabled"
      @click="emit('turn', $event.shiftKey ? -degree : -turnStep)"
    >
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M4 10a8.3 8.3 0 1 1 2.1 8M4 4v6h6" />
      </svg>
      <InputBindingHint keyboard="Z" :gamepad="field ? 'LB' : 'A'" />
    </button>
    <form
      class="angle"
      @submit.prevent="($event.target as HTMLFormElement).querySelector('input')?.blur()"
    >
      <input
        type="number"
        aria-label="Building angle in degrees"
        title="Type an angle in degrees"
        inputmode="numeric"
        step="1"
        :value="angle"
        :disabled="disabled"
        @focus="begin"
        @keydown.esc.stop.prevent="revert"
        @input="edit"
        @blur="finish"
        @wheel.prevent
      />
      <span aria-hidden="true">°</span>
    </form>
    <button
      type="button"
      aria-label="Rotate right"
      :title="
        field
          ? 'Rotate right 15° (R, E or middle click) · Shift+R for 1°'
          : 'Rotate right 15° (R) · Hold Shift for 1°'
      "
      :aria-keyshortcuts="field ? 'R E Shift+R' : 'R Shift+R'"
      :disabled="disabled"
      @click="emit('turn', $event.shiftKey ? degree : turnStep)"
    >
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M20 10a8.3 8.3 0 1 0-2.1 8M20 4v6h-6" />
      </svg>
      <InputBindingHint keyboard="R" :gamepad="field ? 'RB' : 'A'" />
    </button>
  </div>
</template>

<style scoped>
.turn-dial {
  --rim: #477482;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: minmax(44px, 1fr) 48px minmax(44px, 1fr);
  align-items: stretch;
  flex: 0 0 140px;
  min-width: 136px;
  background: #0a202b;
  border-radius: 9px;
  box-shadow: inset 0 0 0 1px var(--rim);
  touch-action: manipulation;
  user-select: none;
}
.turn-dial.field {
  margin: 3px 2px;
}
.turn-dial button,
.turn-dial .angle input {
  box-sizing: border-box;
  min-width: 0;
  min-height: 44px;
  width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  border-radius: 8px;
  color: #b7f8f5;
  cursor: pointer;
  display: flex;
  flex-direction:column;
  align-items: center;
  justify-content: center;
  gap: 0;
  margin: 0;
  font:
    600 14px/1 system-ui,
    sans-serif;
  letter-spacing: normal;
}
.turn-dial button:hover:enabled,
.turn-dial button:focus-visible,
.turn-dial .angle:focus-within {
  background: #275061;
}
.turn-dial button:active:enabled {
  background: #35778d;
}
.turn-dial button:disabled {
  cursor: default;
  opacity: 0.55;
}
.turn-dial svg {
  display:block !important;
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.turn-dial kbd {
  font: 600 10px/1 system-ui;
  color: #94b8c7;
}
.turn-dial .angle {
  margin: 0;
  position: relative;
  border-inline: 1px solid #365663;
}
.turn-dial .angle input {
  color: #edfaff;
  appearance: textfield;
  text-align: center;
  cursor: text;
  padding-right: 6px;
  font-variant-numeric: tabular-nums;
}
.angle input::-webkit-inner-spin-button,
.angle input::-webkit-outer-spin-button {
  appearance: none;
  margin: 0;
}
.angle span {
  position: absolute;
  top: calc(50% - 10px);
  right: 3px;
  pointer-events: none;
  color: #9fd2df;
  font: 600 15px/1.1 system-ui;
}
@media (pointer: coarse), (max-width: 820px) {
  .turn-dial kbd {
    display: none;
  }
  .turn-dial {
    flex-basis: 136px;
  }
}
@media (max-width: 380px) {
  .turn-dial.field {
    grid-template-columns: 44px minmax(30px, 1fr) 44px;
    min-width: 118px;
    margin-inline: 0;
  }
  .field .angle input {
    font-size: 11px;
  }
  .field .angle span {
    right: 0;
    font-size: 12px;
  }
}
</style>

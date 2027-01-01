<template>
  <div
    ref="surface"
    class="flight-attitude-stick"
    :class="{ held: pointer !== null }"
    role="group"
    aria-label="Pitch and yaw joystick"
    :aria-disabled="disabled"
    :tabindex="disabled ? -1 : 0"
    @pointerdown.stop.prevent="start"
    @pointermove.stop.prevent="move"
    @pointerup.stop.prevent="finish"
    @pointercancel.stop="finish"
    @lostpointercapture.stop="finish"
    @blur="reset"
    @keydown="keyDown"
    @keyup="keyUp"
  >
    <span class="stick-ring" aria-hidden="true"></span>
    <span
      class="stick-thumb"
      :style="{ transform: `translate(${value.yaw * 35}px, ${-value.pitch * 35}px)` }"
      aria-hidden="true"
    ></span>
    <span class="stick-caption" aria-hidden="true">Pitch / yaw</span>
  </div>
</template>
<script setup lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { flightStickInput } from '@/models/starship/FlightStick';
const props = withDefaults(defineProps<{ disabled?: boolean; active?: boolean }>(), {
  disabled: false,
  active: true,
});
const emit = defineEmits<{ (event: 'input', value: { pitch: number; yaw: number }): void }>();
const surface = ref<HTMLElement | null>(null);
const pointer = ref<number | null>(null);
const value = ref({ pitch: 0, yaw: 0 });
function send(next: { pitch: number; yaw: number }) {
  value.value = next;
  emit('input', next);
}
function reset() {
  const id = pointer.value;
  pointer.value = null;
  if (id !== null) {
    try {
      surface.value?.releasePointerCapture?.(id);
    } catch {
      /* Already lost. */
    }
  }
  send({ pitch: 0, yaw: 0 });
}
function update(event: PointerEvent) {
  const r = surface.value?.getBoundingClientRect();
  if (!r) return;
  send(
    flightStickInput(
      event.clientX - r.left - r.width / 2,
      event.clientY - r.top - r.height / 2,
      Math.min(r.width, r.height) / 2
    )
  );
}
function start(event: PointerEvent) {
  if (props.disabled || !props.active || pointer.value !== null || event.button !== 0) return;
  pointer.value = event.pointerId;
  try {
    captureControlPointer(event,surface.value??null);
  } catch {
    /* Synthetic pointer. */
  }
  update(event);
}
function move(event: PointerEvent) {
  if (pointer.value === event.pointerId && props.active && !props.disabled) update(event);
}
function finish(event: PointerEvent) {
  if (pointer.value === event.pointerId) reset();
}
const arrows = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
function keyDown(event: KeyboardEvent) {
  if (!arrows.includes(event.key) || props.disabled || !props.active) return;
  event.preventDefault();
  event.stopPropagation();
  send({
    pitch: event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : value.value.pitch,
    yaw: event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : value.value.yaw,
  });
}
function keyUp(event: KeyboardEvent) {
  if (arrows.includes(event.key)) {
    event.preventDefault();
    event.stopPropagation();
    reset();
  }
}
watch(() => [props.active, props.disabled], reset);
onMounted(() => window.addEventListener('blur', reset));
onBeforeUnmount(() => {
  window.removeEventListener('blur', reset);
  reset();
});
</script>
<style scoped>
.flight-attitude-stick {
  position: absolute;
  width: 78%;
  height: 78%;
  top: 11%;
  left: 11%;
  border-radius: 50%;
  touch-action: none;
  user-select: none;
  cursor: grab;
  outline: none;
}
.stick-ring {
  position: absolute;
  inset: 8%;
  border: 1px dashed #b0e9f170;
  border-radius: 50%;
  pointer-events: none;
}
.stick-thumb {
  position: absolute;
  top: calc(50% - 18px);
  left: calc(50% - 18px);
  width: 36px;
  height: 36px;
  border: 1px solid #b9f5ffb0;
  background: #89e3e710;
  border-radius: 50%;
  box-sizing: border-box;
  pointer-events: none;
}
.held {
  cursor: grabbing;
}
.held .stick-thumb {
  background: #89e3e730;
  border-color: #c9faff;
}
.flight-attitude-stick:focus-visible {
  outline: 2px solid #ffc976;
}
.stick-caption {
  position: absolute;
  left: 0;
  right: 0;
  top: -12px;
  text-align: center;
  color: #d6eaf1;
  font:
    10px/1 system-ui,
    sans-serif;
  pointer-events: none;
  text-shadow: 0 1px 2px #102331;
}
</style>

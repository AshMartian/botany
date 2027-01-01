<script lang="ts">
let quantityId = 0;
export default { inheritAttrs: false };
</script>
<script setup lang="ts">
import { computed, useAttrs } from 'vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
const attrs = useAttrs();
const controlAttrs = () =>
  Object.fromEntries(Object.entries(attrs).filter(([key]) => key !== 'class' && key !== 'style'));
const props = withDefaults(
  defineProps<{
    modelValue: number;
    label: string;
    min?: number;
    max?: number;
    step?: number;
    increments?: number[];
    disabled?: boolean;
    hint?: string;
    compact?: boolean;
    resettable?: boolean;
    cancelOnEscape?: boolean;
  }>(),
  { min: 0, step: 1, increments: () => [5, 10, 100], disabled: false }
);
const emit = defineEmits<{
  (e: 'update:modelValue', value: number): void;
  (e: 'commit', value: number): void;
  (e: 'cancel'): void;
}>();
function reset() {
  emit('update:modelValue', props.min);
  emit('commit', props.min);
}
const id = `quantity-${++quantityId}`;
const jumps = computed(() =>
  [...new Set(props.increments)].filter(
    (n) => n > 0 && Number.isFinite(n) && (props.max === undefined || n <= props.max)
  )
);
const bounded = (value: number) =>
  Math.min(props.max ?? Infinity, Math.max(props.min, Number(value.toFixed(8))));
function adjust(delta: number) {
  const value = bounded((Number.isFinite(props.modelValue) ? props.modelValue : props.min) + delta);
  emit('update:modelValue', value);
  emit('commit', value);
}
let beforeEdit = props.modelValue;
let cancelled = false;
function beginEdit() {
  cancelled = false;
  beforeEdit = props.modelValue;
}
function input(event: Event) {
  emit('update:modelValue', (event.target as HTMLInputElement).valueAsNumber);
}
function normalize() {
  if (cancelled) {
    cancelled = false;
    return;
  }
  if (!Number.isFinite(props.modelValue)) {
    emit('update:modelValue', beforeEdit);
    return;
  }
  if (Number.isFinite(props.modelValue)) {
    const value = bounded(
      props.min + Math.round((props.modelValue - props.min) / props.step) * props.step
    );
    emit('update:modelValue', value);
    emit('commit', value);
  }
}
function isolate(event: KeyboardEvent) {
  if (props.cancelOnEscape && event.key === 'Escape' && event.target instanceof HTMLInputElement) {
    cancelled = true;
    event.preventDefault();
    event.stopPropagation();
    emit('update:modelValue', beforeEdit);
    emit('cancel');
    event.target.value = String(beforeEdit);
    event.target.blur();
    return;
  }
  if (event.key !== 'Tab' && event.key !== 'Escape') event.stopPropagation();
}
</script>
<template>
  <div
    class="quantity-control"
    :class="[$attrs.class, { compact, resettable }]"
    :style="[
      $attrs.style,
      compact && !resettable
        ? { gridTemplateColumns: '44px minmax(44px,1fr) 44px' + jumps.map(() => ' 44px').join('') }
        : {},
    ]"
    @keydown="isolate"
    @keyup.stop
  >
    <label :for="id">{{ label }}</label>
    <div class="quantity-entry">
      <button
        v-if="resettable"
        type="button"
        :aria-label="'Reset ' + label + ' to ' + min"
        :title="'Reset ' + label + ' to ' + min"
        :disabled="disabled || modelValue === min"
        @click="reset"
      >
        <WorldBuildIcon name="cancel" />
      </button>
      <button
        type="button"
        :aria-label="`Decrease ${label} by ${step}`"
        :disabled="disabled || modelValue <= min"
        @click="adjust(-step)"
      >
        −{{ step }}
      </button>
      <input
        v-bind="controlAttrs()"
        :id="id"
        :value="Number.isFinite(modelValue) ? modelValue : ''"
        type="number"
        :inputmode="step % 1 ? 'decimal' : 'numeric'"
        :min="min"
        :max="max"
        :step="step"
        :disabled="disabled"
        :aria-describedby="hint ? id + '-hint' : undefined"
        @focus="beginEdit"
        @input="input"
        @change="normalize"
      />
      <button
        type="button"
        :aria-label="`Increase ${label} by ${step}`"
        :disabled="disabled || (max !== undefined && modelValue >= max)"
        @click="adjust(step)"
      >
        +{{ step }}
      </button>
    </div>
    <div v-if="jumps.length" class="quantity-jumps" :aria-label="`${label} shortcuts`">
      <button
        v-for="jump in jumps"
        :key="jump"
        type="button"
        :aria-label="`Increase ${label} by ${jump}`"
        :disabled="disabled || (max !== undefined && modelValue >= max)"
        @click="adjust(jump)"
      >
        +{{ jump }}
      </button>
    </div>
    <small v-if="hint" :id="id + '-hint'">{{ hint }}</small>
  </div>
</template>
<style scoped>
.quantity-control {
  display: grid;
  gap: 6px;
  min-width: 0;
  flex: 1 1 170px;
  color: inherit;
}
.quantity-control.compact {
  gap: 2px;
  flex-basis: auto;
}
.quantity-control.compact .quantity-entry,
.quantity-control.compact .quantity-jumps {
  display: contents;
}
.quantity-control.compact > label,
.quantity-control.compact > small {
  grid-column: 1 / -1;
}
.quantity-control.compact :is(button, input) {
  padding: 2px;
  height: 44px;
  min-width: 0;
  font-size: 13px;
}
.quantity-control.compact input {
  font-size: 16px;
}
.quantity-control label {
  font-size: 0.85rem;
  font-weight: 600;
}
.quantity-entry {
  display: grid;
  grid-template-columns: 44px minmax(56px, 1fr) 44px;
  gap: 4px;
}
.quantity-control.resettable:not(.compact) .quantity-entry {
  grid-template-columns: 44px 44px minmax(44px, 1fr) 44px;
}
.quantity-control.resettable.compact {
  display: flex;
  flex-wrap: wrap;
}
.quantity-control.resettable.compact > label,
.quantity-control.resettable.compact > small {
  width: 100%;
}
.quantity-control.resettable.compact .quantity-entry button {
  width: 44px;
}
.quantity-control.resettable.compact .quantity-entry input {
  flex: 1 0 44px;
}
.quantity-control.resettable.compact .quantity-jumps {
  display: flex;
  gap: 2px;
  flex: 1 0 136px;
}
.quantity-control .quantity-entry input {
  width: 100%;
  min-width: 0;
  text-align: center;
}
.quantity-control :is(button, input) {
  box-sizing: border-box;
  min-height: 44px;
  border: 1px solid #587889;
  border-radius: 7px;
  background: #142e3e;
  color: #e4f4fa;
  padding: 6px;
  font: inherit;
}
.quantity-control .quantity-jumps {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}
.quantity-control .quantity-jumps button {
  flex: 1;
  min-width: 44px;
  background: #1d4052;
  font-size: 0.85rem;
}
.quantity-control button {
  cursor: pointer;
}
.quantity-control button:disabled {
  opacity: 0.45;
  cursor: default;
}
.quantity-control :is(button, input):focus-visible {
  outline: 2px solid #87dfef;
  outline-offset: 2px;
}
.quantity-control small {
  color: #afc9d7;
  line-height: 1.45;
}
</style>

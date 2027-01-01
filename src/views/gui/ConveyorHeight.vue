<script setup lang="ts">
import QuantityControl from './QuantityControl.vue';
const props = withDefaults(defineProps<{ index: number; height: number; ground: boolean; disabled: boolean; kind?: 'belt' | 'pipe' }>(), { kind: 'belt' });
const emit = defineEmits<{ height: [value?: number]; remove: [] }>();
let before: number | undefined;
function begin(event: FocusEvent) {
  if (event.target instanceof HTMLInputElement) before = props.ground ? undefined : props.height;
}
function cancel(event: KeyboardEvent) {
  if (!(event.target instanceof HTMLInputElement) || event.key !== 'Escape') return;
  event.preventDefault();
  event.stopPropagation();
  emit('height', before);
  event.target.blur();
}
</script>
<template>
  <div class="bend-height" @focusin="begin" @keydown="cancel" role="group" :aria-label="'Bend ' + (index + 1) + ' height'">
    <QuantityControl :model-value="height" :label="(kind === 'pipe' ? 'Pipe' : 'Conveyor') + ' bend height relative to A (m)'"
      :min="kind === 'pipe' ? -8 : -48" :max="kind === 'pipe' ? 8 : 48" :step="0.1" :increments="[]" compact :disabled="disabled" @update:model-value="$emit('height', $event)" />
    <button type="button" :disabled="disabled || ground" @click="$emit('height')">Ground</button>
    <button type="button" :disabled="disabled" aria-label="Remove bend" @click="$emit('remove')">Remove</button>
  </div>
</template>
<style scoped>
.bend-height { display:flex; align-items:center; flex-wrap:wrap; gap:4px; font-size:13px; }
.bend-height button[type=button] { min-height:44px; min-width:44px; padding-inline:7px; }
</style>

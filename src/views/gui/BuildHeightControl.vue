<script setup lang="ts">
import { computed } from 'vue';
import { useBuildHeightStore } from '@/stores/buildHeightStore';
import { MAX_GRADE_OFFSET } from '@/models/building/BuildHeight';
import IconSelect from './IconSelect.vue';
const props = defineProps<{ disabled?: boolean }>();
const height = useBuildHeightStore();
const emit = defineEmits<{ editing: [active: boolean] }>();
const options = computed(() => [
  { value: 'ground', label: 'Ground', description: 'Follow the terrain' },
  ...height.references.map((r) => ({
    value: r.id,
    label: r.label,
    description:
      (r.kind ? r.kind + ' · ' : '') +
      (r.point.y + r.floor - height.ground - height.floor).toFixed(2) +
      ' m from ground',
    disabled: Math.abs(r.point.y + r.floor - height.ground - height.floor) > MAX_GRADE_OFFSET,
  })),
  ...(height.mode === 'level' && !height.references.some((r) => r.id === height.reference)
    ? [
        {
          value: 'manual',
          label: 'Level ' + height.level.toFixed(2) + ' m',
          description: 'Keep this floor level',
        },
      ]
    : []),
]);
let before = { mode: height.mode, level: height.level, reference: height.reference };
function match(value: string | number | boolean) {
  begin();
  height.match(String(value));
  emit('editing', false);
}
function begin() {
  emit('editing', true);
  before = { mode: height.mode, level: height.level, reference: height.reference };
}
function cancel(event: Event) {
  height.$patch(before);
  height.quoting = true;
  (event.target as HTMLInputElement).blur();
}
function finish(event: Event) {
  emit('editing', false);
  (event.target as HTMLInputElement).value = (height.target - height.ground).toFixed(2);
}
function edit(event: Event) {
  const input = event.target as HTMLInputElement;
  if (!props.disabled && Number.isFinite(input.valueAsNumber))
    height.setBase(height.ground + input.valueAsNumber, false);
}
</script>
<template>
  <div
    v-if="height.enabled"
    class="build-height"
    data-testid="build-height-control"
    role="group"
    aria-label="Build height"
  >
    <span v-if="height.fixed" class="fixed-height">On foundation</span>
    <template v-else>
      <IconSelect
        label="Match level"
        :model-value="
          height.mode === 'ground'
            ? 'ground'
            : height.references.some((r) => r.id === height.reference)
              ? height.reference
              : 'manual'
        "
        :options="options"
        :disabled="disabled"
        @update:model-value="match"
      />
      <label class="height-number"
        ><span>Offset</span
        ><input
          type="number"
          aria-label="Build height offset in metres"
          :value="+(height.target - height.ground).toFixed(2)"
          :min="-MAX_GRADE_OFFSET"
          :max="MAX_GRADE_OFFSET"
          step="0.1"
          inputmode="decimal"
          :disabled="disabled"
          @focus="begin"
          @blur="finish"
          @input="edit"
          @keydown.esc.stop.prevent="cancel"
          @keydown.enter.stop.prevent="($event.target as HTMLInputElement).blur()"
          @wheel.prevent
        /><span>m</span></label
      >
    </template>
  </div>
</template>
<style scoped>
.build-height {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  width: 100%;
  font-size: 13px;
}
.build-height :deep(.icon-select) {
  flex: 1 1 140px;
  min-width: 0;
}
.build-height :deep(.select-trigger) {
  min-height: 44px;
  padding: 4px 8px;
}
.build-height :deep(.select-trigger small) {
  display: none;
}
.build-height :deep(.select-trigger .select-copy) {
  min-width: 0;
}
.build-height :deep(.select-trigger b) {
  overflow-wrap: anywhere;
}
.height-number {
  display: flex;
  align-items: center;
  gap: 5px;
  min-height: 44px;
  color: #bde6ed;
}
.height-number input {
  width: 76px;
  min-height: 44px;
  box-sizing: border-box;
  padding: 0 6px;
  font: inherit;
  color: #e6fbff;
  background: #0a2130;
  border: 1px solid #4b7685;
  border-radius: 7px;
}
.fixed-height {
  color: #bde6ed;
}
@media (max-width: 580px), (orientation: landscape) and (max-height: 450px) {
  .build-height :deep(.icon-select) {
    flex-basis: 100%;
  }
}
</style>

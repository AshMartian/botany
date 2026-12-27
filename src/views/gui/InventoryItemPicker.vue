<script setup lang="ts">
import { computed, watch } from 'vue';
import { useInventoryStore, type InventoryItemWithPosition } from '@/stores/inventoryStore';
import IconSelect from './IconSelect.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = withDefaults(
  defineProps<{
    modelValue: string;
    label: string;
    filter: (item: InventoryItemWithPosition) => boolean;
    describe?: (item: InventoryItemWithPosition) => string;
    unavailable?: (item: InventoryItemWithPosition) => string;
    disabled?: boolean;
    empty?: string;
  }>(),
  { empty: 'No matching items in your backpack.' }
);
const emit = defineEmits<{ (e: 'update:modelValue', value: string): void }>();
const pack = useInventoryStore();
const items = computed(() =>
  pack.items.filter((i) => i.quantity > 0 && !i.equipped && props.filter(i))
);
const available = computed(() => items.value.filter((i) => !props.unavailable?.(i)));
const options = computed(() =>
  items.value.map((item) => ({
    value: item.stackId,
    label: item.flower?.name ?? item.name,
    item: item.id,
    description: [props.describe?.(item), `${item.quantity} in backpack`, props.unavailable?.(item)]
      .filter(Boolean)
      .join(' · '),
    disabled: !!props.unavailable?.(item),
  }))
);
// Losing, spending or moving a selected stack must never select another item.
watch(
  available,
  (list) => {
    if (props.modelValue && !list.some((i) => i.stackId === props.modelValue))
      emit('update:modelValue', '');
  },
  { immediate: true }
);
</script>
<template>
  <div class="inventory-picker">
    <div class="inventory-origin">
      <WorldBuildIcon name="pack" /><b>{{ label }}</b
      ><span>{{ items.length }}</span>
    </div>
    <IconSelect
      v-if="items.length"
      :model-value="modelValue"
      :label="label"
      :options="options"
      :disabled="disabled"
      :placeholder="available.length ? 'Choose from backpack…' : 'No compatible items'"
      @update:model-value="emit('update:modelValue', String($event))"
    />
    <p v-else>{{ empty }}</p>
    <small v-if="items.length">The item stays in your backpack until you confirm.</small>
  </div>
</template>
<style scoped>
.inventory-picker {
  display: grid;
  gap: 7px;
  min-width: 0;
}
.inventory-origin {
  display: flex;
  gap: 7px;
  align-items: center;
  font-size: 12px;
  color: #c8e5dc;
}
.inventory-origin span {
  margin-left: auto;
  border: 1px solid #43645c;
  border-radius: 12px;
  padding: 1px 7px;
}
:deep(.select-label) {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
p,
small {
  margin: 0;
  color: #a8c6bd;
  font: 12px/1.5 system-ui;
}
</style>

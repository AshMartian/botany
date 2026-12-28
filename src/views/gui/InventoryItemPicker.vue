<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useInventoryStore, type InventoryItemWithPosition } from '@/stores/inventoryStore';
import InventoryGrid from './InventoryGrid.vue';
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
const entries = computed(() =>
  pack.items
    .filter((i) => i.quantity > 0 && !i.equipped && props.filter(i))
    .map((item) => {
      const unavailable = props.unavailable?.(item);
      return {
        key: item.stackId,
        stack:item, position:item.position,
        id: item.id,
        name: item.flower?.name ?? item.name,
        quantity: item.quantity,
        icon: item.iconPath,
        description: [props.describe?.(item), unavailable].filter(Boolean).join(' · '),
        disabled: !!unavailable,
        unavailable,
      };
    })
);
const inspected = ref('');
const selected = computed(() =>
  entries.value.find((entry) => entry.key === props.modelValue && !entry.disabled)
);
const preview = computed(() => entries.value.find((entry) => entry.key === inspected.value));
const issues = computed(() => [
  ...new Set(entries.value.map((entry) => entry.unavailable).filter(Boolean)),
]);
function inspect(_name: string, key = '') {
  inspected.value = key;
}
function choose(key: string) {
  if (!props.disabled && entries.value.some((entry) => entry.key === key && !entry.disabled))
    emit('update:modelValue', key === props.modelValue ? '' : key);
}
// Losing, spending or moving a selected stack must never select another item.
watch(
  [selected, () => props.modelValue],
  ([entry, key]) => {
    if (key && !entry) emit('update:modelValue', '');
  },
  { immediate: true }
);
</script>
<template>
  <div class="inventory-picker">
    <div class="inventory-origin">
      <WorldBuildIcon name="pack" /><b>{{ label }}</b
      ><span>{{ entries.length }}</span>
    </div>
    <InventoryGrid
      v-if="entries.length"
      :selected="selected?.key"
      :label="label"
      :entries="entries"
      :disabled="disabled"
      @select="choose"
      @inspect="inspect"
    />
    <p v-else>{{ empty }}</p>
    <small v-if="preview && preview !== selected"
      ><b>{{ preview.name }}</b> {{ preview.description }}</small
    >
    <small v-if="selected" class="chosen"
      ><WorldBuildIcon name="check" /> <b>{{ selected.name }}</b> {{ selected.description }}</small
    >
    <small v-else-if="entries.length && !preview">{{
      entries.some((entry) => !entry.disabled)
        ? 'Choose an item. Confirm to use it.'
        : 'No compatible items'
    }}</small>
    <small v-if="issues.length && !preview" class="issue">{{ issues.join(' · ') }}</small>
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
p,
small {
  margin: 0;
  color: #a8c6bd;
  font: 12px/1.5 system-ui;
  overflow-wrap: anywhere;
}
.chosen {
  color: #98f1cd;
}
.chosen :deep(svg) {
  width: 16px;
  height: 16px;
  vertical-align: middle;
}
.issue {
  color: #ffcd97;
}
</style>

<script setup lang="ts">
import { validFlower, originKinds } from '@/models/biology/FlowerGenes';
import { fitsSocket, seedSize, type SocketSize } from '@/models/biology/HomePlanters';
import type { InventoryItemWithPosition } from '@/stores/inventoryStore';
import InventoryItemPicker from './InventoryItemPicker.vue';
const props = defineProps<{ modelValue: string; socket?: SocketSize; disabled?: boolean; specialty?: boolean }>();
const emit = defineEmits<{ (e: 'update:modelValue', value: string): void }>();
const isSeed = (i: InventoryItemWithPosition) =>
  i.id === 'flower_seed' &&
  !!i.stackId &&
  i.quantity === 1 &&
  i.stackable === false &&
  i.maxStackSize === 1 &&
  validFlower(i.flower);
const describe = (i: InventoryItemWithPosition) =>
  i.flower
    ? `${seedSize(i.flower)} · ${originKinds(i.flower).join(' × ')} · Gen ${i.flower.generation}`
    : '';
const unavailable = (i: InventoryItemWithPosition) =>
  i.flower && props.socket && !fitsSocket(i.flower, props.socket)
    ? `Needs a ${seedSize(i.flower).toLowerCase()} planter`
    : '';
</script>
<template>
  <InventoryItemPicker
    :model-value="modelValue"
    :label="specialty ? 'Specialty seeds' : 'Seeds in your backpack'"
    :filter="isSeed"
    :describe="describe"
    :unavailable="unavailable"
    :disabled="disabled"
    :empty="specialty ? 'Gather seeds in a living dome or Glasshouse Forest.' : 'No seeds in your backpack. Harvest a mature plant in a living dome or Glasshouse Forest to collect some.'"
    @update:model-value="emit('update:modelValue', $event)"
  />
</template>

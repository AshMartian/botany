<script setup lang="ts">
import { computed, watch } from 'vue';
import { useInventoryStore } from '@/stores/inventoryStore';
import { validFlower, originKinds } from '@/models/biology/FlowerGenes';
const props = defineProps<{ modelValue: string }>();
const emit = defineEmits<{ (e: 'update:modelValue', value: string): void }>();
const packet = computed({
  get: () => props.modelValue,
  set: (value: string) => emit('update:modelValue', value),
});
const pack = useInventoryStore();
const seeds = computed(() =>
  pack.items.flatMap((item) =>
    item.id === 'flower_seed' &&
    item.stackId &&
    item.quantity === 1 &&
    !item.stackable &&
    validFlower(item.flower)
      ? [{ id: item.stackId, genes: item.flower }]
      : []
  )
);
watch(seeds, (list) => {
  if (packet.value && !list.some((s) => s.id === packet.value)) packet.value = '';
});
</script>
<template>
  <select v-if="seeds.length" v-model="packet" aria-label="Choose a seed packet">
    <option value="">Choose a seed packet…</option>
    <option v-for="(s, i) in seeds" :key="s.id" :value="s.id">
      {{ i + 1 }} · {{ s.genes.name }} · {{ originKinds(s.genes).join(' × ') }} · G{{
        s.genes.generation
      }}
    </option>
  </select>
  <small v-else
    >Harvest mature plants in a living dome or Glasshouse Forest to collect seeds.</small
  >
</template>
<style scoped>
select {
  width: 100%;
  min-width: 0;
  background: #10292b;
  color: #d5f6e7;
  font: 13px system-ui;
  border: 1px solid #446963;
  padding: 8px;
  border-radius: 6px;
  text-overflow: ellipsis;
}
small {
  color: #b9d1c9;
  font: 12px/1.45 system-ui;
}
</style>

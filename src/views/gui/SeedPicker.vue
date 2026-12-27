<script setup lang="ts">
import { computed, watch } from 'vue';
import { useInventoryStore } from '@/stores/inventoryStore';
import { validFlower, originKinds } from '@/models/biology/FlowerGenes';
import { fitsSocket, seedSize, type SocketSize } from '@/models/biology/HomePlanters';
const props = defineProps<{ modelValue: string; socket?: SocketSize }>();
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
const compatible = (g: (typeof seeds.value)[number]['genes']) =>
  !props.socket || fitsSocket(g, props.socket);
const available = computed(() => seeds.value.filter((s) => compatible(s.genes)));
watch(available, (list) => {
  if (packet.value && !list.some((s) => s.id === packet.value)) packet.value = '';
});
</script>
<template>
  <select v-if="seeds.length" v-model="packet" aria-label="Choose a seed packet">
    <option value="">
      {{ available.length ? 'Choose a seed packet…' : 'No seeds fit this socket' }}
    </option>
    <option v-for="(s, i) in seeds" :key="s.id" :value="s.id" :disabled="!compatible(s.genes)">
      <template v-if="socket"
        >{{ compatible(s.genes) ? seedSize(s.genes) : 'Needs ' + seedSize(s.genes) }} ·
      </template>
      {{ i + 1 }} · {{ s.genes.name }} · {{ s.genes.pioneer ?? originKinds(s.genes).join(' × ') }} ·
      G{{ s.genes.generation }}
    </option>
  </select>
  <small v-if="seeds.length && !available.length"
    >Try a larger planter or use the grove floor, which accepts every size.</small
  >
  <small v-else-if="!seeds.length"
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

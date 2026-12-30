<script setup lang="ts">
import { computed } from 'vue';
import { storageTargets } from '@/models/machines/StorageGoals';
import { useProductionStore } from '@/stores/productionStore';
import { useColonyStore } from '@/stores/colonyStore';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import ResourceItemIcon from './ResourceItemIcon.vue';

const props = defineProps<{ id: string; overview?: boolean; selected?: string }>();
const production = useProductionStore(),
  colony = useColonyStore();
const targets = computed(() => {
  const rows = storageTargets(production.data, props.id);
  return props.overview || (!props.selected && rows.length === 1)
    ? rows
    : rows.filter((r) => r.item === props.selected);
});
const stock = computed(() => production.data.units[props.id]?.stock ?? {});
</script>
<template>
  <section v-if="targets.length || overview" aria-label="Storage targets">
    <strong v-if="overview">Keep stocked</strong>
    <small v-if="!targets.length">Open a Replicator and choose Orders → Keep stocked.</small>
    <div
      v-for="target in targets"
      :key="target.owner"
      class="shelf-target"
      data-testid="shelf-target"
    >
      <ResourceItemIcon :item="target.item" decorative />
      <div>
        <strong
          >{{ getItemDisplayName(target.item) }} · {{ stock[target.item] ?? 0 }} /
          {{ target.target }}</strong
        >
        <small>{{ colony.data.names[target.owner] || 'Replicator' }} · {{ target.status }}</small>
      </div>
    </div>
  </section>
</template>
<style scoped>
section {
  display: grid;
  gap: 6px;
}
.shelf-target {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #92f3e0;
}
.shelf-target small {
  display: block;
  color: #b4d4df;
}
</style>

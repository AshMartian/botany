<script setup lang="ts">
import type { SupplyOrder } from '@/models/machines/FactoryBays';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import ResourceItemIcon from './ResourceItemIcon.vue';
import { computed } from 'vue';
const props = defineProps<{ jobs?: SupplyOrder[] }>();
const rows = computed(() =>
  props.jobs?.flatMap((job) => {
    const recipe = CraftingRegistry.getById(job.recipeId);
    return recipe ? [{ recipe, batches: job.batches, paused: job.paused }] : [];
  })
);
const next = computed(() => rows.value?.find((row) => !row.paused));
</script>
<template>
  <details v-if="rows?.length" class="upcoming">
    <summary>
      {{ next ? 'Up next · ' + next.recipe.name : 'Paused · ' + rows[0].recipe.name
      }}{{ rows.length > 1 ? ' + ' + (rows.length - 1) : '' }}
    </summary>
    <div v-for="(r, i) in rows" :key="i">
      <ResourceItemIcon :item="r.recipe.outputItemId" decorative />
      {{ r.paused ? 'Paused · ' : '' }}{{ r.recipe.name }} · {{ r.batches }}
      {{ r.batches === 1 ? 'batch' : 'batches' }}
    </div>
    <small>Stopping the order clears this machine’s queue. Buffered items stay here.</small>
  </details>
</template>
<style scoped>
.upcoming {
  color: #bce4f3;
  font-size: 13px;
  text-align: left;
  grid-column: 1/-1;
}
.upcoming summary {
  cursor: pointer;
  line-height: 1.4;
  padding-block: 12px;
}
.upcoming div {
  display: flex;
  gap: 5px;
  align-items: center;
}
.upcoming :deep(img) {
  width: 18px;
  height: 18px;
}
</style>

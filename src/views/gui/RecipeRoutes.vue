<script setup lang="ts">
import { computed } from 'vue';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
import { waterInlet } from '@/models/machines/PipeMedia';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { recipeInputs } from '@/models/machines/Production';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import ResourceItemIcon from './ResourceItemIcon.vue';
import InfoTooltip from './InfoTooltip.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
const props = defineProps<{
  recipeId: string;
  stock?: Record<string, number>;
  loads?: Record<string, number>;
  disabled?: boolean;
  draft?: boolean;
  waterPipe?: string;
}>();
defineEmits<{
  pipe: [];
  route: [item: string, inbound: boolean];
  load: [item: string, quantity: number];
}>();
const inlet = computed(() => {
  if (!props.waterPipe) return;
  const line = waterInlet(useProductionStore().data.lines, props.waterPipe);
  if (!line) return;
  if (line.paused) return 'Paused';
  const c = useMachineStore().irrigation.get(props.waterPipe);
  return c?.litresPerMinute
    ? Number(c.litresPerMinute.toFixed(2)) + ' L/min'
    : (c?.status ?? 'Connected');
});
const recipe = computed(() => CraftingRegistry.getById(props.recipeId));
const inputs = computed(() => Object.entries(recipeInputs(props.recipeId)));
</script>
<template>
  <section
    v-if="recipe"
    class="recipe-routes"
    :aria-label="draft ? 'Draft recipe connections' : 'Recipe connections'"
    data-testid="recipe-routes"
  >
    <header>
      <span>{{ draft ? 'Draft routing' : 'Routing' }}</span
      ><InfoTooltip
        label="Routing information"
        text="Feed brings items by conveyor. Send routes output. Save a batch order to start production. A water pipe supplies only what the active recipe needs."
      />
    </header>
    <div v-for="[item, quantity] in inputs" :key="item" class="route-row" :data-resource="item">
      <div class="route-resource">
        <ResourceItemIcon :item="item" decorative /><span
          ><b>{{ getItemDisplayName(item) }}</b
          ><small>{{ stock?.[item] ?? 0 }} / {{ quantity }} buffered</small>
          <small v-if="item === 'water' && inlet">{{ inlet }}</small></span
        >
      </div>
      <button
        v-if="waterPipe && item === 'water'"
        type="button"
        class="pipe-in"
        :aria-label="inlet ? 'Edit pipe to Replicator' : 'Pipe water to Replicator'"
        @click="$emit('pipe')"
      >
        <WorldBuildIcon name="pipe" />{{ inlet ? 'Edit pipe' : 'Pipe' }}
      </button>
      <button
        type="button"
        :aria-label="`Feed ${stock?.[item] ?? 0} / ${quantity} ${getItemDisplayName(item)}`"
        @click="$emit('route', item, true)"
      >
        <WorldBuildIcon :name="waterPipe && item === 'water' ? 'belt' : 'load'" />{{
          waterPipe && item === 'water' ? 'Belt' : 'Feed'
        }}
      </button>
      <button
        v-if="(loads?.[item] ?? 0) > 0"
        type="button"
        :disabled="disabled"
        :aria-label="`Load ${loads![item]} ${getItemDisplayName(item)}`"
        @click="$emit('load', item, loads![item])"
      >
        Load {{ loads![item] }}
      </button>
    </div>
    <div class="route-row output" :data-resource="recipe.outputItemId">
      <div class="route-resource">
        <ResourceItemIcon :item="recipe.outputItemId" decorative /><span
          ><b>{{ getItemDisplayName(recipe.outputItemId) }}</b
          ><small>{{ recipe.outputQuantity }} / batch</small></span
        >
      </div>
      <button
        type="button"
        :aria-label="`Send ${recipe.outputQuantity} ${getItemDisplayName(recipe.outputItemId)}`"
        @click="$emit('route', recipe.outputItemId, false)"
      >
        <WorldBuildIcon name="belt" />Send
      </button>
    </div>
  </section>
</template>
<style scoped>
.recipe-routes {
  display: grid;
  gap: 7px;
  min-width: 0;
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: #abc6d0;
  font-size: 12px;
}
.route-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 6px;
  padding: 7px;
  border: 1px solid #345361;
  border-radius: 7px;
  background: #102735;
  min-width: 0;
}
.route-resource {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.route-resource span {
  display: grid;
  gap: 3px;
  min-width: 0;
  overflow-wrap: anywhere;
}
b {
  font-size: 12px;
  font-weight: 500;
  color: #e4f0f6;
}
small {
  font-size: 11px;
  color: #abc6d0;
  font-variant-numeric: tabular-nums;
}
.route-resource :deep(img) {
  width: 28px;
  height: 28px;
}
.route-row button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 44px;
  min-width: 44px;
  padding: 6px 9px;
  background: #173445;
  color: #e4f0f6;
  border: 1px solid #416279;
  border-radius: 6px;
  font: 12px system-ui;
  cursor: pointer;
  white-space: nowrap;
}
.route-row:has(.pipe-in) {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.route-row:has(.pipe-in):has(button:nth-of-type(3)) {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.route-row:has(.pipe-in) button {
  padding-inline: 3px;
  gap: 3px;
  white-space: normal;
}
.route-row:has(.pipe-in) .route-resource {
  grid-column: 1 / -1;
}
.route-row .pipe-in {
  color: #79e4fb;
  border-color: #55afbf;
}
.route-row button:disabled {
  opacity: 0.45;
  cursor: default;
}
.route-row button:focus-visible {
  outline: 2px solid #79e4fb;
  outline-offset: 2px;
}
</style>

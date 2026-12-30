<script setup lang="ts">
import { computed } from 'vue';
import { recipeOutputs, CraftingRegistry } from '@/models/building/CraftingRecipe';
import { recipeInputs } from '@/models/machines/Production';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import ResourceItemIcon from './ResourceItemIcon.vue';
import InfoTooltip from './InfoTooltip.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
const props = defineProps<{
  recipeId: string;
  stock?: Record<string, number>;
  loads?: Record<string, number>;
  takes?: Record<string, number>;
  disabled?: boolean;
  draft?: boolean;
}>();
defineEmits<{
  take: [item: string, quantity: number];
  route: [item: string, inbound: boolean];
  load: [item: string, quantity: number];
}>();
const recipe = computed(() => CraftingRegistry.getById(props.recipeId));
const outputs = computed(() => (recipe.value ? Object.entries(recipeOutputs(recipe.value)) : []));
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
        text="Set a batch order or a repeat recipe to start production. Feed selects an input; Send selects one output. Route every co-product to keep the line moving. These controls open the existing route editor without moving inventory."
      />
    </header>
    <div v-for="[item, quantity] in inputs" :key="item" class="route-row" :data-resource="item">
      <div class="route-resource">
        <ResourceItemIcon :item="item" decorative /><span
          ><b>{{ getItemDisplayName(item) }}</b
          ><small>{{ stock?.[item] ?? 0 }} / {{ quantity }} buffered</small></span
        >
      </div>
      <button
        type="button"
        :aria-label="`Feed ${stock?.[item] ?? 0} / ${quantity} ${getItemDisplayName(item)}`"
        @click="$emit('route', item, true)"
      >
        <WorldBuildIcon name="load" />Feed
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
    <div
      v-for="[item, quantity] in outputs"
      :key="item"
      class="route-row output"
      :data-resource="item"
    >
      <div class="route-resource">
        <ResourceItemIcon :item="item" decorative /><span
          ><b>{{ getItemDisplayName(item) }}</b
          ><small>{{ stock?.[item] || 0 }} ready · {{ quantity }} / batch</small></span
        >
      </div>
      <button
        type="button"
        :aria-label="`Send ${quantity} ${getItemDisplayName(item)}`"
        @click="$emit('route', item, false)"
      >
        <WorldBuildIcon name="belt" />Send
      </button>
      <button
        v-if="takes && stock?.[item]"
        type="button"
        :disabled="disabled || !takes[item]"
        :aria-label="
          takes[item]
            ? 'Take ' + takes[item] + ' ' + getItemDisplayName(item) + ' to pack'
            : 'Pack full'
        "
        @click="$emit('take', item, takes[item])"
      >
        {{ takes[item] ? 'Take ' + takes[item] : 'Pack full' }}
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
.route-row button:disabled {
  opacity: 0.45;
  cursor: default;
}
.route-row button:focus-visible {
  outline: 2px solid #79e4fb;
  outline-offset: 2px;
}
</style>

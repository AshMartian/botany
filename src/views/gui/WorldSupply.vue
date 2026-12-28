<script setup lang="ts">
import WorldBuildIcon from './WorldBuildIcon.vue';
import { computed } from 'vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useProductionStore } from '@/stores/productionStore';
import { materialCounts } from '@/models/machines/MaterialAccess';
import { planMaterials } from '@/models/machines/Progression';
import { productionItem, productionItemIds } from '@/models/machines/Production';
import { gatheringAdvice } from '@/models/machines/AutomationGuidance';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';

const props = defineProps<{ cost: Record<string, number>; locked: boolean }>();
const emit = defineEmits<{
  (e: 'make', recipe: string, batches: number): void;
  (e: 'survey'): void;
}>();
const materials = useMaterialStore(),
  inventory = useInventoryStore(),
  production = useProductionStore(),
  buildings = useBuildingStore();
const names = productionItemIds().map((id) => ({ id, name: productionItem(id).name }));
const plan = computed(() => {
  const stock = materialCounts(inventory.items, production.data, materials.sources());
  return planMaterials(
    props.cost,
    Object.fromEntries(names.map(({ id, name }) => [name, stock[id] ?? 0])),
    {},
    // Alternator-based wind construction is the silicon-free first grid.
    props.cost.Alternator ? 'field-bootstrap' : 'deposits'
  );
});
const steps = computed(() =>
  plan.value.steps.map(({ recipeId, batches }) => {
    const recipe = CraftingRegistry.getById(recipeId);
    if (!recipe) throw Error('Unknown supply recipe ' + recipeId);
    const count = Math.min(100, batches);
    const amount = buildings.canCraftRecipe(recipeId, count).ok ? count : 1;
    return { recipe, batches, amount, check: buildings.canCraftRecipe(recipeId, amount) };
  })
);
</script>
<template>
  <section aria-label="Supply steps" class="supply">
    <h3>Supply plan</h3>
    <p>Make missing inputs in order. Recipe totals include whole batches and usable leftovers.</p>
    <div v-for="(count, name) in plan.gather" :key="name" class="gather-step">
      <strong>Gather {{ count }} {{ name }}</strong>
      <p>{{ gatheringAdvice(String(name)) }}</p>
    </div>
    <button v-if="Object.keys(plan.gather).length" :disabled="locked" @click="emit('survey')">
      <WorldBuildIcon name="survey" />
      Open Terr-A resource console
    </button>
    <div class="row" v-for="{ recipe, batches, amount, check } in steps" :key="recipe.id">
      <strong>{{ recipe.name }} × {{ batches }}</strong>
      <span v-for="(q, name) in recipe.inputs" :key="name">{{ q * batches }} {{ name }}</span>
      <span
        >→ {{ recipe.outputQuantity * batches }}
        {{ productionItem(recipe.outputItemId).name }}</span
      >
      <button v-if="check.ok" :disabled="locked" @click="emit('make', recipe.id, amount)">
        <WorldBuildIcon name="build" />
        Craft × {{ amount }}
      </button>
      <small v-else>{{ check.reason }} Complete the earlier input steps first.</small>
    </div>
  </section>
</template>
<style scoped>
.supply {
  min-width: 0;
  overflow-wrap: anywhere;
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid #426078;
}
h3,
p {
  margin: 6px 0;
}
.gather-step {
  margin: 10px 0;
}
strong {
  color: #9cecff;
}
</style>

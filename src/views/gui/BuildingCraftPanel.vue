<script setup lang="ts">
import { computed, ref } from 'vue';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useBuildingInspectorStore } from '@/stores/buildingInspectorStore';
import { useMaterialStore } from '@/stores/materialStore';
import { STORAGE_ACCESS_RADIUS } from '@/models/machines/MaterialAccess';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import { ingredientId } from '@/models/machines/FactoryBays';
import IconSelect from './IconSelect.vue';
import QuantityControl from './QuantityControl.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
const props = defineProps<{ site: PlacedBuildingData }>();
const buildings = useBuildingStore(),
  materials = useMaterialStore(),
  inspector = useBuildingInspectorStore();
const draft = computed(() => inspector.session(props.site.id).craft);
const recipes = computed(() =>
  buildings.availableRecipes.filter((r) => !r.retired && !r.poweredOnly && !r.requiresFactory)
);
// Resolve a default for display, without writing over the player's retained choice.
const recipeId = computed({
  get: () => draft.value.recipe || recipes.value[0]?.id || '',
  set: (value: string) => {
    draft.value.recipe = value;
  },
});
const recipe = computed(() => recipes.value.find((r) => r.id === recipeId.value));
const batches = computed({
  get: () => draft.value.batches,
  set: (value: number) => {
    draft.value.batches = value;
  },
});
const choices = computed(() =>
  recipes.value.map((r) => ({
    value: r.id,
    label: r.name,
    item: r.outputItemId,
    description: r.description,
  }))
);
const saving = ref(false),
  message = ref('');
const check = computed(() => buildings.canCraftRecipe(recipeId.value, batches.value));
const inputs = computed(() =>
  Object.entries(recipe.value?.inputs ?? {}).map(([name, perBatch]) => ({
    name,
    item: ingredientId(name),
    perBatch,
    total: perBatch * batches.value,
    available: materials.count(name),
  }))
);
async function craft() {
  if (
    props.site.blueprintId !== 'replicator_01' ||
    saving.value ||
    materials.pending ||
    !check.value.ok
  )
    return;
  const id = props.site.id,
    selected = recipeId.value,
    amount = batches.value;
  saving.value = true;
  message.value = '';
  try {
    const result = await buildings.craftRecipe(selected, amount);
    if (props.site.id === id) message.value = result.message;
  } catch (error) {
    if (props.site.id === id)
      message.value =
        error instanceof Error
          ? error.message
          : 'Could not save crafting. Check inventory before retrying.';
  } finally {
    saving.value = false;
  }
}
</script>
<template>
  <section class="building-craft" aria-label="Manual crafting">
    <template v-if="site.blueprintId === 'replicator_01'">
      <p>Craft directly to your pack. Powered batch orders are in Operate.</p>
      <IconSelect
        :model-value="recipeId"
        label="Craft recipe"
        :options="choices"
        :disabled="saving"
        @change="recipeId = String($event)"
      />
      <QuantityControl
        v-model="batches"
        label="Craft batches"
        :min="1"
        :max="100"
        :increments="[5, 10, 100]"
        :disabled="saving"
      />
      <label class="storage-toggle"
        ><input
          v-model="materials.useStorage"
          type="checkbox"
          :disabled="saving || materials.pending"
        />Use Storage Zones within {{ STORAGE_ACCESS_RADIUS }} m</label
      >
      <div v-if="recipe" class="diagram" aria-label="Craft requirements">
        <div v-for="input in inputs" :key="input.item" class="ingredient">
          <ResourceItemIcon :item="input.item" decorative />
          <span
            >{{ input.name
            }}<small>{{ input.perBatch }} / batch · {{ input.available }} available</small></span
          >
          <b>{{ input.total }} needed</b>
        </div>
        <div class="ingredient output">
          <ResourceItemIcon :item="recipe.outputItemId" decorative /><span
            >{{ getItemDisplayName(recipe.outputItemId)
            }}<small>{{ recipe.outputQuantity }} / batch → pack</small></span
          ><b>{{ recipe.outputQuantity * batches }} output</b>
        </div>
      </div>
      <button
        class="craft"
        type="button"
        :disabled="saving || materials.pending || !recipe || !check.ok"
        @click="craft"
      >
        {{ saving ? 'Saving craft…' : 'Craft to pack' }}
      </button>
      <p v-if="!check.ok && !message" class="reason">{{ check.reason }}</p>
      <p role="status" aria-live="polite">{{ message }}</p>
    </template>
    <p v-else>
      Manual crafting is available at a Replicator. Use Operate for this building’s powered work.
    </p>
  </section>
</template>
<style scoped>
.building-craft {
  display: grid;
  gap: 12px;
  min-width: 0;
  color: #d9eff8;
  font: 14px system-ui;
}
p {
  margin: 0;
  line-height: 1.5;
}
.storage-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  cursor: pointer;
}
.storage-toggle input {
  width: 22px;
  height: 22px;
}
.diagram {
  display: grid;
  gap: 8px;
}
.ingredient {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 8px;
  background: #112d3d;
  border-radius: 7px;
}
.ingredient span {
  flex: 1;
  min-width: 95px;
}
.ingredient small {
  display: block;
  color: #b9d0dc;
}
.output {
  border: 1px solid #5cbaab;
}
.reason {
  color: #ffd391;
}
.craft {
  min-height: 44px;
  min-width: 44px;
  border: 1px solid #72d7d3;
  background: #174958;
  color: #ddffff;
  border-radius: 7px;
  cursor: pointer;
  font: 600 14px system-ui;
}
.craft:disabled {
  opacity: 0.55;
  cursor: default;
}
</style>

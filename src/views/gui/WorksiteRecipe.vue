<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMaterialStore } from '@/stores/materialStore';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import { gatheringAdvice } from '@/models/machines/AutomationGuidance';
import { workAt } from '@/models/machines/Worksite';
import { worksiteDelivery } from '@/models/machines/WorksiteDelivery';
import type { WorksiteTarget } from './hubNavigation';
import ResourceItemIcon from './ResourceItemIcon.vue';
import { manualCraft } from './manualCraft';
import QuantityControl from './QuantityControl.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import BuildAction from './BuildAction.vue';
import ResourceRecipeGuide from './ResourceRecipeGuide.vue';
import { ingredientId } from '@/models/machines/FactoryBays';

const props = defineProps<{ target: WorksiteTarget }>();
const emit = defineEmits<{ close: [] }>();
const buildings = useBuildingStore();
const production = useProductionStore();
const inventory = useInventoryStore();
const materials = useMaterialStore();
const title = computed(() => getItemDisplayName(props.target.item));
const shortage = computed(() => {
  const site = workAt(production.data, props.target.siteId);
  if (!site || site.sealing) return 0;
  const rows = worksiteDelivery(
    site,
    production.data,
    inventory.items,
    props.target.packOnly ? [] : materials.sources()
  );
  const row = rows.find((r) => r.item === props.target.item);
  return row ? row.need - row.send : 0;
});
const recipes = computed(() =>
  buildings.availableRecipes.filter(
    (r) => r.outputItemId === props.target.item && !('retired' in r && r.retired)
  )
);
const recommended = (yieldPerBatch: number) =>
  Math.min(100, Math.ceil(shortage.value / yieldPerBatch));
// Prefer an affordable route, then the standard recipe over a specialised ore or ice route.
// Keep the choice stable when inventory changes during crafting.
const selected = ref(
  (
    recipes.value.find((r) => buildings.canCraftRecipe(r.id, recommended(r.outputQuantity)).ok) ??
    recipes.value.find((r) => !r.tags.includes('Ore') && !r.tags.includes('Polar')) ??
    recipes.value[0]
  )?.id
);
const recipe = computed(() => recipes.value.find((r) => r.id === selected.value));
const batches = ref(1);
const busy = ref(false);
const message = ref('');
const ingredient = ref<{ item: string; amount: number } | null>(null);
const ingredientBusy = ref(false);
let ingredientTrigger: HTMLButtonElement | null = null;
function inspectIngredient(name: string, amount: number, event: Event) {
  if (busy.value) return;
  const row = (event.currentTarget as HTMLElement).closest('tr');
  ingredientTrigger = row?.querySelector('button') ?? null;
  ingredient.value = { item: ingredientId(name), amount: Math.max(1, amount) };
}
async function returnFromIngredient() {
  ingredient.value = null;
  await nextTick();
  ingredientTrigger?.focus();
}
watch(
  [recipe, shortage],
  () => {
    if (!ingredient.value && recipe.value && shortage.value)
      batches.value = recommended(recipe.value.outputQuantity);
  },
  { immediate: true, flush: 'sync' }
);
const valid = computed(
  () => Number.isInteger(batches.value) && batches.value >= 1 && batches.value <= 100
);
const output = computed(() =>
  valid.value && recipe.value ? recipe.value.outputQuantity * (permission.value?.amount || batches.value) : 0
);
const ingredients = computed(() =>
  !valid.value || !recipe.value
    ? []
    : Object.entries(recipe.value.inputs).map(([name, perBatch]) => {
        const need = perBatch * batches.value;
        const have = materials.count(name);
        return { name, need, have, missing: Math.max(0, need - have) };
      })
);
const permission = computed(
  () => recipe.value && manualCraft(recipe.value, batches.value)
);
async function craft() {
  if (busy.value || !recipe.value || !shortage.value || !permission.value?.ok) return;
  busy.value = true;
  message.value = '';
  try {
    const result = await buildings.craftRecipe(recipe.value.id, permission.value.amount);
    message.value = result.message;
    if (result.success && !shortage.value) emit('close');
  } catch {
    message.value = 'Crafting failed. Check your pack before retrying.';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="site-craft" data-testid="worksite-recipe">
    <header>
      <ResourceItemIcon :item="target.item" decorative />
      <div>
        <small>{{ shortage ? shortage + ' short for this build' : 'No more needed' }}</small>
        <h2 id="site-recipe-title">{{ title }}</h2>
      </div>
      <button
        type="button"
        aria-label="Close recipe"
        :disabled="busy || ingredientBusy"
        @click="emit('close')"
      >
        <WorldBuildIcon name="cancel" />
      </button>
    </header>
    <ResourceRecipeGuide
      v-if="ingredient"
      :item="ingredient.item"
      :amount="ingredient.amount"
      :return-label="title"
      @back="returnFromIngredient"
      @pending="ingredientBusy = $event"
    />
    <div v-show="!ingredient">
      <template v-if="!shortage"
        ><p role="status">This site no longer needs you to make this item.</p></template
      >
      <template v-else-if="recipe">
        <div :data-testid="'recipe-card-' + recipe.id">
          <div v-if="recipes.length > 1" class="routes" aria-label="Recipe choices">
            <button
              v-for="r in recipes"
              :key="r.id"
              :aria-pressed="selected === r.id"
              :disabled="busy"
              @click="
                selected = r.id;
                message = '';
              "
            >
              {{ r.name }}
            </button>
          </div>
          <strong v-else>{{ recipe.name }}</strong>
          <div class="amount">
            <QuantityControl
              v-model="batches"
              label="Craft batches"
              resettable
              :min="1"
              :max="100"
              :increments="[]"
              :disabled="busy"
            />
            <div class="yield" aria-live="polite" v-if="output">
              <strong>Makes {{ output }}</strong>
              <small v-if="output > shortage">{{ output - shortage }} extra in pack</small>
              <small v-else-if="output < shortage">{{ shortage - output }} still needed</small>
              <small v-else>Exact quantity</small>
            </div>
          </div>
          <table v-if="valid" aria-label="Recipe ingredients">
            <thead>
              <tr>
                <th>Ingredient</th>
                <th>Need</th>
                <th>Have</th>
                <th>Missing</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="i in ingredients"
                :key="i.name"
                @click="inspectIngredient(i.name, i.missing || i.need, $event)"
              >
                <th scope="row">
                  <button
                    type="button"
                    :aria-label="'How to make ' + i.name"
                    :disabled="busy"
                    @click.stop="inspectIngredient(i.name, i.missing || i.need, $event)"
                  >
                    <ResourceItemIcon :item="i.name" decorative />{{ i.name }}
                  </button>
                </th>
                <td>{{ i.need }}</td>
                <td>{{ i.have }}</td>
                <td :class="{ short: i.missing }">{{ i.missing || 'Ready' }}</td>
              </tr>
            </tbody>
          </table>
          <small>{{
            materials.useStorage
              ? 'Have includes pack and nearby storage.'
              : 'Using your pack only.'
          }}</small>
          <p
            role="status"
            v-if="message || (!permission?.ok && permission?.reason !== 'Insufficient resources.')"
          >
            {{ message || permission?.reason }}
          </p>
          <BuildAction
            class="craft"
            :data-testid="'craft-button-' + recipe.id"
            :title="permission?.title"
            :disabled="busy || !permission?.ok || !valid"
            @click="craft"
          >
            <WorldBuildIcon name="build" />{{
              busy ? 'Crafting…' : 'Craft ' + title + ' × ' + (output || '–')
            }}
          </BuildAction>
        </div>
      </template>
      <template v-else>
        <strong>Where to find {{ title }}</strong>
        <p>{{ gatheringAdvice(title) }}</p>
      </template>
    </div>
  </section>
</template>

<style scoped>
.site-craft {
  font:
    14px/1.4 system-ui,
    sans-serif;
  color: #e5f6ff;
  padding: 18px;
  text-align: left;
}
.site-craft header,
.amount,
.routes,
.site-craft button,
th span {
  display: flex;
  align-items: center;
  gap: 10px;
}
.site-craft header {
  border-bottom: 1px solid #325165;
  padding-bottom: 12px;
  margin-bottom: 14px;
}
.site-craft h2 {
  font-size: 19px;
  margin: 0;
  line-height: 1.25;
}
.site-craft small {
  color: #b4cfdc;
  font-size: 12px;
}
.site-craft header small,
.site-craft .short {
  color: #ffcd84;
}
.site-craft button {
  min-height: 44px;
  min-width: 44px;
  padding: 6px 10px;
  justify-content: center;
  font: inherit;
  border-radius: 8px;
  cursor: pointer;
  background: #112e40;
  color: inherit;
  border: 1px solid #456479;
}
.site-craft header button {
  margin-left: auto;
}
.site-craft button:disabled {
  opacity: 0.55;
  cursor: default;
}
.site-craft button:focus-visible {
  outline: 2px solid #8ce9ff;
}
.site-craft button[aria-pressed='true'] {
  border-color: #89dff1;
  color: #89dff1;
}
.routes {
  flex-wrap: wrap;
}
.routes button {
  flex: 1;
}
.amount {
  margin: 14px 0;
  gap: 20px;
}
.amount .quantity-control {
  max-width: 200px;
}
.yield {
  display: grid;
  align-self: flex-end;
  padding-bottom: 4px;
}
.yield strong {
  font-size: 16px;
  color: #9deaca;
}
.site-craft table {
  width: 100%;
  border-collapse: collapse;
  text-align: center;
  font-variant-numeric: tabular-nums;
  margin-bottom: 8px;
}
.site-craft th,
.site-craft td {
  font-weight: 500;
  padding: 8px 3px;
  border-bottom: 1px solid #294052;
}
.site-craft th:first-child {
  text-align: left;
}
.site-craft thead {
  font-size: 12px;
  color: #b4cfdc;
}
.site-craft td:last-child {
  font-weight: 700;
  color: #9deaca;
}
.site-craft td.short {
  color: #ffcd84;
  background: #eebd6812;
}
.site-craft th img {
  width: 26px;
  height: 26px;
}
.site-craft tbody th button {
  padding: 4px;
  border: 0;
  background: transparent;
  text-align: left;
  justify-content: flex-start;
  width: 100%;
}
.site-craft tbody tr {
  cursor: pointer;
}
.site-craft .craft {
  margin-top: 16px;
  width: 100%;
  font-weight: 600;
}
@media (max-width: 420px) {
  .site-craft {
    padding: 12px;
    font-size: 13px;
  }
  .amount {
    gap: 8px;
  }
  th span {
    gap: 4px;
  }
}
</style>

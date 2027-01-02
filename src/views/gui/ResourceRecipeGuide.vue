<script setup lang="ts">
import { computed, nextTick, ref, watch, onMounted } from 'vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMaterialStore } from '@/stores/materialStore';
import { ingredientId } from '@/models/machines/FactoryBays';
import { gatheringAdvice } from '@/models/machines/AutomationGuidance';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import { CraftingRegistry, recipeOutputs } from '@/models/building/CraftingRecipe';
import { FabricationCatalog } from '@/models/building/FabricationCatalog';
import { orderRecipes } from '@/models/building/BuildJourney';
import ResourceItemIcon from './ResourceItemIcon.vue';
import { manualCraft } from './manualCraft';
import QuantityControl from './QuantityControl.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import BuildAction from './BuildAction.vue';

/** amount is additional output to make, not a target balance; callers pass their missing quantity. */
const props = withDefaults(
  defineProps<{
    item: string;
    amount: number;
    returnLabel: string;
    enabled?: boolean;
    stationId?: string;
  }>(),
  { enabled: true }
);
const emit = defineEmits<{ back: []; pending: [value: boolean] }>();
const buildings = useBuildingStore(),
  materials = useMaterialStore();
type Step = { item: string; amount: number; recipe: string; batches: number };
const stack = ref<Step[]>([]),
  saving = ref(false),
  message = ref(''),
  notice = ref('');
const heading = ref<HTMLElement>();
const root = ref<HTMLElement>();
watch(saving, (value) => emit('pending', value), { flush: 'sync' });
defineExpose({ pending: saving });
const current = computed(() => stack.value[stack.value.length - 1]);
const title = computed(() => getItemDisplayName(current.value?.item ?? props.item));
// Manual availability remains authoritative; factory-only entries are advice, never paid actions.
const knownRecipes = computed(() => [
  ...buildings.availableRecipes,
  ...CraftingRegistry.getAllRecipes().filter(
    (r) =>
      (r.poweredOnly || r.requiresFactory || r.automationOnly) &&
      !buildings.availableRecipes.some((available) => available.id === r.id)
  ),
]);
const routes = computed(() =>
  orderRecipes(
    knownRecipes.value.filter(
      (r) => !r.retired && recipeOutputs(r)[current.value?.item ?? ingredientId(props.item)]
    )
  )
);
const recipe = computed(() => routes.value.find((r) => r.id === current.value?.recipe));
const wholeAmount = (n: number) => (Number.isFinite(n) ? Math.max(1, Math.ceil(n)) : 1);
function step(item: string, amount: number): Step {
  const id = ingredientId(item),
    need = wholeAmount(amount);
  const choices = orderRecipes(
    knownRecipes.value.filter((r) => !r.retired && recipeOutputs(r)[id])
  );
  const chosen =
    choices.find(
      (r) =>
        !r.poweredOnly &&
        !r.requiresFactory &&
        !r.automationOnly &&
        buildings.canCraftRecipe(
          r.id,
          Math.min(100, Math.ceil(need / recipeOutputs(r)[id])),
          props.stationId
        ).ok
    ) ??
    choices.find((r) => !r.poweredOnly && !r.requiresFactory && !r.automationOnly) ??
    choices[0];
  return {
    item: id,
    amount: need,
    recipe: chosen?.id ?? '',
    batches: chosen ? Math.min(100, Math.ceil(need / recipeOutputs(chosen)[id])) : 1,
  };
}
watch(
  () => [props.item, props.amount],
  () => {
    stack.value = [step(props.item, props.amount)];
    message.value = '';
    notice.value = '';
  },
  { immediate: true }
);
const valid = computed(
  () =>
    !!current.value &&
    Number.isInteger(current.value.batches) &&
    current.value.batches >= 1 &&
    current.value.batches <= 100
);
const machineOnly = computed(
  () =>
    !!(recipe.value?.poweredOnly || recipe.value?.requiresFactory || recipe.value?.automationOnly)
);
const machineOrder = computed(() => {
  const r = recipe.value;
  return r?.automationOnly
    ? FabricationCatalog.handRequirement(
        r,
        Infinity,
        () => true,
        (id) => buildings.availableBlueprints.find((bp) => bp.id === id)?.name ?? id
      )
    : undefined;
});
const permission = computed(() =>
  recipe.value && valid.value
    ? manualCraft(recipe.value, current.value.batches, props.stationId)
    : { ok: false, amount: 0, title: undefined, reason: 'Choose 1–100 whole batches.' }
);
const output = computed(() =>
  recipe.value && current.value && valid.value
    ? recipeOutputs(recipe.value)[current.value.item] *
      (permission.value.amount || current.value.batches)
    : 0
);
const inputs = computed(() =>
  recipe.value && current.value && valid.value
    ? Object.entries(recipe.value.inputs).map(([name, quantity]) => {
        const need = quantity * current.value.batches,
          have = materials.count(name, props.stationId);
        return {
          name,
          id: ingredientId(name),
          need,
          have,
          reserved: materials.reservedCraft(name, props.stationId),
          missing: Math.max(0, need - have),
        };
      })
    : []
);
function choose(id: string) {
  if (!current.value || saving.value || current.value.recipe === id) return;
  current.value.recipe = id;
  const r = routes.value.find((r) => r.id === id);
  if (r)
    current.value.batches = Math.min(
      100,
      Math.ceil(current.value.amount / recipeOutputs(r)[current.value.item])
    );
  message.value = '';
}
async function focusHeading() {
  await nextTick();
  heading.value?.focus({ preventScroll: true });
  // Replacing an ingredient view must not inherit the previous quote's scroll offset.
  for (let parent = root.value?.parentElement; parent; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) {
      parent.scrollTop +=
        (root.value?.getBoundingClientRect().top ?? 0) - parent.getBoundingClientRect().top;
      break;
    }
  }
}
onMounted(() => {
  void focusHeading();
});
function navigate(item: string, amount: number) {
  if (saving.value) return;
  if (stack.value.some((s) => s.item === ingredientId(item))) {
    notice.value = 'This ingredient is already in this recipe path. Go Back to review it.';
    return;
  }
  if (stack.value.length >= 12) {
    notice.value = 'Recipe path limit reached. Go Back to review earlier steps.';
    return;
  }
  stack.value.push(step(item, amount));
  message.value = '';
  notice.value = '';
  void focusHeading();
}
function back() {
  if (saving.value) return;
  message.value = '';
  notice.value = '';
  if (stack.value.length > 1) {
    stack.value.pop();
    void focusHeading();
  } else emit('back');
}
async function craft() {
  if (
    saving.value ||
    !props.enabled ||
    materials.pending ||
    machineOnly.value ||
    !permission.value?.ok ||
    !recipe.value ||
    !current.value
  )
    return;
  const context = current.value,
    id = recipe.value.id,
    batches = permission.value.amount;
  saving.value = true;
  message.value = '';
  try {
    const result = await (props.stationId
      ? buildings.craftRecipe(id, batches, undefined, props.stationId)
      : buildings.craftRecipe(id, batches));
    if (current.value === context) message.value = result.message;
  } catch (error) {
    if (current.value === context)
      message.value =
        error instanceof Error
          ? error.message
          : 'Crafting failed. Check your pack before retrying.';
  } finally {
    saving.value = false;
  }
}
</script>
<template>
  <section
    ref="root"
    class="resource-guide"
    data-testid="resource-recipe-guide"
    aria-label="Ingredient recipe guide"
  >
    <button type="button" class="back" :disabled="saving" @click="back">
      <WorldBuildIcon name="back" />Back to
      {{ stack.length > 1 ? getItemDisplayName(stack[stack.length - 2].item) : returnLabel }}
    </button>
    <header>
      <ResourceItemIcon :item="current?.item || item" decorative />
      <div>
        <small>Ingredient steps · {{ stack.length }}</small>
        <h3 ref="heading" tabindex="-1">{{ title }}</h3>
      </div>
    </header>
    <p>
      Make {{ current?.amount }} {{ title
      }}<span v-if="current"> · {{ materials.count(current.item, stationId) }} available</span>
    </p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <template v-if="recipe && current">
      <div v-if="routes.length > 1" class="routes" aria-label="Ingredient recipe choices">
        <button
          v-for="r in routes"
          :key="r.id"
          type="button"
          :aria-pressed="r.id === current.recipe"
          :disabled="saving"
          @click="choose(r.id)"
        >
          {{ r.name }}
        </button>
      </div>
      <p v-if="!machineOrder">{{ recipe.description }}</p>
      <p v-if="recipe?.requiresBuildingId === 'refinery_01'" role="note">
        Choose the output at a Refinery. Load the inputs there or connect a conveyor.
      </p>
      <p v-else-if="machineOrder" role="note">
        {{ machineOrder }} Collect the output from its buffer.
      </p>
      <p v-else-if="machineOnly" role="note">
        Industrial process only. Configure this recipe in a powered industrial factory bay<span
          v-if="recipe.batchPowerKw"
        >
          · {{ recipe.batchPowerKw }} kW while processing</span
        >. It cannot be crafted here.
      </p>
      <QuantityControl
        v-model="current.batches"
        compact
        label="Ingredient batches"
        :resettable="!machineOnly"
        :min="1"
        :max="100"
        :disabled="saving"
      />
      <p v-if="output">
        Makes {{ output }} {{ title }} · {{ recipeOutputs(recipe)[current.item] }} / batch<span
          v-if="output > current.amount"
        >
          · {{ output - current.amount }} extra</span
        ><span v-if="output < current.amount"> · {{ current.amount - output }} still needed</span>
      </p>
      <div class="table-scroll">
        <table aria-label="Ingredient prerequisites">
          <thead>
            <tr>
              <th>Ingredient</th>
              <th>Need</th>
              <th>Have</th>
              <th>Missing</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="i in inputs" :key="i.id" @click="navigate(i.id, i.missing || i.need)">
              <th scope="row">
                <button
                  type="button"
                  :disabled="saving"
                  :aria-label="'How to make ' + getItemDisplayName(i.id)"
                  @click.stop="navigate(i.id, i.missing || i.need)"
                >
                  <ResourceItemIcon :item="i.id" decorative />{{ getItemDisplayName(i.id) }}
                </button>
              </th>
              <td>{{ i.need }}</td>
              <td>
                {{ i.have }}<span v-if="i.reserved > 0"> · {{ i.reserved }} in use</span>
              </td>
              <td :class="{ short: i.missing }">{{ i.missing || 'Ready' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <small>{{
        stationId
          ? materials.useStorage
            ? 'Available includes free buffer, pack and nearby storage.'
            : 'Available includes free buffer and pack.'
          : materials.useStorage
            ? 'Available includes pack and nearby storage.'
            : 'Using your pack only.'
      }}</small>
      <p v-if="message || saving || (!machineOnly && !permission?.ok)" role="status">
        {{ saving ? 'Saving craft…' : message || permission?.reason }}
      </p>
      <BuildAction
        v-if="!machineOnly"
        type="button"
        class="craft"
        :data-testid="'ingredient-craft-' + recipe.id"
        :title="permission?.title"
        :disabled="saving || !enabled || materials.pending || !permission?.ok"
        @click="craft"
      >
        <WorldBuildIcon name="build" />{{
          saving ? 'Saving craft…' : 'Craft ' + title + ' × ' + (output || '–')
        }}
      </BuildAction>
    </template>
    <template v-else
      ><strong>Where to find {{ title }}</strong>
      <p>{{ gatheringAdvice(title) }}</p></template
    >
  </section>
</template>
<style scoped>
.resource-guide {
  display: grid;
  gap: 8px;
  min-width: 0;
  color: #e5f6ff;
  font: 14px/1.4 system-ui;
  text-align: left;
}
.resource-guide p {
  margin: 0;
}
.resource-guide header,
.resource-guide button {
  display: flex;
  align-items: center;
  gap: 7px;
}
.resource-guide h3 {
  margin: 0;
  font-size: 18px;
  overflow-wrap: anywhere;
}
.resource-guide header > img {
  width: 34px;
  height: 34px;
}
.resource-guide small {
  color: #b4cfdc;
}
.resource-guide button {
  min-width: 44px;
  min-height: 44px;
  padding: 6px 8px;
  border: 1px solid #456479;
  border-radius: 6px;
  background: #112e40;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.resource-guide button:disabled {
  filter: saturate(0);
  opacity: 0.55;
  cursor: default;
}
.resource-guide button:focus-visible {
  outline: 2px solid #8ce9ff;
}
.resource-guide :deep(svg) {
  width: 16px;
  height: 16px;
  flex: none;
}
.back {
  justify-self: start;
  max-width: 100%;
  text-align: left;
}
.routes {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.routes button {
  flex: 1 1 130px;
  text-align: left;
}
.routes [aria-pressed='true'] {
  border-color: #89dff1;
}
.resource-guide table {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}
.resource-guide th,
.resource-guide td {
  padding: 4px 2px;
  border-bottom: 1px solid #294052;
  text-align: center;
}
.resource-guide th:first-child {
  text-align: left;
}
.resource-guide thead {
  font-size: 11px;
  color: #b4cfdc;
}
.resource-guide tbody th {
  width: 58%;
  font-weight: 400;
}
.resource-guide tbody button {
  width: 100%;
  text-align: left;
  border: 0;
  background: transparent;
  padding: 4px;
  overflow-wrap: anywhere;
}
.resource-guide tbody img {
  width: 25px;
  height: 25px;
  flex: none;
}
.resource-guide tbody tr {
  cursor: pointer;
}
.table-scroll {
  min-width: 0;
  overflow-x: auto;
}
.short {
  color: #ffcd84;
}
.craft {
  justify-content: center;
}
.resource-guide :deep(.quantity-control) {
  min-width: 0;
}
</style>

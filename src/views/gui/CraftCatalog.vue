<script setup lang="ts">
import { computed, nextTick, ref, watch, watchEffect } from 'vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMaterialStore } from '@/stores/materialStore';
import { orderRecipes, portableRecipe } from '@/models/building/BuildJourney';
import type { ICraftingRecipe } from '@/models/building/CraftingRecipe';
import { ingredientId } from '@/models/machines/FactoryBays';
import CatalogTile from './CatalogTile.vue';
import CatalogGrid from './CatalogGrid.vue';
import ResourceRecipeGuide from './ResourceRecipeGuide.vue';
import IconSelect from './IconSelect.vue';
import { categoryIcons } from './StructureIcons';
import { useCatalogDetails } from './useCatalogDetails';
import CatalogPopover from './CatalogPopover.vue';
import { useCraftOffers } from './manualCraft';
import QuantityControl from './QuantityControl.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import BuildAction from './BuildAction.vue';
const props = withDefaults(
  defineProps<{
    selected?: string;
    batches?: number;
    search?: string;
    owner?: string;
    stationId?: string;
    enabled?: boolean;
  }>(),
  { owner: 'hub', enabled: true }
);
const emit = defineEmits<{
  'update:selected': [id: string];
  'update:batches': [count: number];
  'update:search': [text: string];
  book: [recipe?: string];
}>();
const buildings = useBuildingStore(),
  materials = useMaterialStore();
// Crafting always includes eligible nearby storage, including older pack-only sessions.
watchEffect(
  () => {
    if (props.enabled && !props.stationId && !materials.useStorage) materials.useStorage = true;
  },
  { flush: 'sync' }
);
const localSelected = ref(''),
  localBatches = ref(1),
  localSearch = ref('');
const selection = computed({
  get: () => props.selected ?? localSelected.value,
  set: (v: string) => {
    localSelected.value = v;
    emit('update:selected', v);
  },
});
const count = computed({
  get: () => props.batches ?? localBatches.value,
  set: (v: number) => {
    localBatches.value = v;
    emit('update:batches', v);
  },
});
const query = computed({
  get: () => props.search ?? localSearch.value,
  set: (v: string) => {
    localSearch.value = v;
    emit('update:search', v);
  },
});
const revealedKit = ref(''),
  filters = ref(false),
  budgetOnly = ref(false),
  category = ref('all');
const saving = ref(''),
  message = ref(''),
  feedbackHost = ref<HTMLElement>();
const recipes = computed(() =>
  orderRecipes(
    buildings.availableRecipes.filter(
      (r) => !r.retired && !r.poweredOnly && !r.requiresFactory && !r.automationOnly
    )
  )
);
const check = useCraftOffers(
  () => count.value,
  () => props.stationId
);
const caption = (r: ICraftingRecipe) =>
  r.name.replace(/^(?:Craft|Assemble|Build|Make|Create)\s+/i, '');
const categories = computed(() => [
  { value: 'all', label: 'All recipes', icon: categoryIcons.all },
  ...[...new Set(recipes.value.map((r) => r.category))].map((id) => ({
    value: id,
    label: id.charAt(0).toUpperCase() + id.slice(1),
    icon: categoryIcons[id as keyof typeof categoryIcons] ?? ('build' as const),
  })),
]);
const visible = computed(() =>
  recipes.value.filter(
    (r) =>
      (r.id === revealedKit.value || !!query.value.trim() || !portableRecipe(r)) &&
      (category.value === 'all' || category.value === r.category) &&
      (!budgetOnly.value || check(r).ok || (infoOpen.value && infoId.value === r.id)) &&
      (!query.value.trim() ||
        (r.name + ' ' + r.description + ' ' + Object.keys(r.inputs).join(' '))
          .toLowerCase()
          .includes(query.value.trim().toLowerCase()))
  )
);
const {
  root,
  dock,
  anchor,
  focusFallback,
  current: infoId,
  open: infoOpen,
  inspect,
  enter,
  leave,
  close: closeInfo,
  pin,
  ingredient,
  ingredientPending,
  showIngredient,
  returnToItem,
} = useCatalogDetails({
  panelId: () => 'craft-info-' + props.owner,
  busy: () => !!saving.value,
});
const info = computed(() => recipes.value.find((r) => r.id === infoId.value));
function choose(r: ICraftingRecipe, event: Event) {
  if (ingredientPending.value || saving.value) return;
  message.value = '';
  selection.value = r.id;
  inspect(r.id, event, true);
}
const blocked = computed(
  () => saving.value !== '' || ingredientPending.value || materials.pending || !props.enabled
);
async function craft(r: ICraftingRecipe) {
  if (blocked.value || !check(r).ok) return;
  const owner = props.owner,
    id = r.id,
    amount = check(r).amount;
  if (infoOpen.value) {
    infoId.value = id;
    ingredient.value = undefined;
    anchor.value =
      [...(root.value?.querySelectorAll<HTMLElement>('[data-recipe]') ?? [])]
        .find((tile) => tile.dataset.recipe === id)
        ?.querySelector<HTMLElement>('.recipe-select') ?? anchor.value;
    pin();
  }
  saving.value = id;
  message.value = '';
  selection.value = id;
  try {
    const result = await (props.stationId
      ? buildings.craftRecipe(id, amount, undefined, props.stationId)
      : buildings.craftRecipe(id, amount));
    if (owner === props.owner) message.value = result.message;
  } catch (error) {
    if (owner === props.owner)
      message.value =
        error instanceof Error
          ? error.message
          : 'Could not save crafting. Review inventory before retrying.';
  } finally {
    saving.value = '';
  }
}
watch([() => props.enabled, ingredientPending, saving], () => {
  if (!props.enabled && !ingredientPending.value && !saving.value) {
    message.value = '';
    closeInfo();
  }
});
watch([() => props.owner, () => props.stationId, selection, ingredient], () => {
  if (!saving.value) message.value = '';
});
async function reveal(id: string) {
  query.value = '';
  category.value = 'all';
  budgetOnly.value = false;
  const r = recipes.value.find((r) => r.id === id);
  revealedKit.value = r && portableRecipe(r) ? r.id : '';
  selection.value = id;
  await nextTick();
  const tile = [...(root.value?.querySelectorAll<HTMLElement>('[data-recipe]') ?? [])].find(
    (el) => el.dataset.recipe === id
  );
  tile?.scrollIntoView?.({ block: 'nearest' });
  tile?.querySelector<HTMLElement>('.recipe-select')?.focus();
}
defineExpose({ reveal, blocked });
</script>
<template>
  <section ref="root" class="craft-catalog" :data-craft-owner="owner" aria-label="Craft catalog">
    <div class="search-row">
      <label
        ><span class="sr-only">Search recipes</span
        ><input
          v-model="query"
          type="search"
          placeholder="Search recipes"
          :disabled="blocked" /></label
      ><button
        v-if="owner === 'hub'"
        type="button"
        class="recipe-book"
        :disabled="blocked"
        data-testid="catalog-recipes"
        aria-label="Recipe book"
        title="Recipe book"
        @click="emit('book')"
      >
        <WorldBuildIcon name="supply" />Book
      </button>
      <button
        class="filter-button"
        type="button"
        aria-label="Recipe filters"
        :aria-expanded="filters"
        :disabled="blocked"
        @click="filters = !filters"
      >
        <WorldBuildIcon name="settings" />
      </button>
    </div>
    <QuantityControl
      v-model="count"
      label="Batches"
      resettable
      :min="1"
      :max="100"
      :disabled="blocked"
      compact
    />
    <div v-if="filters" class="filters">
      <IconSelect
        label="Recipe category"
        :model-value="category"
        :options="categories"
        :disabled="blocked"
        @update:model-value="category = String($event)"
      />
      <label><input v-model="budgetOnly" type="checkbox" :disabled="blocked" />In budget</label>
    </div>
    <CatalogGrid
      ><CatalogTile
        v-for="r in visible"
        :key="r.id"
        :data-recipe="r.id"
        @mouseenter="inspect(r.id, $event)"
        @mouseleave="leave"
        @focusin="enter"
        @focusout="leave"
        :data-testid="'recipe-card-' + r.id"
        :class="{ selected: selection === r.id, unavailable: !check(r).ok }"
      >
        <button
          class="recipe-select"
          type="button"
          :aria-label="r.name + ' details'"
          :aria-expanded="infoOpen && infoId === r.id"
          :aria-controls="infoOpen && infoId === r.id ? 'craft-info-' + owner : undefined"
          @focus="inspect(r.id, $event)"
          @click="choose(r, $event)"
        >
          <span class="recipe-visual"
            ><ResourceItemIcon :item="r.outputItemId" decorative /><b
              >×{{ r.outputQuantity }}</b
            ></span
          ><span class="caption">{{ caption(r) }}</span>
        </button>
        <button
          v-if="owner === 'hub'"
          class="book-action"
          type="button"
          :disabled="blocked"
          :data-testid="'inspect-recipe-' + r.id"
          :aria-label="'Recipe book: ' + r.name"
          @click="
            closeInfo();
            emit('book', r.id);
          "
        >
          <WorldBuildIcon name="supply" />
        </button>
        <BuildAction
          class="craft-action"
          type="button"
          :data-testid="'craft-button-' + r.id"
          :title="check(r).title"
          :aria-label="saving === r.id ? 'Saving craft…' : r.name + ' · Craft ×' + check(r).amount"
          :disabled="blocked || !check(r).ok"
          @click="craft(r)"
        >
          <WorldBuildIcon name="build" /><span>{{
            saving === r.id
              ? 'Saving…'
              : count > 1 && check(r).ok
                ? 'Craft ×' + check(r).amount
                : 'Craft'
          }}</span>
        </BuildAction>
      </CatalogTile></CatalogGrid
    >
    <p v-if="!visible.length">No recipes match. Clear search or filters to see more.</p>
    <Teleport :to="feedbackHost || 'body'" :disabled="!feedbackHost"
      ><p
        v-if="message || saving"
        class="craft-feedback"
        :class="{ 'in-details': !!feedbackHost }"
        role="status"
        aria-live="polite"
        data-testid="craft-feedback-toast"
      >
        {{ saving ? 'Saving craft…' : message }}
      </p></Teleport
    >
    <CatalogPopover
      :open="infoOpen"
      :suspended="!enabled"
      :dismissible="!ingredientPending && !saving"
      :anchor="anchor"
      :dock="dock"
      :reading="!!ingredient"
      :focus-fallback="focusFallback"
      :label="info?.name || 'Recipe details'"
      :id="'craft-info-' + owner"
      @close="closeInfo"
      @enter="enter"
      @leave="leave"
      ><ResourceRecipeGuide
        :station-id="stationId"
        v-if="ingredient"
        :item="ingredient.item"
        :amount="ingredient.amount"
        :return-label="info?.name ?? 'Recipe'"
        :enabled="enabled"
        @back="returnToItem"
        @pending="ingredientPending = $event" />
      <template v-else-if="info"
        ><p>{{ info.description }}</p>
        <div class="ingredients">
          <button
            v-for="(q, name) in info.inputs"
            :key="name"
            type="button"
            :aria-label="'How to make ' + name"
            @click="
              showIngredient(
                ingredientId(String(name)),
                String(name),
                Math.max(1, q * count - materials.count(String(name), stationId))
              )
            "
          >
            <span
              ><ResourceItemIcon :item="ingredientId(String(name))" decorative />{{ name }}</span
            >
            <span
              >{{ q }} / batch · {{ materials.count(String(name), stationId) }} available<template
                v-if="materials.reservedCraft(String(name), stationId) > 0"
              >
                · {{ materials.reservedCraft(String(name), stationId) }} in use</template
              >
              ·
              <template v-if="check(info).ok && check(info).amount < count"
                >{{ q * check(info).amount }} now · {{ q * count }} requested</template
              >
              <template v-else>{{ q * count }} total</template></span
            >
          </button>
        </div>
        <p v-if="check(info).ok && count > 1">{{ check(info).title }}</p>
        <p v-else>
          Output: {{ info.outputQuantity * count }} to pack ({{ info.outputQuantity }} / batch)
        </p>
        <p v-if="!check(info).ok" role="note">{{ check(info).reason }}</p>
        <p v-if="!enabled">Crafting is unavailable in this context.</p></template
      ><template #footer><div v-if="!ingredient" ref="feedbackHost" /></template
    ></CatalogPopover>
  </section>
</template>
<style scoped>
.ingredients {
  display: grid;
  gap: 4px;
}
.ingredients > button {
  display: grid;
  gap: 2px;
  padding: 6px;
  text-align: left;
  min-width: 0;
}
.ingredients > button > span:first-child {
  display: flex;
  align-items: center;
  gap: 6px;
}

.craft-catalog {
  display: grid;
  gap: 6px;
  min-width: 0;
  font: 13px/1.4 system-ui;
  color: #dfedf5;
}
.craft-feedback {
  position: sticky;
  bottom: 0;
  z-index: 2;
  margin: 0;
  padding: 8px;
  border: 1px solid #35596b;
  border-radius: 6px;
  background: #102835;
}
.craft-feedback.in-details {
  position: static;
  border-width: 1px 0 0;
  border-radius: 0;
}
.search-row {
  display: flex;
  gap: 6px;
}
.search-row > label {
  flex: 1;
  min-width: 0;
}
input[type='search'] {
  width: 100%;
  min-height: 44px;
  box-sizing: border-box;
  font-size: 16px;
  border: 1px solid #426778;
  border-radius: 6px;
  padding: 8px;
  background: #102b39;
  color: inherit;
}
button {
  color: inherit;
  background: #17394c;
  border: 1px solid #456f83;
  border-radius: 6px;
  cursor: pointer;
}
.recipe-book {
  min-width: 44px;
  gap: 6px;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: auto;
  height: 44px;
  box-sizing: border-box;
  padding: 6px;
}
.recipe-book :deep(svg) {
  flex: none;
  width: 16px;
  height: 16px;
}
.filter-button {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  flex: none;
}
.craft-catalog .filter-button :deep(svg) {
  width: 16px;
  height: 16px;
}
.filters {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 12px;
}
.filters label {
  display: flex;
  align-items: center;
  gap: 5px;
  min-height: 44px;
}
.filters select {
  min-height: 44px;
  max-width: 100%;
  font: inherit;
}
.filters input {
  width: 18px;
  height: 18px;
}
.catalog-tile {
  border: 1px solid #35596b;
  border-radius: 7px;
  background: #102835;
}
.craft-catalog .catalog-tile.unavailable {
  border-color: #53606a;
  background: #1b2932;
}
.craft-catalog .catalog-tile.unavailable .recipe-select {
  filter: saturate(0);
  opacity: 0.65;
}
.craft-catalog :deep(button:disabled),
.craft-catalog :deep(input:disabled) {
  filter: saturate(0);
}
.selected {
  border-color: #81e4e0;
}
/* Two separate 44px targets need a clear details half above the shared
   action row. The extra 2px keeps the ordinary center click out of Craft. */
.recipe-select {
  display: grid;
  grid-template-rows: 46px 44px;
  align-items: center;
  width: 100%;
  padding: 0 3px;
  border: 0;
  background: transparent;
  text-align: center;
}
.recipe-select .caption {
  -webkit-line-clamp: 2;
}
.recipe-visual {
  position: relative;
  display: grid;
  place-items: center;
  min-width: 0;
}
.recipe-visual :deep(img) {
  width: 40px;
  height: 40px;
  background: transparent;
}
.recipe-visual b {
  position: absolute;
  top: 0;
  right: 0;
  font-size: 11px;
  background: #10232dcf;
  padding: 1px 3px;
  border-radius: 4px;
}
/* Reserve room for a full batch count beside the recipe book. */
.craft-catalog[data-craft-owner='hub'] .catalog-grid {
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 124px), 1fr));
}
.craft-catalog[data-craft-owner='hub'] .catalog-tile {
  grid-template-columns: 44px minmax(44px, 1fr);
}
.craft-catalog .catalog-tile .craft-action {
  --build-icon-color: currentColor;
  gap: 3px;
  padding: 0 2px;
  font: 600 12px/1.2 system-ui;
  overflow-wrap: normal;
}
.craft-action:disabled {
  cursor: default;
  background: #284051;
  color: #afc3cd;
}
button:focus-visible {
  outline: 2px solid #9ff1e5;
  outline-offset: 1px;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
p {
  margin: 0;
}
</style>

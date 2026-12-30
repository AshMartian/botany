<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMaterialStore } from '@/stores/materialStore';
import { orderRecipes, portableRecipe } from '@/models/building/BuildJourney';
import type { ICraftingRecipe } from '@/models/building/CraftingRecipe';
import { ingredientId } from '@/models/machines/FactoryBays';
import CatalogGrid from './CatalogGrid.vue';
import ResourceRecipeGuide from './ResourceRecipeGuide.vue';
import IconSelect from './IconSelect.vue';
import { categoryIcons } from './StructureIcons';
import CatalogPopover from './CatalogPopover.vue';
import QuantityControl from './QuantityControl.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
const props = withDefaults(
  defineProps<{
    selected?: string;
    batches?: number;
    search?: string;
    owner?: string;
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
    if (props.enabled && !materials.useStorage) materials.useStorage = true;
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
  message = ref('');
const recipes = computed(() =>
  orderRecipes(
    buildings.availableRecipes.filter((r) => !r.retired && !r.poweredOnly && !r.requiresFactory)
  )
);
const check = (id: string) => buildings.canCraftRecipe(id, count.value);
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
      (!budgetOnly.value || check(r.id).ok || (infoOpen.value && infoId.value === r.id)) &&
      (!query.value.trim() ||
        (r.name + ' ' + r.description + ' ' + Object.keys(r.inputs).join(' '))
          .toLowerCase()
          .includes(query.value.trim().toLowerCase()))
  )
);
const anchor = ref<HTMLElement | null>(null),
  infoId = ref(''),
  infoOpen = ref(false);
const info = computed(() => recipes.value.find((r) => r.id === infoId.value));
const ingredient = ref<{ item: string; amount: number }>();
const ingredientPending = ref(false);
let ingredientName = '';
function showIngredient(name: string, amount: number) {
  pinned = true;
  ingredientName = name;
  ingredient.value = { item: ingredientId(name), amount };
}
async function returnToRecipe() {
  ingredient.value = undefined;
  await nextTick();
  [
    ...(document
      .getElementById('craft-info-' + props.owner)
      ?.querySelectorAll<HTMLButtonElement>('button') ?? []),
  ]
    .find((button) => button.getAttribute('aria-label') === 'How to make ' + ingredientName)
    ?.focus();
}
watch(infoId, () => {
  ingredient.value = undefined;
});
let timer: ReturnType<typeof setTimeout> | undefined,
  suppressFocus = false,
  pinned = false;
function leave() {
  clearTimeout(timer);
  if (!pinned && !ingredientPending.value && !saving.value)
    timer = setTimeout(() => {
      infoOpen.value = false;
    }, 400);
}
function enter() {
  clearTimeout(timer);
}
function show(r: ICraftingRecipe, event: Event, pin = false) {
  if (ingredientPending.value || saving.value) return;
  // A synthetic mouseenter after a touch can land on the newly mounted dialog.
  if (event.type === 'mouseenter' && window.matchMedia?.('(hover: none)').matches) return;
  if (suppressFocus && event.type === 'focus') return;
  if (pinned && !pin && event.type === 'mouseenter' && infoId.value !== r.id) return;
  clearTimeout(timer);
  infoId.value = r.id;
  anchor.value = event.currentTarget as HTMLElement;
  infoOpen.value = true;
  if (pin) pinned = true;
}
function choose(r: ICraftingRecipe, event: Event) {
  if (ingredientPending.value || saving.value) return;
  selection.value = r.id;
  show(r, event, true);
}
function closeInfo() {
  if (ingredientPending.value || saving.value) return;
  ingredient.value = undefined;
  clearTimeout(timer);
  pinned = false;
  infoOpen.value = false;
  suppressFocus = true;
  setTimeout(() => {
    suppressFocus = false;
  }, 0);
}
function keyFocus(r: ICraftingRecipe, event: FocusEvent) {
  show(r, event);
}
const blocked = computed(
  () => saving.value !== '' || ingredientPending.value || materials.pending || !props.enabled
);
async function craft(r: ICraftingRecipe) {
  if (blocked.value || !check(r.id).ok) return;
  const owner = props.owner,
    id = r.id,
    amount = count.value;
  if (infoOpen.value) {
    infoId.value = id;
    ingredient.value = undefined;
    anchor.value =
      [...(root.value?.querySelectorAll<HTMLElement>('[data-recipe]') ?? [])]
        .find((tile) => tile.dataset.recipe === id)
        ?.querySelector<HTMLElement>('.recipe-select') ?? anchor.value;
    pinned = true;
    clearTimeout(timer);
  }
  saving.value = id;
  message.value = '';
  selection.value = id;
  try {
    const result = await buildings.craftRecipe(id, amount);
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
  if (!props.enabled && !ingredientPending.value && !saving.value) closeInfo();
});
const root = ref<HTMLElement>();
const dock = ref<HTMLElement | null>(null);
const focusFallback = computed(
  () => root.value?.querySelector<HTMLElement>('input[type="search"]') ?? null
);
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
function outside(event: PointerEvent) {
  const target = event.target as Node;
  const panel = document.getElementById('craft-info-' + props.owner);
  const action = (event.target as Element)?.closest?.('.craft-action');
  if (action && root.value?.contains(action)) return;
  if (infoOpen.value && !anchor.value?.contains(target) && !panel?.contains(target)) closeInfo();
}
onMounted(() => {
  dock.value =
    root.value?.closest<HTMLElement>('.build-menu-container,.building-inspector') ??
    root.value ??
    null;
  window.addEventListener('pointerdown', outside, true);
});
onBeforeUnmount(() => {
  clearTimeout(timer);
  window.removeEventListener('pointerdown', outside, true);
});
</script>
<template>
  <section ref="root" class="craft-catalog" :data-craft-owner="owner" aria-label="Craft catalog">
    <button v-if="owner === 'hub'" type="button" data-testid="catalog-recipes" @click="emit('book')">Recipe book</button>
    <div class="search-row">
      <label
        ><span class="sr-only">Search recipes</span
        ><input
          v-model="query"
          type="search"
          placeholder="Search recipes"
          :disabled="blocked" /></label
      ><button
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
      ><article
        v-for="r in visible"
        :key="r.id"
        data-catalog-tile
        :data-recipe="r.id"
        :data-testid="'recipe-card-' + r.id"
        :class="{ selected: selection === r.id, unavailable: !check(r.id).ok }"
      >
        <button
          class="recipe-select"
          type="button"
          :aria-label="r.name + ' details'"
          :aria-expanded="infoOpen && infoId === r.id"
          :aria-controls="infoOpen && infoId === r.id ? 'craft-info-' + owner : undefined"
          @mouseenter="show(r, $event)"
          @mouseleave="leave"
          @focus="keyFocus(r, $event)"
          @blur="leave"
          @click="choose(r, $event)"
        >
          <span class="recipe-visual"
            ><ResourceItemIcon :item="r.outputItemId" decorative /><b
              >×{{ r.outputQuantity }}</b
            ></span
          ><span class="caption">{{ caption(r) }}</span>
        </button>
        <button v-if="owner === 'hub'" class="book-action" type="button" :disabled="blocked" :data-testid="'inspect-recipe-' + r.id" :aria-label="'Recipe book: ' + r.name" @click="emit('book', r.id)"><WorldBuildIcon name="supply" /></button>
        <button
          class="craft-action"
          type="button"
          :data-testid="'craft-button-' + r.id"
          :aria-label="saving === r.id ? 'Saving craft…' : r.name + ' · Craft ×' + count"
          :disabled="blocked || !check(r.id).ok"
          :title="check(r.id).reason || 'Craft ×' + count"
          @click="craft(r)"
        >
          <WorldBuildIcon name="build" /><span class="sr-only">{{
            saving === r.id ? 'Saving craft…' : 'Craft'
          }}</span>
        </button>
      </article></CatalogGrid
    >
    <p v-if="!visible.length">No recipes match. Clear search or filters to see more.</p>
    <p v-if="message || saving" role="status" aria-live="polite" data-testid="craft-feedback-toast">
      {{ saving ? 'Saving craft…' : message }}
    </p>
    <CatalogPopover
      :open="infoOpen"
      :suspended="!enabled"
      :dismissible="!ingredientPending && !saving"
      :anchor="anchor"
      :dock="dock"
      :focus-fallback="focusFallback"
      :label="info?.name || 'Recipe details'"
      :id="'craft-info-' + owner"
      @close="closeInfo"
      @enter="enter"
      @leave="leave"
      ><ResourceRecipeGuide
        v-if="ingredient"
        :item="ingredient.item"
        :amount="ingredient.amount"
        :return-label="info?.name ?? 'Recipe'"
        :enabled="enabled"
        @back="returnToRecipe"
        @pending="ingredientPending = $event"
      />
      <template v-else-if="info"
        ><p>{{ info.description }}</p>
        <div class="ingredients">
          <button
            v-for="(q, name) in info.inputs"
            :key="name"
            type="button"
            :aria-label="'How to make ' + name"
            @click="
              showIngredient(String(name), Math.max(1, q * count - materials.count(String(name))))
            "
          >
            <span
              ><ResourceItemIcon :item="ingredientId(String(name))" decorative />{{ name }}</span
            >
            <span
              >{{ q }} / batch · {{ materials.count(String(name)) }} available ·
              {{ q * count }} total</span
            >
          </button>
        </div>
        <p>Output: {{ info.outputQuantity * count }} to pack ({{ info.outputQuantity }} / batch)</p>
        <p v-if="!check(info.id).ok" role="note">{{ check(info.id).reason }}</p>
        <p v-if="!enabled">Crafting is unavailable in this context.</p></template
      ></CatalogPopover
    >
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
article {
  border: 1px solid #35596b;
  border-radius: 7px;
  background: #102835;
}
.craft-catalog article.unavailable {
  border-color: #53606a;
  background: #1b2932;
}
.craft-catalog article.unavailable .recipe-select {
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
.recipe-select {
  display: grid;
  grid-template-rows: 72px auto;
  gap: 3px;
  width: 100%;
  padding: 4px;
  border: 0;
  background: transparent;
  text-align: center;
}
.recipe-visual {
  position: relative;
  display: grid;
  place-items: center;
  min-width: 0;
}
.recipe-visual :deep(img) {
  width: 58px;
  height: 58px;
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
.caption {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: 11px;
  line-height: 1.3;
  min-height: 29px;
  overflow-wrap: anywhere;
}
.book-action {
  position: absolute; left: 0; top: 32px; width: 44px; height: 44px;
  display: grid; place-items: center; opacity: 0; visibility: hidden; pointer-events: none;
}
article:hover .book-action, article:focus-within .book-action, article.selected .book-action {
  opacity: 1; visibility: visible; pointer-events: auto;
}
.book-action :deep(svg) { width: 16px; height: 16px; }
.craft-action {
  position: absolute;
  right: 0;
  top: 32px;
  width: 44px;
  height: 44px;
  min-width: 44px;
  min-height: 44px;
  display: grid;
  place-items: center;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  background: #225364ee;
}
.craft-catalog .craft-action :deep(svg) {
  width: 16px;
  height: 16px;
}
article:hover .craft-action,
article:focus-within .craft-action,
article.selected .book-action {
  position: absolute; left: 0; top: 32px; width: 44px; height: 44px;
  display: grid; place-items: center; opacity: 0; visibility: hidden; pointer-events: none;
}
article:hover .book-action, article:focus-within .book-action, article.selected .book-action {
  opacity: 1; visibility: visible; pointer-events: auto;
}
.book-action :deep(svg) { width: 16px; height: 16px; }
.craft-action {
  visibility: visible;
  opacity: 1;
  pointer-events: auto;
}
.craft-action:disabled {
  cursor: default;
}
article:hover .craft-action:disabled,
article:focus-within .craft-action:disabled,
article.selected .craft-action:disabled {
  opacity: 0.45;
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

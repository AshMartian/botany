<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import { useFabrication, type BookPage } from './useFabrication';
import RecipeBook from './RecipeBook.vue';
import { orderBlueprints, blueprintJourney, blueprintPower } from '@/models/building/BuildJourney';
import { materialId } from '@/models/machines/MaterialAccess';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useProductionStore } from '@/stores/productionStore';
import { categoryIcons } from './StructureIcons';
import WorldSupply from './WorldSupply.vue';
import ResourceRecipeGuide from './ResourceRecipeGuide.vue';
import CatalogCard from './CatalogCard.vue';
import CatalogGrid from './CatalogGrid.vue';
import CatalogPopover from './CatalogPopover.vue';
import type { CatalogDrag } from './CatalogDrag';
import ResourceItemIcon from './ResourceItemIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{ current: string; open: boolean; locked: boolean }>();
const emit = defineEmits<{
  carry: [id: string, event: CatalogDrag];
  track: [id: string];
  choose: [id: string];
  make: [recipe: string, batches: number];
  survey: [];
  busy: [boolean];
  openStation: [id: string];
}>();
const buildings = useBuildingStore();
const materials = useMaterialStore();
const { catalog, stock } = useFabrication();
const groups = [
  ['all', 'All'],
  ['colony', 'Colony'],
  ['terrain', 'Terrain'],
  ['terraforming', 'Biology'],
  ['vehicles', 'Vehicles'],
] as const;
const group = ref('all');
const search = ref('');
const availableOnly = ref(false);
// A shortfall blocks construction but leaves planning and supply actions available.
const choice = ref(props.current);
const ingredient = ref<{ item: string; amount: number }>();
const ingredientPending = ref(false);
let ingredientName = '';
function showIngredient(name: string, amount: number) {
  pinned.value = true;
  ingredientName = name;
  ingredient.value = { item: materialId(name), amount };
}
async function returnToStructure() {
  ingredient.value = undefined;
  await nextTick();
  [
    ...(document
      .getElementById('build-requirements')
      ?.querySelectorAll<HTMLButtonElement>('button') ?? []),
  ]
    .find((button) => button.getAttribute('aria-label') === 'How to make ' + ingredientName)
    ?.focus();
}
const supplying = ref(false);
const pinned = ref(false);
const filtersOpen = ref(false);
const quote = ref<HTMLElement>();
const rack = ref<HTMLElement>();
const popoverOpen = ref(false),
  popoverAnchor = ref<HTMLElement | null>(null),
  dismissed = ref('');
let closeTimer: ReturnType<typeof setTimeout> | undefined;
function keepPopover() {
  clearTimeout(closeTimer);
}
function leavePopover() {
  keepPopover();
  if (!queueing.value && !pinned.value && !ingredientPending.value)
    closeTimer = setTimeout(() => closePopover(false), 180);
}
function closePopover(suppressFocus = true) {
  if (ingredientPending.value) return;
  ingredient.value = undefined;
  supplying.value = false;
  keepPopover();
  dismissed.value = suppressFocus ? choice.value : '';
  popoverOpen.value = false;
  pinned.value = false;
}
function inspectCard(id: string, event: Event, explicit = false) {
  if (ingredientPending.value) return;
  if (dismissed.value === id && !explicit) return;
  if (explicit) dismissed.value = '';
  keepPopover();
  choice.value = id;
  popoverAnchor.value = event.currentTarget as HTMLElement;
  popoverOpen.value = true;
}
function outside(event: PointerEvent) {
  if (
    popoverOpen.value &&
    !ingredientPending.value &&
    !popoverAnchor.value?.contains(event.target as Node) &&
    !document.getElementById('build-requirements')?.contains(event.target as Node)
  )
    closePopover(false);
}
onMounted(() => document.addEventListener('pointerdown', outside, true));
onBeforeUnmount(() => {
  keepPopover();
  document.removeEventListener('pointerdown', outside, true);
});
const available = computed(() => materials.accessSnapshot().available);
const cards = computed(() =>
  orderBlueprints(buildings.availableBlueprints).map((source) => {
    const bp = buildings.configuredBlueprint(source);
    const cost = Object.entries(bp.resourceCost).map(([name, amount]) => ({
      name,
      amount,
      stock: available.value[materialId(name)] ?? 0,
    }));
    // Returning to the kit being carried resumes that exact stack. Fill is quoted on site.
    const funded = materials.canFund(bp.resourceCost);
    const usingKit =
      !!buildings.placingFromInventoryStackId && buildings.selectedBlueprintId === bp.id;
    return { bp, cost, usingKit, funded: usingKit || funded };
  })
);
const book = ref<InstanceType<typeof RecipeBook>>(),
  bookPage = ref<BookPage>();
const bookId = ref<string>();
const bookTarget = computed(() => cards.value.find((c) => c.bp.id === bookId.value)?.bp);
let restoreFocus: HTMLElement | null = null;
let savedScroll = 0;
function openBook(page: BookPage, id?: string) {
  if (props.locked) return;
  savedScroll = rack.value?.scrollTop ?? 0;
  restoreFocus = document.activeElement as HTMLElement;
  bookId.value = id;
  bookPage.value = page;
}
async function closeBook() {
  bookPage.value = undefined;
  await nextTick();
  if (rack.value) rack.value.scrollTop = savedScroll;
  if (props.open) restoreFocus?.focus({ preventScroll: true });
}
function backFromBook() {
  if (!bookPage.value) return false;
  book.value?.back();
  return true;
}
defineExpose({ backFromBook });
const filtered = computed(() => {
  const term = search.value.trim().toLowerCase();
  return cards.value.filter(
    ({ bp, funded }) =>
      (group.value === 'all' || group.value === bp.category) &&
      (!availableOnly.value || funded) &&
      catalog.value.matches(bp, term)
  );
});
const active = computed(
  () => cards.value.find(({ bp }) => bp.id === choice.value) ?? filtered.value[0]
);
const production = useProductionStore();
const auto = ref(true);
const queueing = ref(false),
  queueError = ref('');
const supply = computed(() =>
  props.open && active.value && !active.value.funded
    ? production.supplyPlan(active.value.bp.resourceCost)
    : undefined
);
watch(
  () => active.value?.bp.id,
  () => {
    if (ingredientPending.value) return;
    ingredient.value = undefined;
    supplying.value = false;
    queueError.value = '';
    if (quote.value) quote.value.scrollTop = 0;
  }
);
async function queue() {
  const card = active.value;
  if (!card || queueing.value || props.locked) return;
  queueing.value = true;
  try {
    if (await production.queueSupply(card.bp.resourceCost, auto.value)) emit('track', card.bp.id);
    else queueError.value = production.message;
  } catch (e) {
    queueError.value = String(e);
  } finally {
    queueing.value = false;
  }
}
let lastScroll = 0;
const dragging = ref(false);
function carry(id: string, event: CatalogDrag) {
  if (
    !dragging.value &&
    (props.locked || ingredientPending.value || queueing.value || event.phase !== 'move')
  )
    return;
  if (!dragging.value) {
    lastScroll = rack.value?.scrollTop ?? 0;
    choice.value = id;
  }
  closePopover(false);
  dragging.value = event.phase === 'move';
  pinned.value = dragging.value;
  emit('carry', id, event);
}
function plan(id: string) {
  if (props.locked || queueing.value || ingredientPending.value) return;
  lastScroll = rack.value?.scrollTop ?? 0;
  closePopover(false);
  emit('choose', id);
}
function hover(event: PointerEvent, id: string) {
  // Reopening under a stationary cursor should keep the previous selection.
  if (event.pointerType !== 'mouse' || pinned.value || supplying.value || queueing.value) return;
  dismissed.value = '';
  inspectCard(id, event);
}
watch([group, search, availableOnly], () => {
  if (ingredientPending.value) return;
  filtersOpen.value = false;
  closePopover(false);
  if (rack.value) rack.value.scrollTop = 0;
  pinned.value = false;
  choice.value = filtered.value[0]?.bp.id ?? '';
});
watch(
  () => props.open,
  async (open) => {
    if (!open) {
      closePopover(false);
      return;
    }
    filtersOpen.value = false;
    pinned.value = false;
    choice.value = props.current;
    await nextTick();
    if (rack.value) {
      rack.value.scrollTop = lastScroll;
      rack.value
        .querySelector<HTMLElement>(`[data-testid="blueprint-${choice.value}"]`)
        ?.scrollIntoView?.({ block: 'nearest' });
    }
  }
);
onMounted(() => {
  if (props.current)
    rack.value
      ?.querySelector<HTMLElement>(`[data-testid="blueprint-${choice.value}"]`)
      ?.scrollIntoView?.({ block: 'nearest' });
});
function select(event: MouseEvent, id: string) {
  pinned.value = true;
  inspectCard(id, event, true);
}
function clear() {
  group.value = 'all';
  availableOnly.value = false;
  search.value = '';
}
</script>

<template>
  <section
    class="market"
    :class="{ dragging, reading: !!bookPage }"
    aria-label="Structure marketplace"
    data-testid="structure-market"
  >
    <RecipeBook v-if="bookPage" ref="book" class="reader" :start="bookPage" :target="bookTarget" :locked="locked" return-label="Structures" @close="closeBook" @busy="emit('busy', $event)" @preview="plan" @open-station="emit('openStation', $event)" />
    <div class="browse" :class="{ filtersOpen }">
      <div class="heading">
        <h2>
          <WorldBuildIcon name="structures" /> Structures <small>{{ filtered.length }}</small>
        </h2>
        <label class="stock"
          ><input type="checkbox" v-model="availableOnly" :disabled="ingredientPending" /> In
          budget</label
        >
      </div>
      <div class="search-row">
        <label class="search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="10" cy="10" r="6.6" /><path d="m15 15 6 6" /></svg>
          <input type="search" aria-label="Search structures" placeholder="Search structures" v-model="search" :disabled="ingredientPending" />
        </label>
        <button type="button" class="open-book" data-testid="open-recipe-book" :disabled="locked" @click="openBook({})">Recipe book</button>
      </div>
      <button v-if="group !== 'all' || availableOnly" class="reset" type="button" @click="clear">
        Show all
      </button>
      <button
        class="filters"
        :disabled="ingredientPending"
        type="button"
        aria-label="Structure filters"
        :aria-expanded="filtersOpen"
        @click="filtersOpen = !filtersOpen"
      >
        <WorldBuildIcon :name="filtersOpen ? 'cancel' : 'settings'" />
      </button>
      <nav aria-label="Structure categories">
        <button
          v-for="[id, label] in groups"
          type="button"
          :key="id"
          :aria-label="'Filter by ' + label"
          :aria-pressed="group === id"
          :disabled="ingredientPending"
          @click="
            group = id;
            filtersOpen = false;
          "
        >
          <WorldBuildIcon :name="categoryIcons[id]" />{{ label }}
        </button>
      </nav>
    </div>
    <div class="rack" ref="rack">
      <CatalogGrid>
        <template v-for="({ bp, funded }, index) in filtered" :key="bp.id">
          <h3
            class="journey-group"
            v-if="
              !index ||
              blueprintJourney(filtered[index - 1].bp.id).stage !== blueprintJourney(bp.id).stage
            "
          >
            {{ blueprintJourney(bp.id).stage }} · {{ blueprintJourney(bp.id).label }}
          </h3>
          <article class="structure-tile" :data-testid="'structure-tile-' + bp.id">
            <CatalogCard
              :blueprint="bp"
              @carry="carry(bp.id, $event)"
              class="model"
              data-catalog-tile
              type="button"
              :aria-label="bp.name"
              :aria-pressed="funded && active?.bp.id === bp.id"
              :aria-disabled="locked"
              :class="{ unfunded: !funded }"
              :aria-describedby="
                popoverOpen && active?.bp.id === bp.id ? 'build-requirements' : undefined
              "
              aria-haspopup="dialog"
              :aria-expanded="popoverOpen && active?.bp.id === bp.id"
              :data-testid="'blueprint-' + bp.id"
              :disabled="locked || ingredientPending"
              @pointermove="hover($event, bp.id)"
              @pointerleave="leavePopover"
              @focus="inspectCard(bp.id, $event)"
              @focusout="leavePopover"
              @click="select($event, bp.id)"
            >
              <WorldBuildIcon v-if="funded" class="funded" name="check" />
              <span class="title">
                <span class="caption">{{ bp.name }}</span>
              </span>
            </CatalogCard>
            <button
              type="button"
              class="build-action"
              :aria-label="'Build ' + bp.name + ' in 3D'"
              title="Build in 3D"
              :disabled="locked || queueing || ingredientPending"
              :data-testid="'build-blueprint-' + bp.id"
              @click="plan(bp.id)"
            >
              <WorldBuildIcon name="build" />
            </button>
          </article>
        </template>
        <div v-if="!filtered.length" class="empty">
          <span>No matching structures</span>
          <button @click="clear">Clear filters</button>
        </div>
      </CatalogGrid>
    </div>
    <CatalogPopover
      id="build-requirements"
      :open="popoverOpen && !!active && open"
      :dismissible="!ingredientPending && !queueing"
      :anchor="popoverAnchor"
      :label="active?.bp.name ?? 'Structure details'"
      @close="closePopover"
      @enter="keepPopover"
      @leave="leavePopover"
    >
      <ResourceRecipeGuide
        v-if="ingredient"
        :item="ingredient.item"
        :amount="ingredient.amount"
        :return-label="active?.bp.name ?? 'Structure'"
        :enabled="!locked"
        @back="returnToStructure"
        @pending="ingredientPending = $event"
      />
      <section
        class="structure-details"
        ref="quote"
        v-else-if="active"
        data-testid="blueprint-cost"
        :data-blueprint-id="active.bp.id"
      >
        <div v-if="supply" class="supply-actions">
          <button
            type="button"
            class="supply-toggle"
            :aria-expanded="supplying"
            @click="supplying = !supplying"
          >
            <WorldBuildIcon name="cargo" />{{ supplying ? 'Hide steps' : 'How to supply' }}
          </button>
          <label
            v-if="
              supply.canHaul && !supply.request && !supply.issues.length && supply.planned.length
            "
            class="auto"
            title="Stage pack inputs in storage. Use connected belts and available Terr-D rovers."
          >
            <input type="checkbox" v-model="auto" />
            <WorldBuildIcon :name="supply.rover ? 'rover' : 'belt'" />Auto haul
          </label>
          <button
            v-if="
              !supply.issues.length &&
              (supply.planned.length || (supply.canHaul && !supply.request && auto))
            "
            type="button"
            class="preview"
            :disabled="locked || queueing"
            :title="
              supply.canHaul && auto
                ? 'Stage ingredients in storage and haul to and from machines'
                : 'Queue batches for manual loading'
            "
            @click="queue"
          >
            <WorldBuildIcon name="supply" />{{
              supply.planned.length ? 'Queue missing materials' : 'Start hauling'
            }}
          </button>
          <button
            v-if="
              supply.request ||
              supply.sources.length ||
              supply.collect.length ||
              supply.steps.some((s) => s.stage !== 'planned')
            "
            type="button"
            @click="emit('track', active.bp.id)"
          >
            <WorldBuildIcon name="center" />Track in 3D
          </button>
          <small v-if="queueError" role="alert">{{ queueError }}</small>
          <small v-else-if="supply.issues.length">{{ supply.issues[0] }}</small>
        </div>
        <WorldSupply
          v-if="!active.funded && supplying"
          :cost="active.bp.resourceCost"
          :locked="locked"
          @make="(id, count) => emit('make', id, count)"
          @survey="emit('survey')"
        />
        <p class="journey-hint">
          {{ blueprintJourney(active.bp.id).hint }} {{ blueprintPower(active.bp) }}.
        </p>
        <details v-if="!supplying">
          <summary>Details</summary>
          <p>{{ active.bp.description }}</p>
        </details>
        <div v-if="active.usingKit" class="kit-quote">
          <b>1 kit from pack</b> Terrain fill depends on the site.
        </div>
        <template v-else>
          <div class="cost-header"><b>Materials</b><span>Available / required</span></div>
          <div class="bill">
            <button
              v-for="row in active.cost"
              :key="row.name"
              type="button"
              :aria-label="'How to make ' + row.name"
              :class="{ short: row.stock < row.amount }"
              @click="showIngredient(row.name, Math.max(1, row.amount - row.stock))"
            >
              <ResourceItemIcon :item="row.name" decorative />
              <span>{{ row.name }}</span> <b>{{ row.stock }} / {{ row.amount }}</b>
            </button>
            <span v-if="!active.cost.length">No materials required</span>
          </div>
        </template>
      </section>
    </CatalogPopover>
  </section>
</template>
<style scoped>
.structure-tile {
  position: relative;
  min-width: 0;
}
.structure-tile .model {
  width: 100%;
  height: 100%;
}
.market .structure-tile .build-action {
  --build-icon-color: currentColor;
  position: absolute;
  top: 2px;
  right: 2px;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  min-width: 44px;
  min-height: 44px;
  padding: 0;
  border: 1px solid #89e6ef;
  border-radius: 6px;
  background: #75deee;
  color: #08212e;
  cursor: pointer;
}
.market .structure-tile .build-action:hover:not(:disabled) {
  background: #9decf5;
  color: #08212e;
}
.market .structure-tile .build-action:disabled {
  filter: saturate(0);
  opacity: 0.5;
  cursor: default;
}
.build-action :deep(svg) {
  width: 16px;
  height: 16px;
}
.structure-tile .model :deep(.handle) {
  left: 0;
  right: auto;
}
.structure-tile .model .funded {
  top: auto;
  bottom: 40px;
  left: 6px;
  right: auto;
}
.structure-details {
  color: #e0f0f7;
  font: 13px/1.4 system-ui;
  min-width: 0;
}
.structure-details .heading {
  justify-content: flex-start;
  flex-wrap: wrap;
  gap: 4px;
}
.structure-details :deep(button) {
  min-width: 44px;
  min-height: 44px;
  padding: 4px 8px;
  border: 1px solid #52778a;
  border-radius: 6px;
  background: #173747;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.structure-details button:disabled {
  opacity: 0.5;
  cursor: default;
}
.structure-details button :deep(svg) {
  width: 16px;
  height: 16px;
}
.structure-details .preview {
  background: #7cdded;
  color: #08212e;
}
.structure-details p {
  margin: 8px 0;
}
.structure-details .bill {
  display: grid;
  gap: 6px;
}
.structure-details .bill > button {
  width: 100%;
  text-align: left;
  border-color: transparent;
  background: #17374780;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.structure-details .bill > button > span {
  flex: 1;
}
.structure-details .bill .short {
  color: #ffb986;
}
.structure-details .cost-header {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: #acc7d6;
  margin-bottom: 6px;
}
.structure-details .supply-actions {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}
.structure-details label {
  display: flex;
  align-items: center;
  gap: 4px;
}

.supply-actions:not(:empty) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin: 5px 0;
}
.auto {
  display: flex;
  gap: 4px;
  align-items: center;
  min-height: 44px;
  font-size: 13px;
  cursor: pointer;
}
.supply-actions small {
  color: #ffd39b;
  font-size: 12px;
}
.market .supply-actions .preview :deep(.build-icon) {
  color: #052232;
}
.supply-actions button {
  font-size: 13px;
  min-height: 44px;
}

.market {
  position: relative;
  container-type: size;
  grid-template-columns: minmax(0, 1fr);
  height: 100%;
  min-height: 0;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  color: #e5f4ff;
  background: #0b1c29;
  border-radius: inherit;
  overflow: hidden;
  --gutter: 8px;
}
.heading,
.stock,
.cost-header,
.market .search,
.market nav,
.market .preview {
  display: flex;
  align-items: center;
  gap: 8px;
}
.heading,
.cost-header {
  justify-content: space-between;
}
.browse {
  padding: 12px var(--gutter) 0;
  background: #102738;
}
.market h2,
.market h3 {
  font: 600 19px/1.2 system-ui;
  margin: 0;
  letter-spacing: 0;
}
.market h3 {
  font-size: 16px;
  margin-right: auto;
  overflow-wrap: anywhere;
}
.market h2 small {
  font-size: 13px;
  margin-left: 5px;
  color: #9cc5dc;
  font-variant-numeric: tabular-nums;
}
.stock {
  font-size: 13px;
  cursor: pointer;
  min-height: 44px;
}
.market label.stock input {
  margin: 0;
  width: 17px;
  height: 17px;
  min-height: 0;
  accent-color: #72e4ff;
}
.market .search {
  position: relative;
  flex: 1;
  min-width: 0;
}
.market .search svg {
  position: absolute;
  width: 18px;
  left: 12px;
  color: #9ac1d3;
}
.market .search input {
  min-height: 40px;
  width: 100%;
  background: #071923;
  padding: 7px 10px 7px 38px;
  cursor: text;
  border-color: #325469;
}
.market input::placeholder {
  color: #94b3c4;
}
.market nav {
  margin-top: 6px;
  gap: 0;
  justify-content: space-between;
}
.market h2 {
  display: flex;
  align-items: center;
  gap: 6px;
}
.market button.model.unfunded {
  filter: saturate(0);
  cursor: grab;
  opacity: 0.76;
}
.market button.model.unfunded[aria-describedby] {
  border-color: #b3c6d1;
}
.market button.supply-toggle {
  font-size: 12px;
  flex: none;
}
.market nav button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  --build-icon-color: currentColor;
  background: none;
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  min-height: 40px;
  padding: 0 7px;
  font-size: 13px;
  color: #b8d2e2;
}
.market nav button :deep(.build-icon) {
  width: 16px;
  height: 16px;
}
@media (max-width: 1100px), (pointer: coarse) {
  .market nav button {
    flex-direction: column;
    gap: 2px;
    min-height: 46px;
    flex: 1;
    padding: 0 2px;
    font-size: 12px;
  }
}
.market nav button[aria-pressed='true'] {
  color: #83e9ff;
  background: none;
  border-color: currentColor;
}
.market .rack {
  display: block;
  grid-auto-rows: max-content;
  align-content: start;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: #456779 transparent;
  gap: 9px;
  padding: 12px var(--gutter) 16px;
}
.market button.model {
  display: flex;
  flex-direction: column;
  gap: 0;
  justify-content: flex-start;
  align-items: stretch;
  position: relative;
  padding: 0;
  overflow: hidden;
  text-align: center;
  min-width: 0;
  min-height: 0;
  border: 1px solid #29495d;
  background: #102636;
  color: #dfeef5;
  border-radius: 10px;
}
.market button.model:is(:focus-visible, [aria-pressed='true']) {
  border-color: #7ceaff;
  box-shadow: inset 0 0 0 1px #7ceaff;
  background: #164259;
  color: white;
}
.market button:focus-visible,
.market input:focus-visible {
  outline: 2px solid #fbce95;
  outline-offset: 2px;
}
.model .title {
  flex: auto;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 3px;
  box-sizing: border-box;
  height: 36px;
  padding: 2px 4px;
  font: 500 11px/1.2 system-ui;
  overflow-wrap: anywhere;
}
.model .caption {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.card-cost,
.card-cost > span {
  display: flex;
  gap: 5px;
  align-items: center;
  justify-content: center;
  font: 600 11px/1 system-ui;
  font-variant-numeric: tabular-nums;
  color: #96f0cc;
}
.card-cost > span {
  gap: 2px;
  white-space: nowrap;
}
.card-cost .resource-item-icon {
  width: 17px;
  height: 17px;
  border-radius: 4px;
}
.card-cost .short {
  color: #ffd1aa;
}
@container (max-width: 460px) {
  .card-cost {
    gap: 3px;
  }
  .card-cost .resource-item-icon {
    width: 14px;
    height: 14px;
  }
}
.model .tier,
.model .funded {
  position: absolute;
  top: 7px;
  color: #a1bfd0;
}
.model .tier {
  left: 9px;
  max-width: calc(100% - 36px);
  text-align: left;
  background: #102738e8;
  font: 600 10px/1.1 system-ui;
  letter-spacing: 0.06em;
}
.model .funded {
  right: 8px;
  color: #88efbf;
  width: 15px;
  height: 15px;
}
.market .empty {
  grid-column: 1/-1;
  display: grid;
  gap: 12px;
  justify-items: center;
  padding: 28px 12px;
  color: #b6cfdd;
}
.market button.preview {
  background: #80e5ff;
  color: #052232;
  --build-icon-color: currentColor;
  border-color: transparent;
  font-weight: 650;
  min-width: 92px;
  min-height: 40px;
}
.market button.expand,
.market .browse button.filters {
  width: 44px;
  padding: 0;
  justify-content: center;
  min-height: 44px;
}
.desktop-hint {
  font-size: 13px;
  color: #9edbef;
}
.market button.preview:hover {
  background: #a3eeff;
}
.market p {
  margin: 4px 0 8px;
  font-size: 12px;
  line-height: 1.35;
  color: #bdd4e0;
  min-height: 32px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.cost-header {
  font-size: 12px;
  color: #accbdc;
}
.cost-header b {
  color: #ebf6fc;
  font-weight: 550;
}
.bill {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 6px;
  margin-top: 5px;
  min-height: 62px;
  align-content: start;
}
.market .bill > * {
  display: flex;
  gap: 6px;
  align-items: center;
  font-size: 12px;
  line-height: 1.1;
  min-width: 0;
}
.bill .resource-item-icon {
  width: 28px;
  height: 28px;
}
.bill b {
  margin-left: auto;
  white-space: nowrap;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: #8be4bd;
}
.bill .short b {
  color: #ffc198;
}
.market button.expand span,
.cost-strip {
  display: none;
}
/* One visible row of costs. Open Details for the full bill and supply controls. */
@media (max-width: 820px), (pointer: coarse), (max-height: 600px) {
  .market .cost-strip {
    display: flex;
    align-items: center;
    gap: 4px 12px;
    flex-wrap: wrap;
    padding-block: 3px;
    color: #a1d7e8;
    font: 600 13px/1.2 system-ui;
    font-variant-numeric: tabular-nums;
  }
  .cost-strip > span {
    display: flex;
    align-items: center;
    gap: 4px;
    color: #8be4bd;
  }
  .cost-strip .short {
    color: #ffc198;
  }
  .cost-strip .resource-item-icon {
    width: 23px;
    height: 23px;
  }
  @container (min-height: 281px) {
    /* The footer shows missing amounts. Keep the same items from appearing
       twice with different counts on a partially funded design. */
    .market .model .card-cost {
      display: none;
    }
  }
  @container (min-width: 300px) {
    .market button.expand span {
      display: inline;
    }
  }
}
@media (max-width: 1100px) {
  .market {
    --gutter: 12px;
  }
  .market .rack {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 820px), (pointer: coarse) {
  .market {
    --gutter: 10px;
  }
  .market .search input {
    min-height: 44px;
    font-size: 16px;
  }
  .browse {
    padding-top: 6px;
  }
  .market .search {
    margin-top: 3px;
  }
  .market .rack {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
    padding-top: 8px;
  }
  .market nav button {
    min-height: 44px;
    font-size: 12px;
    padding-inline: 4px;
  }
  .market nav {
    margin-top: 0;
  }
  .model .title {
    font-size: 12px;
    padding: 2px 6px 5px;
  }
  .market button.preview {
    min-height: 44px;
  }
  .bill {
    gap: 3px 6px;
    min-height: 53px;
  }
  .bill .resource-item-icon {
    width: 24px;
    height: 24px;
  }
  .market p {
    display: none;
  }
}
@container (max-width: 420px) {
  .market .rack {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .market .bill > * {
    font-size: 11px;
    gap: 4px;
  }
}
.market button.reset,
.market .browse button.filters {
  display: none;
}
.kit-quote {
  font-size: 13px;
  color: #bdd4e0;
}
.kit-quote b {
  display: block;
  color: #8be4bd;
  margin: 5px 0;
}
/* A short landscape sidebar has room for one scrollable catalog, never two panes. */
@container (max-width: 460px) {
  .market nav button {
    flex-direction: column;
    gap: 2px;
    min-height: 44px;
    padding-inline: 0;
    font-size: 11px;
    flex: 1;
  }
  .market .bill {
    grid-template-columns: 1fr;
  }
  .market h3 {
    font-size: 14px;
  }
}
@container (max-height: 560px) or (max-width: 420px) {
  .market h2 {
    display: none;
  }
  .market .browse {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0 8px;
    padding-top: 4px;
  }
  .market .search {
    grid-area: 1/1;
    margin: 0;
    min-width: 0;
  }
  .market .search input {
    min-width: 0;
    min-height: 44px;
  }
  .market nav {
    grid-column: 1/-1;
    margin: 0;
  }
  .market .rack {
    padding-top: 4px;
  }
  .market .model :deep(.stage) {
    max-height: 84px;
  }
}
@container (max-height: 360px) {
  .market .browse {
    grid-template-columns: minmax(0, 1fr) auto auto;
    padding: 4px 6px;
    gap: 4px;
  }
  .market button.reset,
  .market .browse button.filters {
    display: flex;
    min-height: 44px;
    font-size: 12px;
  }
  .market .browse button.filters {
    grid-column: 3;
  }
  .market .browse .heading {
    grid-row: 2;
    grid-column: 1/-1;
  }
  .market .browse:not(.filtersOpen) :is(.heading, nav) {
    display: none;
  }
  .market .model :deep(.stage) {
    max-height: 72px;
  }
  .market .model .title {
    height: 44px;
    padding-inline: 2px;
  }
}
@container (max-height: 360px) and (min-width: 370px) {
  .market .rack {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
.market.dragging {
  opacity: 0.52;
}
.market button.model.carrying {
  border-color: #83e9ff;
  cursor: grabbing;
}
@media (pointer: coarse), (hover: none) {
  .model .funded {
    right: auto;
    left: 9px;
    top: 22px;
  }
}
@media (max-width: 820px), (pointer: coarse), (max-height: 600px) and (min-width: 650px) {
  :global(.market-frame:has(.market.dragging)) {
    opacity: 0;
    pointer-events: none;
  }
}
.market.reading > :not(.reader) { display: none; }
.market .reader { position: absolute; inset: 0; }
</style>

<style scoped>
.journey-group {
  grid-column: 1 / -1;
  padding-block: 8px 2px;
}

.market p.journey-hint {
  display: block;
  -webkit-line-clamp: unset;
  min-height: 0;
  overflow: visible;
}
</style>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { orderBlueprints, blueprintJourney, blueprintPower } from '@/models/building/BuildJourney';
import { materialId } from '@/models/machines/MaterialAccess';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useProductionStore } from '@/stores/productionStore';
import { categoryIcons } from './StructureIcons';
import WorldSupply from './WorldSupply.vue';
import CatalogCard from './CatalogCard.vue';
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
}>();
const buildings = useBuildingStore();
const materials = useMaterialStore();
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
const supplying = ref(false);
const pinned = ref(false);
const filtersOpen = ref(false);
const expanded = ref(false);
const quote = ref<HTMLElement>();
const rack = ref<HTMLElement>();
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
    const usingKit =
      !!buildings.placingFromInventoryStackId && buildings.selectedBlueprintId === bp.id;
    return { bp, cost, usingKit, funded: usingKit || cost.every((row) => row.stock >= row.amount) };
  })
);
const filtered = computed(() => {
  const term = search.value.trim().toLowerCase();
  return cards.value.filter(
    ({ bp, funded }) =>
      (group.value === 'all' || group.value === bp.category) &&
      (!availableOnly.value || funded) &&
      (!term ||
        [bp.name, bp.description, ...(bp.tags ?? []), ...Object.keys(bp.resourceCost)]
          .join(' ')
          .toLowerCase()
          .includes(term))
  );
});
const active = computed(
  () => filtered.value.find(({ bp }) => bp.id === choice.value) ?? filtered.value[0]
);
const costStrip = computed(() => {
  const design = active.value;
  if (!design || design.usingKit) return [];
  return design.funded
    ? design.cost
    : design.cost
        .filter((row) => row.stock < row.amount)
        .map((row) => ({ ...row, amount: row.amount - row.stock }));
});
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
    supplying.value = false;
    queueError.value = '';
    expanded.value = false;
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
let touchDown = false;
const dragging = ref(false);
function carry(id: string, event: CatalogDrag) {
  if (!dragging.value && (props.locked || queueing.value || event.phase !== 'move')) return;
  if (!dragging.value) {
    lastScroll = rack.value?.scrollTop ?? 0;
    choice.value = id;
  }
  dragging.value = event.phase === 'move';
  pinned.value = dragging.value;
  emit('carry', id, event);
}
function plan(id: string) {
  if (props.locked || queueing.value) return;
  lastScroll = rack.value?.scrollTop ?? 0;
  emit('choose', id);
}
const touch = ref(window.matchMedia?.('(hover: none)').matches ?? false);
function hover(event: PointerEvent, id: string) {
  // Reopening under a stationary cursor should keep the previous selection.
  if (event.pointerType !== 'mouse' || pinned.value || supplying.value || queueing.value) return;
  touch.value = false;
  choice.value = id;
}
function pointerDown(event: PointerEvent) {
  touchDown = event.pointerType === 'touch';
  touch.value = touchDown;
}
watch([group, search, availableOnly], () => {
  filtersOpen.value = false;
  if (rack.value) rack.value.scrollTop = 0;
  pinned.value = false;
  choice.value = filtered.value[0]?.bp.id ?? '';
});
watch(
  () => props.open,
  async (open) => {
    if (!open) return;
    filtersOpen.value = false;
    expanded.value = false;
    pinned.value = false;
    choice.value = props.current;
    await nextTick();
    if (rack.value) {
      rack.value.scrollTop = lastScroll;
      rack.value.querySelector('[aria-describedby]')?.scrollIntoView?.({ block: 'nearest' });
    }
  }
);
onMounted(() => {
  if (props.current)
    rack.value?.querySelector('[aria-describedby]')?.scrollIntoView?.({ block: 'nearest' });
});
function select(event: MouseEvent, id: string) {
  pinned.value = true;
  choice.value = id;
  // On touch the first tap inspects the cost. Mouse and keyboard already saw it on hover/focus.
  const inspect =
    (event as PointerEvent).pointerType === 'touch' || (event.detail > 0 && touchDown);
  touchDown = false;
  if (!inspect) confirm(id);
}
function confirm(id: string) {
  const card = filtered.value.find((c) => c.bp.id === id);
  if (props.locked || !card?.funded || (!card.usingKit && !materials.canFund(card.bp.resourceCost)))
    return;
  plan(id);
}
function toggleDetails() {
  expanded.value = !expanded.value;
  filtersOpen.value = false;
  if (quote.value) quote.value.scrollTop = 0;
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
    :class="{ dragging }"
    aria-label="Structure marketplace"
    data-testid="structure-market"
  >
    <div class="browse" :class="{ filtersOpen }" :inert="expanded">
      <div class="heading">
        <h2>
          <WorldBuildIcon name="structures" /> Structures <small>{{ filtered.length }}</small>
        </h2>
        <label class="stock"><input type="checkbox" v-model="availableOnly" /> In budget</label>
      </div>
      <span class="journey-note"
        >Journey order · all plans available. Prerequisites are guidance.</span
      >
      <label class="search">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          aria-hidden="true"
        >
          <circle cx="10" cy="10" r="6.6" />
          <path d="m15 15 6 6" />
        </svg>
        <input
          type="search"
          aria-label="Search structures"
          :placeholder="touch ? 'Search' : 'Find a structure or material'"
          v-model="search"
        />
      </label>
      <button v-if="group !== 'all' || availableOnly" class="reset" type="button" @click="clear">
        Show all
      </button>
      <button
        class="filters"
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
          @click="
            group = id;
            filtersOpen = false;
          "
        >
          <WorldBuildIcon :name="categoryIcons[id]" />{{ label }}
        </button>
      </nav>
    </div>
    <div class="rack" ref="rack" :inert="expanded">
      <template v-for="({ bp, funded, cost }, index) in filtered" :key="bp.id">
        <h3
          class="journey-group"
          v-if="
            !index ||
            blueprintJourney(filtered[index - 1].bp.id).stage !== blueprintJourney(bp.id).stage
          "
        >
          {{ blueprintJourney(bp.id).stage }} · {{ blueprintJourney(bp.id).label }}
        </h3>
        <CatalogCard
          :blueprint="bp"
          @carry="carry(bp.id, $event)"
          class="model"
          type="button"
          :aria-label="bp.name"
          :aria-pressed="funded && active?.bp.id === bp.id"
          :aria-disabled="locked || !funded"
          :class="{ unfunded: !funded }"
          :aria-describedby="active?.bp.id === bp.id ? 'build-requirements' : undefined"
          :data-testid="'blueprint-' + bp.id"
          :disabled="locked"
          @pointermove="hover($event, bp.id)"
          @pointerdown="pointerDown"
          @focus="choice = bp.id"
          @click="select($event, bp.id)"
        >
          <small class="tier"
            >{{ blueprintJourney(bp.id).stage }} · {{ blueprintJourney(bp.id).label }}</small
          >
          <WorldBuildIcon v-if="funded" class="funded" name="check" />
          <span class="title">
            {{ bp.name }}
            <span v-if="active?.bp.id === bp.id && active.usingKit" class="card-cost"
              >1 kit from pack</span
            >
            <span v-else-if="active?.bp.id === bp.id" class="card-cost" aria-hidden="true">
              <span v-for="row in cost" :key="row.name" :class="{ short: row.stock < row.amount }">
                <ResourceItemIcon :item="row.name" decorative />{{ row.amount }}
              </span>
            </span>
          </span>
        </CatalogCard>
      </template>
      <div v-if="!filtered.length" class="empty">
        <span>No matching structures</span>
        <button @click="clear">Clear filters</button>
      </div>
    </div>
    <section
      class="quote"
      ref="quote"
      :class="{ expanded }"
      v-if="active"
      id="build-requirements"
      data-testid="blueprint-cost"
      :data-blueprint-id="active.bp.id"
    >
      <div class="heading">
        <h3>{{ active.bp.name }}</h3>
        <button
          v-if="!active.funded"
          type="button"
          data-testid="plan-blueprint"
          :disabled="locked || queueing"
          @click="plan(active.bp.id)"
        >
          <WorldBuildIcon name="pin" />Plan in 3D
        </button>
        <span v-else-if="!touch" class="desktop-hint">Click or drag into 3D</span>
        <button
          v-else
          class="preview"
          type="button"
          data-testid="preview-blueprint"
          :disabled="locked"
          @click="confirm(active.bp.id)"
        >
          Preview
        </button>
        <button
          type="button"
          class="expand"
          :aria-expanded="expanded"
          :aria-label="expanded ? 'Back to structures' : 'Show building details'"
          @click="toggleDetails"
        >
          <WorldBuildIcon :name="expanded ? 'back' : 'info'" />
          <span>{{ expanded ? 'Back' : 'Details' }}</span>
        </button>
      </div>
      <div class="cost-strip" v-if="!expanded">
        <template v-if="active.usingKit">1 kit from pack</template>
        <template v-else-if="costStrip.length">
          <b>{{ active.funded ? 'Cost' : 'Need' }}</b>
          <span v-for="row in costStrip" :key="row.name" :class="{ short: !active.funded }">
            <ResourceItemIcon :item="row.name" />{{ row.amount }}
          </span>
        </template>
        <template v-else>No materials required</template>
      </div>
      <div v-if="supply" class="supply-actions" @pointerenter="pinned = false">
        <button
          type="button"
          class="supply-toggle"
          :aria-expanded="supplying"
          @click="supplying = !supplying"
        >
          <WorldBuildIcon name="cargo" />{{ supplying ? 'Hide steps' : 'How to supply' }}
        </button>
        <label
          v-if="supply.canHaul && !supply.request && !supply.issues.length && supply.planned.length"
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
      <p v-if="!supplying">{{ active.bp.description }}</p>
      <div v-if="active.usingKit" class="kit-quote">
        <b>1 kit from pack</b> Terrain fill depends on the site.
      </div>
      <template v-else>
        <div class="cost-header"><b>Materials</b><span>Available / required</span></div>
        <div class="bill">
          <span
            v-for="row in active.cost"
            :key="row.name"
            :class="{ short: row.stock < row.amount }"
          >
            <ResourceItemIcon :item="row.name" decorative />
            <span>{{ row.name }}</span> <b>{{ row.stock }} / {{ row.amount }}</b>
          </span>
          <span v-if="!active.cost.length">No materials required</span>
        </div>
      </template>
    </section>
  </section>
</template>
<style scoped>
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
  grid-template-rows: auto minmax(0, 1fr) auto;
  color: #e5f4ff;
  background: #0b1c29;
  border-radius: inherit;
  overflow: hidden;
  --gutter: 16px;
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
  margin-top: 8px;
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
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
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
  height: 54px;
  padding: 3px 8px 6px;
  font: 550 13px/1.2 system-ui;
  overflow-wrap: anywhere;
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
.quote {
  box-sizing: border-box;
  border-top: 1px solid #40677e;
  background: #102738;
  padding: 10px var(--gutter) 14px;
  max-height: min(37dvh, 40cqh);
  overflow: auto;
  overscroll-behavior: contain;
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
.quote .heading {
  min-height: 44px;
}
.quote .heading button {
  min-height: 44px;
  flex: none;
}
.market .quote.expanded {
  position: absolute;
  inset: 0;
  max-height: none;
  z-index: 2;
  padding-top: 0;
}
.market .quote.expanded .heading {
  position: sticky;
  top: 0;
  z-index: 1;
  background: inherit;
  padding-block: 4px;
}
.market .quote.expanded p {
  display: block;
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
  gap: 3px 16px;
  margin-top: 5px;
  min-height: 62px;
  align-content: start;
}
.bill > span {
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
  .market .quote:not(.expanded) > :not(.heading, .cost-strip) {
    display: none;
  }
  .market .quote:not(.expanded) {
    padding-block: 4px;
  }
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
  .market .quote.expanded {
    scroll-padding-top: 60px;
  }
  @container (min-height: 281px) {
    /* The footer shows missing amounts. Keep the same items from appearing
       twice with different counts on a partially funded design. */
    .market .model .card-cost {
      display: none;
    }
  }
  @container (min-width: 300px) {
    .market .quote button.expand {
      width: auto;
      padding-inline: 8px;
    }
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
  .market .quote {
    padding-block: 6px 8px;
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
  .bill > span {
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
  .quote .heading {
    gap: 4px;
  }
  .quote .heading button {
    padding-inline: 6px;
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
  .market .quote {
    padding-block: 4px;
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
  .market .quote:not(.expanded) h3 {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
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
@container (max-height: 280px) {
  .market .quote:not(.expanded) .cost-strip {
    display: none;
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
</style>

<style scoped>
.journey-group {
  grid-column: 1 / -1;
  padding-block: 8px 2px;
}
.journey-note {
  display: block;
  font-size: 11px;
  color: #bdd4e0;
}
.market p.journey-hint {
  display: block;
  -webkit-line-clamp: unset;
  min-height: 0;
  overflow: visible;
}
</style>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { materialId } from '@/models/machines/MaterialAccess';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMaterialStore } from '@/stores/materialStore';
import BlueprintTurntable from './BlueprintTurntable.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{ current: string; open: boolean; locked: boolean }>();
const emit = defineEmits<{ choose: [id: string] }>();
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
const choice = ref(props.current);
const rack = ref<HTMLElement>();
const available = computed(() => materials.accessSnapshot().available);
const cards = computed(() =>
  buildings.availableBlueprints.map((source) => {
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
let lastScroll = 0;
let touchDown = false;
const touch = ref(window.matchMedia?.('(hover: none)').matches ?? false);
function hover(event: PointerEvent, id: string) {
  // Reopening under a stationary cursor should keep the previous selection.
  if (event.pointerType !== 'mouse') return;
  touch.value = false;
  choice.value = id;
}
function pointerDown(event: PointerEvent) {
  touchDown = event.pointerType === 'touch';
  touch.value = touchDown;
}
watch([group, search, availableOnly], () => {
  if (rack.value) rack.value.scrollTop = 0;
  choice.value = filtered.value[0]?.bp.id ?? '';
});
watch(
  () => props.open,
  async (open) => {
    if (!open) return;
    choice.value = props.current;
    await nextTick();
    if (rack.value) {
      rack.value.scrollTop = lastScroll;
      rack.value.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
    }
  }
);
onMounted(() => {
  if (props.current)
    rack.value?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
});
function select(event: MouseEvent, id: string) {
  choice.value = id;
  // On touch the first tap inspects the cost. Mouse and keyboard already saw it on hover/focus.
  const inspect =
    (event as PointerEvent).pointerType === 'touch' || (event.detail > 0 && touchDown);
  touchDown = false;
  if (!inspect) confirm(id);
}
function confirm(id: string) {
  lastScroll = rack.value?.scrollTop ?? 0;
  emit('choose', id);
}
function clear() {
  group.value = 'all';
  availableOnly.value = false;
  search.value = '';
}
</script>

<template>
  <section class="market" aria-label="Structure marketplace" data-testid="structure-market">
    <div class="browse">
      <div class="heading">
        <h2>
          Structures <small>{{ filtered.length }}</small>
        </h2>
        <label class="stock"><input type="checkbox" v-model="availableOnly" /> In budget</label>
      </div>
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
          placeholder="Find a structure or material"
          v-model="search"
        />
      </label>
      <button v-if="group !== 'all' || availableOnly" class="reset" type="button" @click="clear">
        Show all
      </button>
      <nav aria-label="Structure categories">
        <button
          v-for="[id, label] in groups"
          type="button"
          :key="id"
          :aria-label="'Filter by ' + label"
          :aria-pressed="group === id"
          @click="group = id"
        >
          {{ label }}
        </button>
      </nav>
    </div>
    <div class="rack" ref="rack">
      <button
        v-for="{ bp, funded, cost } in filtered"
        :key="bp.id"
        class="model"
        type="button"
        :aria-label="bp.name"
        :aria-pressed="active?.bp.id === bp.id"
        :aria-describedby="active?.bp.id === bp.id ? 'build-requirements' : undefined"
        :data-testid="'blueprint-' + bp.id"
        :disabled="locked"
        @pointermove="hover($event, bp.id)"
        @pointerdown="pointerDown"
        @focus="choice = bp.id"
        @click="select($event, bp.id)"
      >
        <span class="stage"><BlueprintTurntable :blueprint="bp" /></span>
        <small class="tier">T{{ bp.tier }}</small>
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
      </button>
      <div v-if="!filtered.length" class="empty">
        <span>No matching structures</span>
        <button @click="clear">Clear filters</button>
      </div>
    </div>
    <section
      class="quote"
      v-if="active"
      id="build-requirements"
      data-testid="blueprint-cost"
      :data-blueprint-id="active.bp.id"
    >
      <div class="heading">
        <h3>{{ active.bp.name }}</h3>
        <span v-if="!touch" class="desktop-hint">Click a model to preview</span>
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
      </div>
      <p>{{ active.bp.description }}</p>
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
.market {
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
  min-height: 32px;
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
.market nav button {
  background: none;
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  min-height: 40px;
  padding: 0 7px;
  font-size: 13px;
  color: #b8d2e2;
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
.model .stage {
  flex: none;
  width: 100%;
  aspect-ratio: 1.53;
  display: block;
  background:
    radial-gradient(ellipse at center bottom, #3e5e7050, #1c354650 70%),
    repeating-linear-gradient(0deg, #93c3de0c 0 1px, transparent 1px 22px),
    repeating-linear-gradient(90deg, #93c3de0c 0 1px, transparent 1px 22px);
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
}
.card-cost .resource-item-icon {
  width: 17px;
  height: 17px;
  border-radius: 4px;
}
.card-cost .short {
  color: #ffd1aa;
}
@media (max-width: 370px), (max-height: 600px) and (max-width: 799px) {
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
  border-top: 1px solid #40677e;
  background: #102738;
  padding: 10px var(--gutter) 14px;
  max-height: 37dvh;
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
  min-height: 40px;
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
@media (max-width: 520px) {
  .market .rack {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .bill > span {
    font-size: 11px;
    gap: 4px;
  }
}
.market button.reset {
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
@media (max-height: 600px) and (min-width: 650px) {
  .market button.reset {
    display: block;
    flex: none;
    min-height: 44px;
  }
  .market .search {
    min-width: 0;
  }
  .market {
    grid-template-columns: minmax(0, 1fr) minmax(245px, 35%);
    grid-template-rows: auto minmax(0, 1fr);
  }
  .market .browse {
    padding: 4px 10px;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .market h2,
  .market nav,
  .market .stock {
    display: none;
  }
  .market .search {
    margin: 0;
    width: 100%;
  }
  .market .model .stage {
    max-height: 31dvh;
  }
  .market .quote {
    grid-row: 1/3;
    grid-column: 2;
    max-height: none;
  }
  .market .bill {
    grid-template-columns: 1fr;
    gap: 6px;
  }
  .market .rack {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
</style>

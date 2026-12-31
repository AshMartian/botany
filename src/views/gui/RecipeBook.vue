<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { manualCraft } from './manualCraft';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMaterialStore } from '@/stores/materialStore';
import { type IBuildObject } from '@/models/building/BuildObject';
import { type ICraftingRecipe } from '@/models/building/CraftingRecipe';
import PlanFurnishing from './PlanFurnishing.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import BlueprintTurntable from './BlueprintTurntable.vue';
import RecipeMachines from './RecipeMachines.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import BuildAction from './BuildAction.vue';
import { useFabrication, type BookPage } from './useFabrication';

const props = defineProps<{
  start: BookPage;
  target?: IBuildObject;
  locked?: boolean;
  returnLabel: string;
}>();
const emit = defineEmits<{ close: []; busy: [busy: boolean]; preview: [id: string]; openStation: [id: string] }>();
const { catalog, stock, plan } = useFabrication();
const buildings = useBuildingStore(),
  materials = useMaterialStore();
const pages = ref<BookPage[]>([{ ...props.start }]);
const page = computed(() => pages.value[pages.value.length - 1]);
const pending = ref(false);
const disabled = computed(() => props.locked || pending.value);
const scroll = ref<HTMLElement>(),
  backButton = ref<HTMLButtonElement>();
const query = ref('');
const message = ref(''),
  success = ref(false);
const listPosition = ref(0);
const item = computed(() => (page.value.item ? catalog.value.id(page.value.item) : ''));
const site = computed(() =>
  page.value.station ? catalog.value.structure(page.value.station) : undefined
);
const furnishing = computed(() =>
  catalog.value.furnishings.find((f) => f.kind === page.value.furnishing)
);
const decor = computed(() =>
  catalog.value.furnishings.filter((f) =>
    [f.name, 'Furniture', f.kind === 'sofa' ? 'couch' : '', ...Object.keys(f.resourceCost)]
      .join(' ')
      .toLowerCase()
      .includes(query.value.trim().toLowerCase())
  )
);
const library = computed(() => !item.value && !site.value && !furnishing.value);
const routes = computed(() => catalog.value.routes(item.value));
const sources = computed(() => catalog.value.gathering(item.value));
const held = computed(() => stock.value.available[item.value] ?? 0);
const short = computed(() => Math.max(0, (page.value.need ?? 0) - held.value));
// Mixed ore and regolith can cover a single bill. Suggest only the batches
// allocated to this route, then recalculate the remainder after the order.
const suggestion = computed(() => {
  if (routes.value.length < 2 || page.value.recipe) return;
  const steps = plan({ [item.value]: held.value + Math.max(1, short.value) }).steps;
  return steps.find((s) => routes.value.some((r) => s.recipeId === r.id));
});
const recipe = computed(
  () =>
    routes.value.find((r) => r.id === (page.value.recipe ?? suggestion.value?.recipeId)) ??
    routes.value[0]
);
const batches = computed(
  () =>
    page.value.batches ??
    Math.min(
      100,
      suggestion.value?.batches ??
        Math.max(1, Math.ceil(short.value / (recipe.value?.outputQuantity ?? 1)))
    )
);
const entry = computed(() => site.value ?? furnishing.value ?? recipe.value);
const bill = computed(() =>
  entry.value
    ? catalog.value.quote(entry.value, stock.value.available, site.value ? 1 : batches.value)
    : undefined
);
const targetQuote = computed(
  () => props.target && catalog.value.quote(props.target, stock.value.available)
);
const nextPart = computed(
  () =>
    pages.value.length === 1 &&
    targetQuote.value?.cost.find((row) => row.missing && row.id !== item.value)
);
function followPart() {
  const part = nextPart.value;
  if (!disabled.value && part) pages.value = [{ item: part.id, need: part.amount }];
}
const craftCount = computed(() => check.value?.amount || batches.value);
// Warn before turning material already counted in the structure quote into parts.
const competing = computed(() => {
  if (!props.target || !recipe.value || filled.value) return [];
  const paid =
    craftCount.value === batches.value
      ? bill.value
      : catalog.value.quote(recipe.value, stock.value.available, craftCount.value);
  if (!paid?.funded) return [];
  return paid.cost.flatMap((input) => {
    const needed = targetQuote.value?.cost.find((c) => c.id === input.id)?.amount;
    const left = input.stock - input.amount;
    return needed && left < needed ? [{ ...input, needed, left }] : [];
  });
});
const bay = computed(() => {
  const from = pages.value.at(-2);
  if (!site.value || !from?.item) return;
  const r = catalog.value.routes(from.item).find((r) => !from.recipe || from.recipe === r.id);
  if (!r) return;
  const cell = catalog.value.stations(r).find((s) => s.bp.id === site.value?.id)?.bay;
  return (
    cell && {
      ...cell,
      quote: catalog.value.quote({ resourceCost: cell.cost }, stock.value.available),
    }
  );
});
const handCraftable = computed(() => !!recipe.value && !recipe.value.automationOnly && !recipe.value.requiresFactory && !recipe.value.poweredOnly);
const required = computed(() =>
  recipe.value?.requiresBuildingId
    ? catalog.value.structure(recipe.value.requiresBuildingId)
    : undefined
);
const check = computed(() =>
  recipe.value ? manualCraft(recipe.value, batches.value) : undefined
);
const filled = computed(
  () => page.value.need !== undefined && short.value === 0 && !page.value.batches
);
const steps = computed(() => {
  if (filled.value || !bill.value || bill.value.funded) return;
  const schedule = plan(bill.value.bill);
  return {
    ...schedule,
    orders: schedule.steps.flatMap((step) => {
      const r = catalog.value.recipes.find((r) => r.id === step.recipeId);
      return r ? [{ recipe: r, batches: step.batches }] : [];
    }),
  };
});
const list = computed(() =>
  catalog.value.recipes.filter((r) => catalog.value.matches(r, query.value))
);
const gatherList = computed(() =>
  Object.keys(catalog.value.fieldSources).filter(
    (id) =>
      !catalog.value.routes(id).length &&
      catalog.value.name(id).toLowerCase().includes(query.value.trim().toLowerCase())
  )
);
const notices = (text: string, ok: boolean) => {
  success.value = ok;
  message.value = text;
};
function busy(value: boolean) {
  pending.value = value;
  emit('busy', value);
}
function next(dest: BookPage) {
  if (disabled.value) return;
  if (library.value) listPosition.value = scroll.value?.scrollTop ?? 0;
  pages.value.push(dest);
}
function allRecipes() {
  const index = pages.value.findIndex((p) => !p.item && !p.station && !p.furnishing);
  if (index < 0) next({});
  else pages.value.splice(index + 1);
}
function inspect(name: string, need?: number) {
  next({ item: catalog.value.id(name), need });
}
function showRecipe(r: ICraftingRecipe, n = 1) {
  next({ item: r.outputItemId, recipe: r.id, batches: Math.min(100, n) });
}
function selectRoute(id: string) {
  page.value.recipe = id;
  page.value.batches = undefined;
  message.value = '';
}
function back() {
  if (disabled.value) return;
  if (pages.value.length > 1) pages.value.pop();
  else emit('close');
}
defineExpose({ back });
onMounted(() => backButton.value?.focus({ preventScroll: true }));
watch(page, async () => {
  message.value = '';
  await nextTick();
  if (scroll.value) scroll.value.scrollTop = library.value ? listPosition.value : 0;
  backButton.value?.focus({ preventScroll: true });
});
async function make() {
  const r = recipe.value;
  if (disabled.value || !r || !check.value?.ok || filled.value) return;
  const amount = craftCount.value;
  busy(true);
  try {
    const result = await buildings.craftRecipe(r.id, amount);
    notices(result.message, result.success);
    if (result.success && page.value.need !== undefined) {
      page.value.batches = undefined;
      page.value.recipe = short.value ? undefined : r.id;
    }
  } finally {
    busy(false);
  }
}
function changeBatches(delta: number) {
  page.value.batches = Math.max(1, Math.min(100, batches.value + delta));
  message.value = '';
}
function stationLabel(r: ICraftingRecipe) {
  const dependency = r.requiresBuildingId && catalog.value.structure(r.requiresBuildingId);
  if (!dependency) return 'Hand craft';
  return (r.automationOnly ? '' : 'Requires ') + dependency.name;
}
</script>

<template>
  <section class="book" data-testid="recipe-book" aria-label="Recipe book">
    <header class="bar">
      <button
        type="button"
        class="back"
        data-testid="recipe-back"
        ref="backButton"
        @click="back"
        :disabled="disabled"
      >
        <WorldBuildIcon name="back" />{{ pages.length === 1 ? returnLabel : 'Back' }}
      </button>
      <strong>Recipe book</strong>
      <button v-if="!library" type="button" class="all" @click="allRecipes" :disabled="disabled">
        All recipes
      </button>
    </header>
    <div ref="scroll" class="body">
      <template v-if="library">
        <label class="find"
          ><input
            type="search"
            placeholder="Search parts, resources or machines"
            aria-label="Search recipe book"
            v-model="query"
        /></label>
        <h4>
          Recipes <small>{{ list.length }}</small>
        </h4>
        <div class="entries">
          <button
            v-for="r in list"
            :key="r.id"
            type="button"
            class="entry"
            :data-testid="'book-' + r.id"
            @click="showRecipe(r)"
          >
            <ResourceItemIcon :item="r.outputItemId" decorative />
            <span
              ><strong>{{ r.name }}</strong
              ><small>{{ stationLabel(r) }}</small></span
            >
            <b>×{{ r.outputQuantity }}</b>
          </button>
        </div>
        <h4 v-if="gatherList.length">Gather & harvest</h4>
        <div class="entries">
          <button
            type="button"
            class="entry"
            v-for="id in gatherList"
            :key="id"
            @click="inspect(id)"
          >
            <ResourceItemIcon :item="id" decorative /><span
              ><strong>{{ catalog.name(id) }}</strong
              ><small>{{ catalog.gathering(id)[0].title }}</small></span
            >
          </button>
        </div>
        <h4 v-if="decor.length">Furnishings <small>Assembled in the floor editor</small></h4>
        <div class="entries" v-if="decor.length">
          <button
            v-for="f in decor"
            :key="f.kind"
            class="entry"
            :data-testid="'decor-' + f.kind"
            @click="next({ furnishing: f.kind })"
          >
            <svg class="plan-icon" viewBox="-1.8 -1.8 3.6 3.6" aria-hidden="true">
              <PlanFurnishing :kind="f.kind" />
            </svg>
            <span
              ><strong>{{ f.name }}</strong
              ><small>{{ Object.keys(f.resourceCost).join(' · ') }}</small></span
            >
          </button>
        </div>
        <p v-if="!list.length && !gatherList.length && !decor.length">
          No matches. Try a material such as iron.
        </p>
      </template>
      <template v-else>
        <div class="hero">
          <span class="model" v-if="site"><BlueprintTurntable :blueprint="site" /></span>
          <svg
            v-else-if="furnishing"
            class="plan-icon"
            viewBox="-1.8 -1.8 3.6 3.6"
            aria-hidden="true"
          >
            <PlanFurnishing :kind="furnishing.kind" />
          </svg>
          <ResourceItemIcon v-else :item="item" decorative />
          <div>
            <small v-if="site">Machine · Tier {{ site.tier }}</small>
            <small v-else-if="furnishing">Residential Tower · Furnishings</small>
            <small v-else-if="target">{{ target.name }}</small>
            <small v-else
              >Pack {{ stock.personal[item] ?? 0 }} · Storage {{ stock.storage[item] ?? 0 }}</small
            >
            <h3 data-testid="book-item">
              {{ site?.name ?? furnishing?.name ?? catalog.name(item) }}
            </h3>
            <span v-if="furnishing" class="amount" :class="{ lack: !bill?.funded }">{{
              bill?.funded ? 'Parts ready' : 'Parts needed'
            }}</span>
            <div v-else-if="!site" class="amount" :class="{ neutral: !held }">
              {{ held }} available
              <span v-if="page.need" :class="{ lack: short }">{{
                short ? short + ' missing' : 'Enough for this step'
              }}</span>
            </div>
            <span v-else>{{
              buildings.hasPlacedBuilding(site.id) ? 'Placed' : 'Not yet built'
            }}</span>
          </div>
        </div>
        <section
          v-if="filled && target && targetQuote?.funded"
          class="ready"
          data-testid="book-ready"
        >
          <span class="finish-model"><BlueprintTurntable :blueprint="target" /></span>
          <div>
            <strong>{{ target.name }} materials ready</strong>
            <div class="receipt">
              <span v-for="row in targetQuote.cost" :key="row.id"
                ><ResourceItemIcon :item="row.id" decorative /> {{ row.amount }}
                {{ row.name }}</span
              >
            </div>
            <small>Preview the site to check for extra terrain costs.</small>
          </div>
        </section>
        <p v-if="site">{{ site.description }}</p>
        <p v-if="furnishing">
          Component pricing is shown here. Each building can use basic materials or components for new furniture. Moving or reusing an existing piece is free.
        </p>
        <nav v-if="routes.length > 1" aria-label="Alternate recipes">
          <button
            v-for="r in routes"
            :key="r.id"
            :aria-pressed="r.id === recipe?.id"
            @click="selectRoute(r.id)"
            :disabled="disabled"
          >
            {{ r.name }}
          </button>
        </nav>
        <template v-if="recipe">
          <div class="yield">
            <div>
              <small>{{ recipe.name }}</small
              ><b>{{ recipe.outputQuantity * batches }} {{ catalog.name(item) }}</b>
            </div>
            <div class="stepper">
              <button
                @click="changeBatches(-1)"
                :disabled="disabled || batches === 1"
                aria-label="Fewer batches"
              >
                −
              </button>
              <button
                class="batch"
                :disabled="disabled || !page.need"
                title="Use the missing quantity"
                @click="page.batches = undefined"
              >
                {{ batches }} {{ batches === 1 ? 'batch' : 'batches' }}
              </button>
              <button
                @click="changeBatches(1)"
                :disabled="disabled || batches === 100"
                aria-label="More batches"
              >
                +
              </button>
              <button
                type="button"
                title="Reset to one batch"
                aria-label="Reset recipe to one batch"
                :disabled="disabled || batches === 1"
                @click="changeBatches(1 - batches)"
              >
                <WorldBuildIcon name="cancel" />
              </button>
            </div>
          </div>
          <p class="recipe-detail">{{ recipe.description }}</p>
          <button
            class="prerequisite"
            v-if="required && !recipe.automationOnly"
            @click="next({ station: required.id })"
          >
            <WorldBuildIcon name="structures" /> Requires {{ required.name }} ·
            {{ buildings.hasPlacedBuilding(required.id) ? 'Placed' : 'View build cost' }}
          </button>
        </template>
        <template v-if="bill">
          <h4>
            {{ site ? 'Construction materials' : filled ? 'For another batch' : 'Ingredients' }}
            <small>Available / required</small>
          </h4>
          <div class="inputs">
            <button
              type="button"
              class="input"
              v-for="row in bill.cost"
              :key="row.id"
              :data-testid="'ingredient-' + row.id"
              :disabled="disabled"
              @click="inspect(row.id, row.amount)"
            >
              <ResourceItemIcon :item="row.id" decorative /><span>{{ row.name }}</span
              ><b :class="{ lack: row.missing }">{{ row.stock }} / {{ row.amount }}</b>
              <WorldBuildIcon name="back" />
            </button>
          </div>
        </template>
        <p v-for="input in competing" :key="input.id" class="lack" data-testid="build-reserve">
          This leaves {{ input.left }} of the {{ input.needed }} {{ input.name }} needed for
          {{ target?.name }}.
        </p>
        <template v-if="bay">
          <h4>{{ bay.name }} <small>Install in a factory bay</small></h4>
          <div class="inputs">
            <button
              v-for="row in bay.quote.cost"
              :key="row.id"
              class="input"
              :disabled="disabled"
              @click="inspect(row.id, row.amount)"
            >
              <ResourceItemIcon :item="row.id" decorative /><span>{{ row.name }}</span>
              <b :class="{ lack: row.missing }">{{ row.stock }} / {{ row.amount }}</b>
              <WorldBuildIcon name="back" />
            </button>
          </div>
        </template>
        <RecipeMachines
          v-if="recipe"
          :key="recipe.id"
          :recipe="recipe"
          :catalog="catalog"
          :batches="batches"
          :locked="!!disabled"
          @busy="busy"
          @open-station="emit('openStation', $event)"
          @report="notices"
          @inspect="(id) => next({ station: id })"
        />
        <template v-if="sources.length">
          <h4>How to obtain</h4>
          <div class="source" v-for="s in sources" :key="s.title">
            <b>{{ s.title }}</b>
            <p>{{ s.text }}</p>
            <button v-if="s.station" :disabled="disabled" @click="next({ station: s.station })">
              <WorldBuildIcon name="structures" /> {{ catalog.structure(s.station)?.name }} · Build
              cost
            </button>
          </div>
        </template>
        <div class="schedule" v-if="steps">
          <h4>From raw materials</h4>
          <button
            v-for="(n, name) in steps.gather"
            :key="name"
            @click="inspect(String(name), n + (stock.available[catalog.id(String(name))] ?? 0))"
          >
            <ResourceItemIcon :item="String(name)" decorative />Gather {{ n }} {{ name }}
          </button>
          <button
            v-for="(step, i) in steps.orders"
            :key="step.recipe.id"
            :disabled="disabled"
            @click="showRecipe(step.recipe, step.batches)"
          >
            <span>{{ i + 1 }}</span
            ><ResourceItemIcon :item="step.recipe.outputItemId" decorative />
            <b
              >{{ step.recipe.name
              }}<small
                >{{ step.batches }} {{ step.batches === 1 ? 'batch' : 'batches' }} ·
                {{ stationLabel(step.recipe) }}</small
              ></b
            >
          </button>
        </div>
      </template>
    </div>
    <footer v-if="!library">
      <div v-if="message" role="status" :class="{ lack: !success }" class="notice">
        {{ message }}
      </div>
      <div class="actions">
        <template v-if="recipe && handCraftable && !targetQuote?.funded">
          <BuildAction
            class="cta"
            v-if="!filled"
            data-testid="book-craft"
            :title="check?.title"
            :disabled="disabled || !check?.ok"
            @click="make"
          >
            <WorldBuildIcon name="build" />Craft {{ recipe.outputQuantity * craftCount }}
            {{ catalog.name(item) }}{{ craftCount < batches ? ' now' : '' }}
          </BuildAction>
          <small v-if="!filled && !check?.ok">{{ check?.reason }}</small>
          <small v-else-if="!filled && craftCount < batches"
            >{{ craftCount }} of {{ batches }} batches ready</small
          >
        </template>
        <BuildAction
          class="cta"
          v-if="target && targetQuote?.funded"
          data-testid="book-preview"
          :disabled="disabled"
          @click="emit('preview', target.id)"
        >
          Preview {{ target.name }}
        </BuildAction>
        <button
          class="cta"
          v-else-if="filled && nextPart"
          :disabled="disabled"
          @click="followPart"
          data-testid="book-next"
        >
          Next <ResourceItemIcon :item="nextPart.id" decorative /> {{ nextPart.missing }}
          {{ nextPart.name }} →
        </button>
        <button
          v-else-if="filled || !recipe || !handCraftable"
          class="back"
          :disabled="disabled"
          @click="back"
        >
          <WorldBuildIcon name="back" /> {{ pages.length === 1 ? returnLabel : 'Previous step' }}
        </button>
        <button
          class="storage"
          type="button"
          :disabled="disabled"
          :aria-pressed="materials.useStorage"
          @click="materials.useStorage = !materials.useStorage"
        >
          Storage {{ materials.useStorage ? 'on' : 'off' }}
        </button>
      </div>
    </footer>
  </section>
</template>
<style scoped>
.book {
  --text: #e7f4fc;
  --cyan: #82e6ff;
  --muted: #aac6d6;
  --panel: #102a3b;
  --line: #2d4d62;
  color: var(--text);
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  min-width: 0;
  min-height: 0;
  height: 100%;
  background: #091c29;
  container-type: inline-size;
  font: 14px/1.4 system-ui;
  text-align: left;
  box-sizing: border-box;
}
.book * {
  box-sizing: border-box;
}
.book button {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 40px;
  font: inherit;
  padding: 6px 10px;
  text-align: left;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: #153346;
  color: var(--text);
  cursor: pointer;
  line-height: 1.2;
}
.book button:disabled {
  opacity: 0.58;
  cursor: default;
}
.book button:hover:enabled {
  background: #23465c;
  border-color: #63bad5;
}
.book button :deep(.build-icon) {
  color: currentColor;
}
.book :deep(button:focus-visible),
.book input:focus-visible {
  outline: 2px solid #ffce90;
  outline-offset: -2px;
}
.bar,
.actions,
.amount,
.yield,
.stepper,
.book nav,
.book h4 {
  display: flex;
  align-items: center;
  gap: 8px;
}
.bar,
footer {
  background: var(--panel);
  padding: 10px 15px;
}
.bar {
  border-bottom: 1px solid var(--line);
  gap: 14px;
}
.bar strong {
  font-size: 17px;
}
.bar .all,
.actions .storage {
  margin-left: auto;
}
.bar .all,
.book .back,
.book .storage,
.book .prerequisite,
.source button {
  color: var(--cyan);
  font: 550 13px system-ui;
}
.body {
  overflow: auto;
  min-height: 0;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: #4d798e transparent;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.body > * {
  flex: none;
}
.book h3,
.book h4,
.book p {
  margin: 0;
}
.book small,
.book p {
  color: var(--muted);
  font-size: 13px;
  line-height: 1.4;
}
.book small {
  display: block;
}
.book h4 {
  font-size: 14px;
  font-weight: 600;
  justify-content: space-between;
}
.book h4 small {
  font-weight: 400;
  font-size: 12px;
}
.hero {
  display: flex;
  align-items: center;
  gap: 14px;
  min-height: 84px;
}
.hero > .resource-item-icon,
.hero .model {
  background: radial-gradient(ellipse at 50% 90%, #254157, #102939);
  width: 86px;
  height: 86px;
  display: block;
  border-radius: 12px;
  border: 1px solid #3a5665;
}
.hero > .resource-item-icon {
  mix-blend-mode: screen;
  background: #102c40;
}
.hero .model {
  width: 124px;
}
.hero h3 {
  font: 650 23px/1.17 system-ui;
  margin: 3px 0 6px;
  letter-spacing: -0.03em;
}
.amount {
  color: #96e8bf;
  font-size: 13px;
  flex-wrap: wrap;
}
.amount span {
  padding-left: 9px;
  border-left: 1px solid var(--line);
}
.book .lack {
  color: #ffbe91;
}
.find input {
  font: 14px system-ui;
  width: 100%;
  height: 44px;
  border: 1px solid #37566c;
  background: #061620;
  color: var(--text);
  border-radius: 8px;
  padding: 8px 12px;
  min-width: 0;
}
.find input::placeholder {
  color: #98b7c9;
}
.entries,
.inputs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}
.book button.entry,
.book button.input {
  min-height: 52px;
  padding: 5px 9px 5px 5px;
  font-size: 13px;
  gap: 8px;
  justify-content: flex-start;
  background: #102939;
}
.entry strong {
  display: block;
  font-weight: 600;
}
.book .entry small {
  font-size: 11.5px;
  margin-top: 4px;
}
.entry b,
.input b {
  margin-left: auto;
  white-space: nowrap;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: #95edc7;
}
.input .resource-item-icon {
  width: 31px;
  height: 31px;
}
.input .build-icon {
  width: 15px;
  transform: rotate(180deg);
}
.entry .resource-item-icon {
  width: 50px;
  height: 50px;
}
.book nav {
  flex-wrap: wrap;
}
.book nav button {
  background: transparent;
  font-size: 13px;
}
.book nav button[aria-pressed='true'] {
  background: #163e53;
  color: #9aedff;
  border-color: #65cfe9;
}
.yield {
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 10px;
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
.yield b {
  font-size: 16px;
}
.stepper {
  gap: 0;
}
.stepper button {
  min-width: 44px;
  justify-content: center;
  padding: 0;
  font-size: 20px;
  color: var(--cyan);
}
.stepper .batch {
  font-size: 13px;
  border: 0;
  background: none;
  white-space: nowrap;
  min-width: 76px;
  color: #dfedf4;
  opacity: 1;
}
.schedule,
.source {
  padding: 12px;
  background: #102637;
  border: 1px solid #274356;
  border-radius: 10px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.schedule button {
  background: transparent;
  border-color: transparent;
  font-size: 13px;
  padding: 2px 4px;
}
.schedule button span {
  font: 600 11px system-ui;
  background: #2b485b;
  border-radius: 50%;
  width: 20px;
  padding: 3px;
  text-align: center;
}
.schedule button b {
  text-align: left;
  font-weight: 550;
}
.schedule button small {
  display: block;
  font-weight: 400;
  color: #8eddff;
  font-size: 11px;
}
.schedule .resource-item-icon {
  width: 27px;
  height: 27px;
}
.source button {
  align-self: flex-start;
}
footer {
  border-top: 1px solid var(--line);
}
.notice {
  font-size: 13px;
  color: #a4efc8;
  margin-bottom: 6px;
}
.actions {
  flex-wrap: wrap;
}
.actions .cta {
  background: #85e6fb;
  color: #0a2636;
  border: 0;
  font-weight: 650;
  justify-content: center;
  flex: 1;
  min-height: 44px;
}
.actions .cta:not(.build-command):hover:enabled {
  background: #b3f2ff;
  color: #0a2534;
}
.book .actions button.cta:disabled {
  background: #213d4b;
  border: 1px solid #38586b;
  color: #aac1cf;
  opacity: 1;
  cursor: not-allowed;
}
.actions .storage[aria-pressed='false'] {
  color: #ffcfad;
}
.actions small {
  font-size: 12px;
  max-width: 33%;
}
@container (max-width:500px) {
  .inputs,
  .entries {
    grid-template-columns: 1fr;
  }
  .book .bar {
    gap: 7px;
    padding: 7px 9px;
  }
  .bar button,
  .book .storage {
    font-size: 12px;
    padding: 5px 7px;
  }
  .bar strong {
    font-size: 14px;
  }
  .hero .model {
    width: 84px;
    height: 70px;
  }
  .hero > .resource-item-icon {
    width: 72px;
    height: 72px;
  }
  .hero h3 {
    font-size: 20px;
  }
  .body {
    gap: 10px;
    padding: 10px;
  }
  .actions small {
    max-width: none;
    width: 100%;
    order: 3;
  }
  footer {
    padding: 8px 10px;
  }
}
@media (pointer: coarse) {
  .book button {
    min-height: 44px;
  }
  .find input {
    font-size: 16px;
  }
}
@media (max-height: 480px) {
  .bar,
  footer {
    padding-block: 4px;
  }
  .body {
    padding-block: 7px;
    gap: 6px;
  }
  .hero {
    min-height: 62px;
  }
  .hero > .resource-item-icon {
    width: 62px;
    height: 62px;
  }
}
.cta .resource-item-icon {
  height: 24px;
  width: 24px;
}
@container (max-width:390px) {
  .find input {
    padding-inline: 8px;
  }
  .actions .cta {
    font-size: 13px;
  }
}
.plan-icon {
  width: 48px;
  height: 48px;
  background: #132f40;
  border-radius: 8px;
}
.hero .plan-icon {
  width: 82px;
  height: 82px;
  border: 1px solid #41667c;
}
.amount.neutral {
  color: var(--muted);
}
@media (max-height: 480px) and (min-width: 650px) {
  .recipe-detail,
  .yield small {
    display: none;
  }
  .body {
    gap: 5px;
    padding-block: 6px;
  }
  .yield {
    border-top: 0;
    padding-top: 0;
  }
  .hero {
    min-height: 48px;
  }
  .hero h3 {
    font-size: 18px;
  }
  .hero > .resource-item-icon {
    width: 48px;
    height: 48px;
  }
  .hero > div {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }
  .hero > div > small {
    order: 3;
  }
  .inputs button.input {
    min-height: 44px;
    padding-block: 3px;
  }
}
.ready {
  background: #103238;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px;
  border: 1px solid #397265;
  border-radius: 9px;
}
.ready strong {
  color: #a1efcf;
  display: block;
  font-size: 15px;
}
.ready .finish-model {
  display: block;
  width: 95px;
  flex: none;
  height: 88px;
}
.receipt,
.receipt span {
  display: flex;
  gap: 5px;
  align-items: center;
}
.receipt {
  flex-wrap: wrap;
  gap: 4px 12px;
  margin: 7px 0;
  font-size: 13px;
}
.receipt .resource-item-icon {
  width: 23px;
  height: 23px;
}
@container (max-width:400px) {
  .ready .finish-model {
    width: 66px;
    height: 72px;
  }
}
</style>

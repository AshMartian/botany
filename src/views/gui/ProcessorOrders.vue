<script setup lang="ts">
import { cycleSeconds } from '@/models/machines/ProcessorQueue';
import { assay } from '@/models/machines/RegolithRecovery';
import { computed, nextTick, ref, watch } from 'vue';
import { CraftingRegistry, recipeOutputs, possibleOutputs } from '@/models/building/CraftingRecipe';
import { recipeInputs, usedCapacity, bufferCapacity } from '@/models/machines/Production';
import {
  metals,
  refineryRoutes,
  isWetFallback,
  starterRefinery,
  refiningRecipe,
  REFINERY,
  type Metal,
  type RefinerySettings,
} from '@/models/machines/Refinery';
import { getItemDisplayName as name } from '@/models/inventory/ItemIconRegistry';
import type { LineKind } from '@/models/building/SitePlan';
import { useBuildingInspectorStore } from '@/stores/buildingInspectorStore';
import { useProductionStore } from '@/stores/productionStore';
import { useColonyStore } from '@/stores/colonyStore';
import { initialRecipe, useRecipePreference } from './replicatorChoice';
import { useStockTransferLimits } from './stockTransfer';
import IconSelect from './IconSelect.vue';
import QuantityControl from './QuantityControl.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import RecipeRoutes from './RecipeRoutes.vue';
import StorageGoalPanel from './StorageGoalPanel.vue';
import ProductionFlow from './ProductionFlow.vue';
import { revealInspectorSection } from './revealInspectorSection';

const props = defineProps<{ site: { id: string; blueprintId: string }; compact?: boolean }>();
defineEmits<{ connect: [kind: LineKind, source: boolean, item?: string]; queue: [] }>();
const p = useProductionStore(),
  inspector = useBuildingInspectorStore(),
  colony = useColonyStore();
const refinery = computed(() => props.site.blueprintId === REFINERY);
const unit = computed(() => p.data.units[props.site.id]);
const goal = computed(() => unit.value?.goal);
const target = computed(() => goal.value && CraftingRegistry.getById(goal.value.recipeId));
const draft = computed(() => inspector.session(props.site.id).order);
const settings = computed(() => unit.value?.refinery ?? starterRefinery);
const metal = computed(() => {
  const batchGoal = metals.find((m) => m === draft.value.recipe);
  return settings.value.auto ? settings.value.goal : (batchGoal ?? settings.value.goal);
});
const saving = ref(false),
  notice = ref(''),
  failed = ref(false);
const recipes = computed(() =>
  CraftingRegistry.getAllRecipes()
    .filter((r) => !r.requiresFactory && !r.poweredOnly)
    .map((r) => ({
      value: r.id,
      label: r.name,
      item: r.outputItemId,
      description:
        (r.level ?? 1) > colony.level
          ? 'Unlocks at level ' + r.level
          : Object.entries(r.inputs)
              .map(([item, n]) => n + ' ' + item)
              .join(' + ') +
            ' → ' +
            r.outputQuantity +
            ' ' +
            name(r.outputItemId),
      disabled: (r.level ?? 1) > colony.level,
    }))
);
watch(
  [() => props.site.id, () => p.ready],
  () => {
    if (!p.ready) return;
    notice.value = '';
    if (draft.value.initialized) return;
    Object.assign(draft.value, {
      initialized: true,
      recipe: refinery.value ? settings.value.goal : initialRecipe(props.site, unit.value),
      batches: 1,
    });
  },
  { immediate: true }
);
const stock = computed(() => unit.value?.stock ?? {});
const choice = computed(() =>
  refinery.value
    ? refiningRecipe(metal.value, stock.value, settings.value.allowRegolith)
    : draft.value.recipe
);
const selected = computed(() => CraftingRegistry.getById(choice.value));
const live = computed(() => (unit.value?.batches ? unit.value.recipeId : undefined));
const wetOrder = computed(
  () => !!(refinery.value && live.value && !unit.value?.automatic && isWetFallback(live.value))
);
const extraOrders = ref(false);
const hasGoal = computed(() => !!(goal.value?.storage || goal.value?.remaining));
const stockMode = computed({
  get: () => !hasGoal.value && !!inspector.session(props.site.id).stockMode,
  set: (value: boolean) => {
    inspector.session(props.site.id).stockMode = value;
  },
});
watch(hasGoal, () => {
  stockMode.value = false;
  extraOrders.value = false;
});
const showDraft = computed(() => !hasGoal.value || extraOrders.value);
const borrowed = computed(() =>
  refinery.value && unit.value?.supplyFor && live.value
    ? CraftingRegistry.getById(live.value)
    : undefined
);
const outputMetal = computed(
  () => metals.find((m) => m === borrowed.value?.outputItemId) ?? metal.value
);
function savedPercent(id: Metal) {
  const held = unit.value?.residue?.[id] ?? 0;
  return Math.floor((held * 1000) / assay[id].item) / 10;
}
const yields = computed(() => {
  const recipe =
    wetOrder.value && live.value
      ? CraftingRegistry.getById(live.value)
      : (borrowed.value ?? selected.value);
  return recipe ? possibleOutputs(recipe) : {};
});
const routeRecipe = computed(() =>
  !showDraft.value ? live.value || goal.value?.recipeId || choice.value : choice.value
);
const pendingOrders = computed(
  () => (unit.value?.upcoming?.length ?? 0) + Number(!!live.value && !unit.value?.automatic)
);
const repeat = computed(
  () => unit.value?.repeatRecipe && CraftingRegistry.getById(unit.value.repeatRecipe)
);
const locked = computed(() => saving.value || !p.ready);
const countValid = computed(
  () =>
    Number.isInteger(draft.value.batches) && draft.value.batches > 0 && draft.value.batches <= 100
);
const { loadLimit, collectLimit } = useStockTransferLimits(
  () => unit.value?.stock,
  () => bufferCapacity(props.site.blueprintId) - usedCapacity(unit.value)
);
const feeds = computed(() => {
  if (!routeRecipe.value) return [];
  const routes =
    wetOrder.value && live.value
      ? [live.value]
      : refinery.value
        ? refineryRoutes(outputMetal.value).slice(0, settings.value.allowRegolith ? 2 : 1)
        : [routeRecipe.value];
  return routes
    .flatMap((r) => Object.entries(recipeInputs(r)))
    .map(([id, count]) => ({
      id,
      count,
      load: Math.max(0, Math.min(count - (stock.value[id] ?? 0), loadLimit(id))),
    }));
});
// A moved Replicator can be waiting for supplies before its first batch starts.
const waitingForGoal = computed(() => !live.value && hasGoal.value);
const current = computed(() =>
  live.value
    ? CraftingRegistry.getById(live.value)
    : waitingForGoal.value
      ? target.value
      : selected.value
);
const collectable = computed(() => {
  const recipe = CraftingRegistry.getById(routeRecipe.value);
  if (!recipe || refinery.value) return {};
  return Object.fromEntries(Object.keys(recipeOutputs(recipe)).map((id) => [id, collectLimit(id)]));
});
const output = computed(() => {
  if (!current.value) return undefined;
  const id = Object.keys(recipeOutputs(current.value)).find((item) => stock.value[item] > 0);
  return id ? { id, n: collectLimit(id) } : undefined;
});
const input = computed(() => {
  if (!live.value) return undefined;
  const missing = Object.entries(recipeInputs(live.value))
    .map(([id, n]) => ({ id, need: n - (stock.value[id] ?? 0), available: loadLimit(id) }))
    .filter((item) => item.need > 0);
  const item = missing.find((f) => f.available) ?? missing[0];
  return item ? { ...item, load: Math.min(item.need, item.available) } : undefined;
});
const queueLabel = computed(() =>
  !countValid.value
    ? 'Set batches'
    : draft.value.batches === 1
      ? 'Queue 1 batch'
      : 'Queue ' + draft.value.batches + ' batches'
);
const inputCost = computed(() =>
  !countValid.value
    ? 'Choose 1–100 batches'
    : Object.entries(recipeInputs(choice.value))
        .map(([id, n]) => n * draft.value.batches + ' ' + name(id))
        .join(' + ')
);
async function commit(action: () => Promise<boolean>, success?: string) {
  if (locked.value) return;
  const id = props.site.id;
  saving.value = true;
  notice.value = '';
  try {
    const ok = await action();
    if (id === props.site.id) {
      failed.value = !ok;
      notice.value = ok
        ? success || (p.message === 'Refinery updated.' ? '' : p.message)
        : p.message || 'Could not save. Try again.';
    }
    return ok;
  } catch (error) {
    notice.value = error instanceof Error ? error.message : 'Could not save. Try again.';
    failed.value = true;
  } finally {
    saving.value = false;
  }
}
watch(notice, (text, _, onCleanup) => {
  if (!text || failed.value) return;
  const timer = window.setTimeout(() => (notice.value = ''), 4000);
  onCleanup(() => window.clearTimeout(timer));
});
const receipt = ref<HTMLElement>();
async function stopRestocking() {
  await commit(
    () => p.setProductionGoal(props.site.id),
    'Restocking stopped. Running batches finish.'
  );
  await nextTick();
  revealInspectorSection(receipt.value);
}
function change(changes: Partial<RefinerySettings>) {
  if (
    (Object.keys(changes) as (keyof RefinerySettings)[]).every(
      (key) => changes[key] === settings.value[key]
    )
  )
    return true;
  return commit(() => p.configureRefinery(props.site.id, changes));
}
async function chooseMetal(value: Metal) {
  const order = draft.value;
  if (!settings.value.auto || (await change({ goal: value }))) order.recipe = value;
}
function queue() {
  const n = draft.value.batches;
  if (!countValid.value || !selected.value) return;
  const id = props.site.id;
  return commit(
    () =>
      refinery.value
        ? p.configureRefinery(id, {}, { goal: metal.value, batches: n })
        : p.configureProcessor(id, choice.value, n, 'append'),
    `Queued ${n} ${n === 1 ? 'batch' : 'batches'} · ${refinery.value ? '' : n * selected.value.outputQuantity + ' '}${name(selected.value.outputItemId)}`
  );
}
function transfer(item: string, n: number, dir: 'deposit' | 'withdraw') {
  const id = props.site.id;
  return commit(
    () => p.transfer(id, item, n, dir),
    dir === 'withdraw' ? n + ' ' + name(item) + ' moved to pack' : undefined
  );
}
const { chooseRecipe, pendingRecipe, recipeError } = useRecipePreference(
  () => props.site,
  () => unit.value,
  (value) => {
    draft.value.recipe = value;
  }
);
function remember(value: string | number | boolean) {
  void chooseRecipe(String(value));
  notice.value = '';
}
</script>
<template>
  <section v-if="compact && current" class="orders compact" data-testid="quick-order">
    <div class="order-action">
      <ResourceItemIcon :item="output?.id ?? current.outputItemId" decorative />
      <span>
        <b>{{ name(output?.id ?? current.outputItemId) }}</b>
        <small v-if="output">{{ stock[output.id] }} ready</small>
        <small v-else-if="waitingForGoal">{{ goal?.status || 'Finding supplies' }}</small>
        <small v-else-if="!live">{{ inputCost }}</small>
        <small v-else-if="input">Needs {{ input.need }} {{ name(input.id) }}</small>
        <small v-else-if="unit?.status === 'Processing'"
          >{{ Math.floor(unit.progress) }} / {{ cycleSeconds(unit.recipeId) }} s</small
        >
        <small v-else>{{ unit?.status || 'Queued' }}</small>
      </span>
      <button
        v-if="output"
        class="primary"
        :disabled="locked || !output.n"
        :aria-label="
          output.n ? 'Take ' + output.n + ' ' + name(output.id) + ' to pack' : 'Pack full'
        "
        @click="transfer(output.id, output.n, 'withdraw')"
      >
        {{ output.n ? 'Take ' + output.n : 'Pack full' }}
      </button>
      <button
        v-else-if="!live && !waitingForGoal"
        class="primary"
        :disabled="locked || !countValid"
        @click="queue"
      >
        {{ queueLabel }}
      </button>
      <button
        v-else-if="input?.load"
        class="primary"
        :disabled="locked"
        :aria-label="'Load ' + input.load + ' ' + name(input.id)"
        @click="transfer(input.id, input.load, 'deposit')"
      >
        Load {{ input.load }}
      </button>
    </div>
    <p v-if="notice && (failed || !live)" role="status" :class="{ error: failed }">{{ notice }}</p>
  </section>
  <section
    v-else-if="!compact"
    class="orders"
    :data-testid="refinery ? 'refinery-panel' : 'replicator-orders'"
  >
    <div
      v-if="goal && target && !goal.storage"
      class="route-row goal"
      data-testid="production-goal"
    >
      <ResourceItemIcon :item="target.outputItemId" decorative />
      <span
        ><strong
          >{{ name(target.outputItemId) }} ·
          {{ (goal.batches - goal.remaining) * target.outputQuantity }} /
          {{ goal.batches * target.outputQuantity }}</strong
        >
        <small role="status">{{ goal.status }}</small></span
      >
      <button :disabled="locked" @click="commit(() => p.setProductionGoal(site.id))">
        {{ goal.remaining ? 'Stop goal' : 'Dismiss' }}
      </button>
    </div>
    <p ref="receipt" v-if="notice && (failed || !hasGoal)" role="status" :class="{ error: failed }">
      {{ notice }}
    </p>
    <StorageGoalPanel
      v-if="goal?.storage && target"
      :owner="site.id"
      :recipe="target.id"
      @stop="stopRestocking"
      :locked="locked"
      :repeat="repeat?.name"
      :item="target.outputItemId"
    />
    <small v-if="borrowed">
      Replicator goal · {{ name(outputMetal) }} · then {{ name(settings.goal) }}
    </small>
    <template v-if="refinery">
      <div class="toggle">
        <button
          :disabled="locked"
          :aria-pressed="settings.auto"
          @click="change({ auto: true, goal: metal })"
        >
          <WorldBuildIcon v-if="settings.auto" name="check" />Auto
        </button>
        <button :disabled="locked" :aria-pressed="!settings.auto" @click="change({ auto: false })">
          <WorldBuildIcon v-if="!settings.auto" name="check" />Batches
        </button>
        <button aria-label="Queue" @click="$emit('queue')">
          <WorldBuildIcon name="supply" />Queue {{ pendingOrders || '' }}
        </button>
      </div>
      <div class="toggle metals">
        <button
          v-for="m in metals"
          :key="m"
          :aria-label="name(m)"
          :aria-description="savedPercent(m) + '% saved. At 100% one item enters the buffer.'"
          :disabled="locked"
          :aria-pressed="metal === m"
          @click="chooseMetal(m)"
        >
          <span class="product"
            ><ResourceItemIcon :item="m" decorative /><WorldBuildIcon
              v-if="metal === m"
              name="check" /></span
          ><span class="metal-name"
            >{{ name(m) }}
            <small :data-saved="m">{{ savedPercent(m) }}% saved</small>
          </span>
          <span class="metal-track" aria-hidden="true"
            ><i :style="{ width: savedPercent(m) + '%' }"
          /></span>
        </button>
      </div>
      <label v-if="refineryRoutes(outputMetal).length > 1" class="fallback"
        ><input
          type="checkbox"
          :checked="settings.allowRegolith"
          :disabled="locked"
          @change="change({ allowRegolith: !settings.allowRegolith })"
        />{{ wetOrder ? 'Allow wet recovery' : 'Use Regolith + Water if ore runs short' }}</label
      >
      <small v-else-if="outputMetal === 'lithium'">Battery dose · 3 wet loads · 60 s</small>
      <small v-else>Dry recovery · 8 Regolith · no water</small>
      <small v-if="settings.auto && pendingOrders"
        >{{ name(settings.goal) }} after {{ pendingOrders }}
        {{ pendingOrders === 1 ? 'order' : 'orders' }}</small
      >
    </template>
    <button
      v-else-if="hasGoal"
      data-testid="other-orders"
      class="extra-orders"
      :aria-expanded="extraOrders"
      @click="extraOrders = !extraOrders"
    >
      <WorldBuildIcon :name="extraOrders ? 'back' : 'add'" />{{
        extraOrders ? 'Back to goal' : 'Other orders'
      }}
    </button>
    <IconSelect
      v-if="!refinery && showDraft"
      v-model="draft.recipe"
      class="recipe-field"
      label="Automatic recipe"
      :options="recipes"
      :disabled="locked"
      @change="remember"
      :busy="pendingRecipe"
    />
    <small v-if="recipeError" role="alert">{{ recipeError }}</small>
    <StorageGoalPanel
      v-if="stockMode && selected"
      :owner="site.id"
      :recipe="selected.id"
      :locked="locked"
      :repeat="repeat?.name"
      :item="selected.outputItemId"
    />
    <template v-if="showDraft && !stockMode && (!refinery || !settings.auto)">
      <QuantityControl
        compact
        v-model="draft.batches"
        label="Batches"
        :min="1"
        :max="100"
        :increments="[5, 10, 100]"
        :disabled="locked"
      />
      <div class="toggle">
        <button
          v-if="!refinery && !hasGoal"
          class="primary"
          :disabled="locked || !countValid || !selected"
          aria-describedby="goal-hint"
          @click="commit(() => p.setProductionGoal(site.id, choice, draft.batches))"
        >
          <WorldBuildIcon name="center" />Start auto goal
        </button>
        <button
          data-testid="queue-order"
          :class="{ primary: refinery || hasGoal }"
          :disabled="locked || !countValid || !selected"
          @click="queue"
        >
          <WorldBuildIcon name="add" />{{ live || refinery ? 'Add to queue' : queueLabel }}
        </button>
        <button
          v-if="!refinery && !goal?.storage && unit?.repeatRecipe !== choice"
          class="repeat-order"
          :disabled="locked || !selected"
          @click="commit(() => p.setRepeatRecipe(site.id, choice))"
        >
          Repeat when idle
        </button>
      </div>
    </template>
    <small v-if="!refinery && !hasGoal && !stockMode" id="goal-hint"
      >Goals use Terr-C, automatic refineries, belts and idle Terr-D.</small
    >
    <div v-if="!refinery && repeat && showDraft && !stockMode" class="toggle">
      <small
        >{{ goal?.storage ? 'Repeat paused during restocking' : 'Repeating when idle' }} ·
        {{ repeat.name }}</small
      ><button :disabled="locked" @click="commit(() => p.setRepeatRecipe(site.id))">
        Stop repeat
      </button>
    </div>
    <small v-if="refinery" class="carry-hint"
      >Each 100% makes one item. Extra progress carries over.</small
    >
    <ProductionFlow
      v-if="live || (showDraft && selected && !stockMode)"
      :recipe-id="live || choice"
      :unit="unit"
      :running="unit?.status === 'Processing'"
      :preview="!live"
      :compact="refinery"
      hide-upcoming
    >
      <template v-if="refinery" #output="{ id, quantity }">
        <component
          :is="stock[id] ? 'button' : 'div'"
          class="yield"
          :data-output="id"
          :title="quantity ? 'Next batch · +' + quantity + ' ' + name(id) : undefined"
          :disabled="locked || !collectLimit(id)"
          :aria-label="stock[id] ? 'Collect ' + name(id) : undefined"
          @click="stock[id] && collectLimit(id) && transfer(id, collectLimit(id), 'withdraw')"
        >
          <ResourceItemIcon :item="id" decorative />
          <span>{{ name(id) }}</span>
          <strong>{{
            stock[id]
              ? collectLimit(id)
                ? 'Collect ' + collectLimit(id)
                : 'Pack full'
              : quantity
                ? 'Next +' + quantity
                : 'Partial'
          }}</strong>
        </component>
      </template>
    </ProductionFlow>
    <small v-if="showDraft && !borrowed && live && live !== choice"
      >Editing {{ selected?.name }} · the current order is separate.</small
    >
    <template v-if="refinery && selected">
      <b>{{
        wetOrder
          ? 'Wet order · Regolith + Water'
          : refineryRoutes(outputMetal).length === 1
            ? 'Inputs per batch'
            : settings.allowRegolith
              ? 'Ore first · or wet recovery'
              : 'Ore only'
      }}</b>
      <div v-for="feed in feeds" :key="feed.id" class="route-row" :data-resource="feed.id">
        <ResourceItemIcon :item="feed.id" decorative /><span
          >{{ name(feed.id)
          }}<small>{{ stock[feed.id] ?? 0 }} / {{ feed.count }} buffered</small></span
        >
        <button
          v-if="feed.load"
          :disabled="locked"
          :aria-label="'Load ' + feed.load + ' ' + name(feed.id)"
          @click="transfer(feed.id, feed.load, 'deposit')"
        >
          Load {{ feed.load }}
        </button>
        <button
          :aria-label="'Feed ' + name(feed.id) + ' by conveyor'"
          @click="$emit('connect', 'belt', false, feed.id)"
        >
          <WorldBuildIcon name="belt" />Belt
        </button>
        <button
          v-if="feed.id === 'water'"
          aria-label="Connect a water pipe"
          @click="$emit('connect', 'pipe', false, 'water')"
        >
          <WorldBuildIcon name="pipe" />Pipe
        </button>
      </div>
      <b>Output belts</b>
      <small v-if="unit?.residue">Set a belt to Auto to send mixed metals to Storage.</small>
      <div class="toggle">
        <button
          v-for="id in Object.keys(yields)"
          :key="id"
          :aria-label="'Send ' + name(id)"
          @click="$emit('connect', 'belt', true, id)"
        >
          <WorldBuildIcon name="belt" /> Send {{ name(id) }}
        </button>
      </div>
    </template>
    <RecipeRoutes
      v-else-if="routeRecipe && !stockMode"
      :recipe-id="routeRecipe"
      :stock="stock"
      :takes="collectable"
      @take="(id, n) => transfer(id, n, 'withdraw')"
      :loads="Object.fromEntries(feeds.map((f) => [f.id, f.load]))"
      :disabled="locked"
      :draft="showDraft && live !== routeRecipe"
      @route="(id, inbound) => $emit('connect', 'belt', !inbound, id)"
      @load="(id, n) => transfer(id, n, 'deposit')"
    />
  </section>
</template>
<style scoped>
.orders .yield {
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr);
  text-align: left;
  align-items: center;
  min-height: 44px;
  gap: 0 4px;
  padding: 2px;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.orders .yield :deep(img) {
  width: 26px;
  height: 26px;
  grid-row: 1/3;
}
.yield strong {
  color: #abc6d0;
  font-weight: 400;
}
button.yield strong {
  color: #92f3e0;
  font-weight: 600;
}
.metals button {
  position: relative;
  overflow: hidden;
  padding: 3px 5px 5px;
}
.metal-name {
  display: grid;
  text-align: left;
  line-height: 1.2;
  overflow-wrap: anywhere;
}
.metal-name small,
.carry-hint {
  color: #bfdae5;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.metal-track {
  position: absolute;
  inset: auto 0 0;
  height: 3px;
  background: #0c202e;
}
.metal-track i {
  display: block;
  height: 100%;
  background: #79edca;
}
.toggle.metals {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.orders {
  display: grid;
  gap: 6px;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
}
.orders.compact {
  padding: 0 8px 6px;
}
.order-action {
  display: flex;
  gap: 8px;
  align-items: center;
  min-height: 44px;
}
.order-action span {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.order-action button {
  flex: none;
}
.order-action :deep(img) {
  width: 32px;
  height: 32px;
}
.toggle,
.fallback,
.route-row {
  display: flex;
  gap: 6px;
  align-items: center;
  flex-wrap: wrap;
}
.product {
  position: relative;
  display: flex;
}
.product > svg {
  position: absolute;
  right: -3px;
  bottom: -3px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #89e3e7;
  color: #102331;
  stroke-width: 3;
}
.toggle > * {
  flex: 1 1 auto;
}
.toggle > .repeat-order {
  flex: 0 0 auto;
}
button,
.fallback {
  min-height: 44px;
  cursor: pointer;
}
button {
  font: inherit;
  color: #def3ff;
  background: #18394c;
  border: 1px solid #42677a;
  border-radius: 7px;
  min-width: 44px;
  padding: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
}
.orders button[aria-pressed='true'],
.orders button.primary {
  background: #215369;
  border-color: #79e2ed;
  color: #c9faff;
}
.extra-orders {
  justify-self: start;
  padding-inline: 12px;
}
button:disabled {
  opacity: 0.55;
  cursor: default;
}
.route-row {
  padding: 6px;
  border: 1px solid #345361;
  background: #102735;
  border-radius: 8px;
}
.goal {
  border-color: #66dac9;
  color: #92f3e0;
}
.route-row span {
  flex: 1;
  min-width: 60px;
}
small {
  display: block;
  color: #b4d4df;
}
p {
  margin: 0;
  color: #83ecd9;
}
p.error {
  color: #ffbc89;
}
</style>

<style scoped>
@media (max-height: 450px) {
  .orders {
    gap: 4px;
  }
  .orders :deep(.recipe-field .select-label) {
    display: none;
  }
}
</style>

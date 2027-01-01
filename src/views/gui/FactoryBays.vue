<script setup lang="ts">
import { useTerrainStore } from '@/stores/terrainStore';
import { cycleSeconds } from '@/models/machines/ProcessorQueue';
import { recoverSoil } from '@/models/machines/RegolithRecovery';
import { machineSectionTarget } from './hubNavigation';
import { BORER_RECIPE } from '@/models/machines/BorerCrafting';
import { useBuildingInspectorStore } from '@/stores/buildingInspectorStore';
import UpcomingOrders from './UpcomingOrders.vue';
import { starterNames, starterLine, type FactoryStarter } from '@/models/machines/FactoryStarters';
import { useBuildingStore } from '@/stores/buildingStore';
import { beltKey } from '@/models/machines/FactoryEnergy';
import FactoryFloor from './FactoryFloor.vue';
import FactoryBelts from './FactoryBelts.vue';
import IconSelect, { type IconSelectOption } from './IconSelect.vue';
import QuantityControl from './QuantityControl.vue';
import {
  machinePose,
  placementError,
  factoryBayCount,
  moduleCount,
  MAX_FLOOR_MODULES,
  type MachinePose,
} from '@/models/building/FactoryLayout';
import { BATTERY_KWH, BAY_KW, IDLE_KW } from '@/models/machines/FactoryEnergy';
import WorldBuildIcon from './WorldBuildIcon.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import { computed, onBeforeUnmount, ref, watch, watchEffect } from 'vue';
import { recipeOutputs, CraftingRegistry } from '@/models/building/CraftingRecipe';
import { getItemDisplayName as name } from '@/models/inventory/ItemIconRegistry';
import {
  bayCatalog,
  bayForRecipe,
  recipeFitsBay,
  bayTypes,
  type BayKind,
  EXPANSION_COST,
  recipeFitsBelts,
} from '@/models/machines/FactoryBays';
import { STORAGE_ACCESS_RADIUS } from '@/models/machines/MaterialAccess';
import { bufferCapacity, recipeInputs, usedCapacity } from '@/models/machines/Production';
import { useColonyStore } from '@/stores/colonyStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useProductionStore } from '@/stores/productionStore';

const props = defineProps<{
  siteId: string;
  initialBay?: number;
  inspectorDraft?: boolean;
  layout?: boolean;
}>();
const inspector = useBuildingInspectorStore();
const retained = props.inspectorDraft ? inspector.session(props.siteId).factory : undefined;
const emit = defineEmits<{ route: [item: string, inbound: boolean] }>();
const production = useProductionStore(),
  materials = useMaterialStore(),
  inventory = useInventoryStore(),
  colony = useColonyStore();
const capacity = bufferCapacity('industrial_factory_01');
const unit = computed(() => production.data.units[props.siteId]);
const stock = computed(() => unit.value?.stock ?? {});
const used = computed(() => usedCapacity(unit.value));
const expanded = computed(() => unit.value?.expanded ?? false);
const count = computed(() => factoryBayCount(expanded.value));
const terrain = useTerrainStore();
const belts = computed(() => unit.value?.belts ?? []);
const meter = computed(() => unit.value?.meter);
const entry = useBuildingStore().worldBuild;
const focusBelt = entry?.focusId === props.siteId ? entry.floorBelt : undefined;
const editing = ref(props.layout || (retained?.editing ?? !!focusBelt));
const starter = ref<FactoryStarter>(retained?.starter ?? 'ore');
const groundReadiness = ref(0);
const expansionQuote = computed(() => {
  groundReadiness.value;
  terrain.lastUpdated;
  return editing.value && moduleCount(expanded.value) < MAX_FLOOR_MODULES
    ? production.factoryExpansionQuote(props.siteId)
    : { cost: EXPANSION_COST, fill: 0, yieldQty: 0, issue: undefined, loading: false };
});
// Terrain readiness is outside Pinia; retry only while its existing blocker is shown.
watchEffect((cleanup) => {
  if (!expansionQuote.value.loading) return;
  const timer = window.setTimeout(() => groundReadiness.value++, 500);
  cleanup(() => window.clearTimeout(timer));
});
const line = computed(() => starterLine(starter.value, expanded.value, unit.value?.residue));
const quantities = (record: Record<string, number>, byId = false) =>
  Object.entries(record)
    .map(([id, q]) => q + ' ' + (byId ? name(id) : id))
    .join(' + ');
const starterOptions = computed<IconSelectOption[]>(() =>
  (Object.keys(starterNames) as FactoryStarter[]).map((value) => {
    const plan = starterLine(value, expanded.value, unit.value?.residue);
    return {
      value,
      label: starterNames[value],
      item: plan.outputs.wire
        ? 'wire'
        : value === 'wafer'
          ? 'silicon_wafer'
          : Object.keys(plan.outputs)[0],
      description: [
        value === 'ore' ? quantities(plan.inputs) : plan.bays.filter(Boolean).length + ' machines',
        plan.belts.length === 1 ? '1 belt' : plan.belts.length + ' belts',
        plan.power + ' kW',
      ].join(' · '),
    };
  })
);
const missing = computed(() =>
  Object.fromEntries(
    Object.entries(line.value.cost)
      .map(([id, q]) => [id, q - materials.count(id)] as const)
      .filter(([, q]) => q > 0)
  )
);
const focused = belts.value.find((b) => beltKey(b) === focusBelt);

const bays = computed(() => unit.value?.bays ?? []);
const plan = computed(() =>
  Array.from({ length: count.value }, (_, i) => i).map((i) => ({
    i,
    bay: bays.value[i],
  }))
);
const planGroups = computed(() =>
  [
    { vacant: false, entries: plan.value.filter((p) => !!p.bay) },
    { vacant: true, entries: plan.value.filter((p) => !p.bay) },
  ].filter((group) => group.entries.length)
);
const index = ref(
    retained?.index ??
      props.initialBay ??
      (focused ? Math.max(0, focused.to, focused.to === -1 ? focused.from : 0) : 0)
  ),
  choice = ref<BayKind>(retained?.kind ?? 'mill'),
  recipeId = ref(retained?.recipe ?? ''),
  batches = ref(retained?.batches ?? 1);
const selected = computed(() => bays.value[index.value]);
const draft = ref<MachinePose | undefined>(retained?.pose ? { ...retained.pose } : undefined);
const pose = computed(() => draft.value ?? machinePose(index.value, selected.value));
const error = computed(() => placementError(bays.value, index.value, pose.value, expanded.value));
const attached = computed(() =>
  belts.value.some((b) => b.from === index.value || b.to === index.value)
);
function location(i: number) {
  const { x, z } = editing.value && i === index.value ? pose.value : machinePose(i, bays.value[i]);
  return (x < 0 ? 'West' : 'East') + ' · ' + (z > 1.8 ? 'entry' : z < -1.8 ? 'rear' : 'middle');
}
function toggle() {
  editing.value = !editing.value;
  draft.value = undefined;
  confirming.value = false;
  message.value = '';
}
function savePosition() {
  if (!active.value && !error.value)
    submit(() => production.moveBay(props.siteId, index.value, pose.value));
}
const active = computed(() => (selected.value?.batches ?? 0) > 0);
const pending = ref(false),
  confirming = ref(false),
  message = ref('');
const kit = computed(() => bayCatalog[choice.value]);
const costs = computed(() =>
  Object.entries(kit.value.cost).map(([item, required]) => ({
    item,
    required,
    available: materials.count(item),
  }))
);
const funded = computed(() => materials.canFund(kit.value.cost));
const recipes = computed(() =>
  CraftingRegistry.getAllRecipes().filter((r) => recipeFitsBay(r, selected.value?.kind))
);
const recipeOptions = computed<IconSelectOption[]>(() =>
  recipes.value.map((r) => ({
    value: r.id,
    label: r.name,
    item: r.outputItemId,
    description: `${quantities(recipeInputs(r.id), true)} → ${quantities(recoverSoil(r.id, unit.value?.residue)?.outputs ?? recipeOutputs(r), true)}${
      (r.level ?? 1) > colony.level
        ? ' · Requires level ' + r.level
        : !recipeFitsBelts(r, index.value, belts.value)
          ? ' · Belts need changing'
          : ''
    }`,
    disabled: (r.level ?? 1) > colony.level,
  }))
);
const recipe = computed(() => recipes.value.find((r) => r.id === recipeId.value));
const recovery = computed(() => recipe.value && recoverSoil(recipe.value.id, unit.value?.residue));
const outputs = computed(() => {
  if (!recipe.value) return [];
  const due = recovery.value?.outputs ?? recipeOutputs(recipe.value);
  return Object.keys(recovery.value?.possible ?? due).map((item) => {
    const quantity = due[item] ?? 0;
    const outlets = belts.value.filter((b) => b.from === index.value && b.item === item);
    return {
      item,
      quantity,
      outlets,
      buffered: !outlets.length || outlets.some((b) => b.to === -1),
    };
  });
});
const compatible = computed(
  () => !!recipe.value && recipeFitsBelts(recipe.value, index.value, belts.value)
);
const validOrder = computed(
  () =>
    recipe.value &&
    compatible.value &&
    (recipe.value.level ?? 1) <= colony.level &&
    Number.isInteger(batches.value) &&
    batches.value >= 1 &&
    batches.value <= 100
);
const inputs = computed(() => {
  if (!recipe.value) return [];
  return Object.entries(recipeInputs(recipe.value.id)).map(([item, required]) => {
    const feeds = belts.value.filter((b) => b.to === index.value && b.item === item);
    const inlet = feeds.find((b) => b.from === -1) ?? feeds[0];
    const sources = feeds.map((b) => (b.from === -1 ? 'buffer' : 'bay ' + (b.from + 1))).join(', ');
    const received = selected.value?.received?.[item] ?? 0;
    const have = stock.value[item] ?? 0;
    const carried = inventory.items.reduce((n, i) => n + (i.id === item ? i.quantity : 0), 0);
    const count = active.value
      ? (selected.value?.batches ?? 1)
      : validOrder.value
        ? batches.value
        : 1;
    const load =
      inlet && inlet.from !== -1
        ? 0
        : Math.max(
            0,
            Math.min(
              required * count -
                have -
                received -
                feeds.reduce((n, b) => n + (b.cargo?.quantity ?? 0), 0),
              carried,
              capacity - used.value
            )
          );
    return { item, required, have, load, inlet, sources, received };
  });
});

// Track stable values, since simulation commits replace state on every tick.
let mounting = true;
watch(
  [index, () => selected.value?.kind, () => selected.value?.recipeId],
  () => {
    if (mounting) {
      mounting = false;
      if (
        retained &&
        retained.baselineKind === selected.value?.kind &&
        retained.baselineRecipe === (selected.value?.recipeId ?? '')
      )
        return;
      // A different live machine/order invalidates a retained local pose/order draft.
      if (retained) draft.value = undefined;
    }
    const options = recipes.value.filter((r) => recipeFitsBelts(r, index.value, belts.value));
    recipeId.value =
      selected.value?.recipeId ||
      options.find((r) => r.id === 'refine_iron_ore')?.id ||
      options.find((r) => (r.level ?? 1) <= colony.level)?.id ||
      options[0]?.id ||
      '';
    batches.value = 1;
    confirming.value = false;
  },
  { immediate: true, flush: 'sync' }
);
// A journal link only prepares the controls. Installing and ordering still
// require the same paid actions as a manually selected factory recipe.
const openStarter = ref(false);
const starterPanel = ref<HTMLDetailsElement>();
watch(
  starter,
  (value) => {
    if (value === 'borer') starterPanel.value?.scrollIntoView?.({ block: 'nearest' });
  },
  { flush: 'post' }
);
watch(
  machineSectionTarget,
  (request) => {
    if (request?.buildingId !== props.siteId || !request.recipe || editing.value) return;
    const job = CraftingRegistry.getById(request.recipe.id);
    if (!job?.requiresFactory) return;
    if (job.id === BORER_RECIPE && !bays.value.some(Boolean)) {
      starter.value = 'borer';
      openStarter.value = true;
      return;
    }
    const kind = bayForRecipe(job.id);
    const installed = bays.value.findIndex(
      (bay, i) => bay?.kind === kind && !bay.batches && recipeFitsBelts(job, i, belts.value)
    );
    const slot = installed >= 0 ? installed : plan.value.find((p) => !p.bay)?.i;
    if (slot === undefined) return;
    select(slot);
    if (installed < 0) choice.value = kind;
    else {
      recipeId.value = job.id;
      batches.value = request.recipe.batches;
    }
  },
  { immediate: true }
);
// Shared inspector hosts opt in; standalone consoles retain their local-only drafts.
function retainDraft() {
  if (!props.inspectorDraft) return;
  inspector.session(props.siteId).factory = {
    index: index.value,
    kind: choice.value,
    recipe: recipeId.value,
    batches: batches.value,
    editing: editing.value,
    starter: starter.value,
    pose: draft.value ? { ...draft.value } : undefined,
    baselineKind: selected.value?.kind,
    baselineRecipe: selected.value?.recipeId ?? '',
  };
}
watch([index, choice, recipeId, batches, editing, starter, draft], retainDraft, {
  deep: true,
  immediate: true,
});
onBeforeUnmount(retainDraft);

function select(i: number) {
  if (i !== index.value) draft.value = undefined;
  index.value = i;
  confirming.value = false;
  message.value = '';
}
async function submit(operation: () => Promise<boolean>) {
  if (pending.value || !production.ready) return;
  pending.value = true;
  message.value = '';
  try {
    const saved = await operation();
    message.value = production.message || (saved ? 'Saved.' : 'The change could not be saved.');
    if (saved) confirming.value = false;
  } catch (error) {
    message.value =
      error instanceof Error ? error.message : 'Check the saved order before retrying.';
  } finally {
    pending.value = false;
  }
}
function togglePower() {
  submit(() => production.setBayPower(props.siteId, index.value, !!selected.value?.off));
}
function install() {
  if (!selected.value && funded.value && !error.value)
    submit(() =>
      editing.value
        ? production.installBay(props.siteId, index.value, choice.value, pose.value)
        : production.installBay(props.siteId, index.value, choice.value)
    );
}
function remove() {
  if (confirming.value && !active.value && !attached.value)
    submit(async () => {
      const ok = await production.removeBay(props.siteId, index.value);
      if (ok) draft.value = undefined;
      return ok;
    });
}
function order(stop = false) {
  if (stop ? !active.value : active.value || !validOrder.value) return;
  submit(() =>
    production.orderBay(props.siteId, index.value, recipeId.value, stop ? 0 : batches.value)
  );
}
function move(item: string, quantity: number, direction: 'deposit' | 'withdraw') {
  submit(() => production.transfer(props.siteId, item, quantity, direction));
}
</script>
<template>
  <section class="bays" data-testid="factory-bays" aria-label="Factory machine bays">
    <details
      v-if="!editing && !bays.some(Boolean)"
      :open="openStarter"
      class="starter"
      ref="starterPanel"
      data-testid="factory-starter"
    >
      <summary>Build a production line</summary>
      <IconSelect
        v-model="starter"
        label="Production line"
        :options="starterOptions"
        :disabled="pending"
        data-testid="factory-starter-select"
      />
      <template v-if="starter === 'borer'">
        <p><strong>Factory stock for one kit</strong></p>
        <div class="kit-inputs">
          <span v-for="(qty, part) in line.inputs" :key="part">
            <ResourceItemIcon :item="part" decorative />{{ qty }} {{ part }}
          </span>
        </div>
        <p>
          One press and three assembly cells feed a single order. Load the shared buffer and connect
          power by wire.
        </p>
      </template>
      <template v-else>
        <p>
          Load · <b>{{ quantities(line.inputs) }}</b>
        </p>
        <p>
          Collect · <b>{{ quantities(line.outputs, true) }}</b>
        </p>
        <p v-if="Object.keys(line.staged).length">
          {{ quantities(line.staged, true) }} stays on the line
        </p>
      </template>
      <p>Build cost · {{ quantities(line.cost) }}</p>
      <p v-if="line.level > colony.level">Reach level {{ line.level }} first.</p>
      <p v-else-if="Object.keys(missing).length" class="short">Missing {{ quantities(missing) }}</p>
      <button
        class="primary"
        type="button"
        :disabled="pending || line.level > colony.level || !materials.canFund(line.cost)"
        data-testid="install-line"
        @click="submit(() => production.buildStarterLine(props.siteId, starter))"
      >
        Install &amp; queue
      </button>
    </details>
    <div class="layout" :class="{ wide: editing }">
      <div class="bar">
        <strong>Production</strong
        ><span>{{ bays.filter(Boolean).length }} / {{ count }} fitted</span>
        <button
          type="button"
          class="switch"
          :aria-label="editing ? 'Production controls' : 'Edit factory floor'"
          :title="editing ? 'Production controls' : 'Edit factory floor'"
          :disabled="pending"
          data-testid="factory-floor-toggle"
          :aria-pressed="editing"
          @click="toggle"
        >
          <WorldBuildIcon :name="editing ? 'grid' : 'factoryFloor'" />
        </button>
      </div>
      <FactoryFloor
        v-if="editing"
        :bays="bays"
        :belts="belts"
        :index="index"
        :count="count"
        :expanded="expanded"
        :pose="pose"
        :error="error"
        :choice="choice"
        :pending="pending"
        @select="select"
        @place="draft = $event"
        @move="savePosition"
      />
      <div v-else class="plan" role="group" aria-label="Factory floor">
        <component
          v-for="group in planGroups"
          :key="String(group.vacant)"
          :is="group.vacant ? 'details' : 'div'"
          :data-testid="group.vacant ? 'factory-vacant' : 'factory-fitted'"
          class="bay-group"
        >
          <summary v-if="group.vacant">Add machine · {{ group.entries.length }} vacant</summary>
          <button
            v-for="{ i, bay } in group.entries"
            :key="i"
            type="button"
            class="slot"
            :data-testid="'factory-bay-' + i"
            :aria-pressed="index === i"
            :disabled="pending"
            :title="location(i)"
            :class="{ empty: !bay }"
            @click="select(i)"
          >
            <b>{{ i + 1 }}</b>
            <WorldBuildIcon :name="bay?.kind ?? 'add'" />
            <span v-if="bay"
              >{{ CraftingRegistry.getById(bay.recipeId ?? '')?.name ?? bayCatalog[bay.kind].name }}
              <small>{{ bay.off ? 'Off' : bay.batches ? bay.batches + ' left' : 'Idle' }}</small>
            </span>
            <span v-else>Empty</span>
            <progress
              v-if="bay?.batches"
              :value="bay.progress"
              :max="cycleSeconds(bay.recipeId)"
              aria-label="Current batch"
            />
          </button>
        </component>
      </div>
    </div>
    <details v-if="editing && moduleCount(expanded) < MAX_FLOOR_MODULES" class="expansion" open>
      <summary>
        {{ expanded ? 'Add adjoining floor section · 8 bays' : 'Widen floor · 2 bays' }}
      </summary>
      <div class="actions">
        <span
          class="cost"
          v-for="(q, k) in expansionQuote.cost"
          :key="k"
          :class="{ short: materials.count(k) < q }"
          ><ResourceItemIcon :item="k" decorative />{{ k }} {{ materials.count(k) }} / {{ q }}</span
        >
      </div>
      <button
        type="button"
        data-testid="factory-expand"
        :disabled="pending || !!expansionQuote.issue || !materials.canFund(expansionQuote.cost)"
        @click="submit(() => production.expandFactory(props.siteId, moduleCount(expanded), expansionQuote.fill, expansionQuote.yieldQty))"
      >
        {{ expanded ? 'Add floor module · ' + (count + 8) + ' bays' : 'Expand to 8 bays' }}
      </button>
      <small v-if="expansionQuote.issue" role="status">{{ expansionQuote.issue }}</small>
      <small v-else-if="expansionQuote.yieldQty">Leveling returns {{ expansionQuote.yieldQty }} Regolith</small>
    </details>
    <div class="editor">
      <div class="bar">
        <strong>Bay {{ index + 1 }} · {{ location(index) }}</strong>
        <span data-testid="factory-buffer">Shared buffer {{ used }} / {{ capacity }}</span>
      </div>
      <p v-if="!production.ready" role="status">Loading factory…</p>
      <template v-else-if="!selected">
        <small v-if="!editing && error" class="short"
          >{{ error }} Choose Edit floor &amp; belts to reposition.</small
        >
        <div class="choices" role="group" aria-label="Choose a machine">
          <button
            v-for="kind in bayTypes"
            :key="kind"
            type="button"
            :data-testid="'factory-kind-' + kind"
            :aria-pressed="choice === kind"
            :disabled="pending"
            @click="
              choice = kind;
              message = '';
            "
          >
            <WorldBuildIcon :name="kind" />
            {{ bayCatalog[kind].name }}
          </button>
        </div>
        <p>{{ kit.description }} Uses {{ BAY_KW[choice] }} kW while working.</p>
        <div class="actions" aria-label="Available materials and installation cost">
          <span
            class="cost"
            v-for="cost in costs"
            :key="cost.item"
            :class="{ short: cost.available < cost.required }"
          >
            <ResourceItemIcon :item="cost.item" decorative />{{ cost.item }} {{ cost.available }} /
            {{ cost.required }}
          </span>
        </div>
        <small
          >Available / required · pack{{
            materials.useStorage ? ' and storage within ' + STORAGE_ACCESS_RADIUS + ' m' : ' only'
          }}</small
        >
        <button
          type="button"
          class="primary"
          data-testid="factory-install"
          @click="install"
          :disabled="!funded || pending || !!error"
        >
          <WorldBuildIcon name="build" />
          {{ funded ? 'Install ' + kit.name + ' in bay ' + (index + 1) : 'More materials needed' }}
        </button>
      </template>
      <template v-else-if="confirming">
        <p>
          Remove {{ bayCatalog[selected.kind].name }} from bay {{ index + 1 }}? The materials return
          to your pack. Shared stock stays here.
        </p>
        <div class="actions">
          <button type="button" :disabled="pending" @click="confirming = false">
            <WorldBuildIcon name="cancel" />
            Cancel
          </button>
          <button
            type="button"
            class="danger"
            data-testid="factory-confirm-remove"
            :disabled="pending || active"
            @click="remove"
          >
            <WorldBuildIcon name="remove" />
            Confirm removal
          </button>
        </div>
      </template>
      <template v-else>
        <div class="bar">
          <span
            >{{ bayCatalog[selected.kind].name }} ·
            {{ selected.status || (active ? 'Queued' : 'Idle') }}</span
          >
          <button
            type="button"
            class="quiet"
            v-if="!active"
            :disabled="pending || attached"
            data-testid="factory-remove"
            @click="
              confirming = true;
              message = '';
            "
          >
            <WorldBuildIcon name="remove" />
            Remove
          </button>
        </div>
        <div class="bar">
          <span
            >{{ BAY_KW[selected.kind] }} kW ·
            {{ ((BAY_KW[selected.kind] * cycleSeconds(recipeId)) / 3600).toFixed(3) }} kWh / batch ·
            {{
              selected.off
                ? 'Off'
                : !meter?.powered.includes(index)
                  ? 'Standby'
                  : active
                    ? 'Powered'
                    : IDLE_KW + ' kW idle'
            }}</span
          >
          <button
            type="button"
            data-testid="factory-power"
            :disabled="pending"
            @click="togglePower"
          >
            <WorldBuildIcon name="power" />{{ selected.off ? 'Turn on' : 'Turn off' }}
          </button>
        </div>
        <small v-if="attached && !active"
          >Disconnect belts in the floor editor before removal.</small
        >
        <form v-if="!active" class="actions" @submit.prevent="order()">
          <IconSelect
            v-model="recipeId"
            label="Recipe"
            :options="recipeOptions"
            :disabled="pending"
            data-testid="factory-recipe"
          />
          <QuantityControl
            v-model="batches"
            label="Batches"
            :min="1"
            :max="100"
            :step="1"
            :disabled="pending"
            data-testid="factory-batches"
            required
          />
          <button
            type="submit"
            class="primary"
            data-testid="factory-order"
            :disabled="pending || !validOrder"
          >
            <WorldBuildIcon name="save" />
            Queue order
          </button>
        </form>
        <div class="actions" v-else>
          <div class="recipe">
            <b>{{ recipe?.name }} · {{ selected.batches }} left</b>
            <UpcomingOrders :jobs="selected.upcoming" />
            <progress
              aria-label="Batch progress"
              data-testid="factory-progress"
              :value="selected.progress"
              :max="cycleSeconds(recipeId)"
            />
            <small
              >{{ selected.progress.toFixed(1) }} / {{ cycleSeconds(recipeId) }} powered
              seconds</small
            >
          </div>
          <button type="button" data-testid="factory-stop" @click="order(true)" :disabled="pending">
            <WorldBuildIcon name="pause" />
            Stop order
          </button>
        </div>
        <small v-if="recipe?.batchPowerKw" data-testid="factory-process-power">
          {{ recipe.batchPowerKw }} kW while processing · wired factory required
        </small>
        <small v-if="!active && validOrder && recipe" data-testid="factory-order-summary">
          Order total ·
          {{
            quantities(
              Object.fromEntries(inputs.map((input) => [input.item, input.required * batches])),
              true
            )
          }}
          →
          {{
            quantities(
              recoverSoil(recipe.id, unit?.residue, batches)?.outputs ??
                Object.fromEntries(outputs.map((o) => [o.item, o.quantity * batches])),
              true
            )
          }}.
        </small>
        <small class="short" v-if="recipe && !compatible"
          >Choose a recipe matching your belts or disconnect them in the floor editor.</small
        >
        <template v-if="recipe">
          <small
            >Per batch · {{ cycleSeconds(recipeId) }} powered seconds ·
            {{
              inputs.some((input) => input.inlet) ? 'linked inputs use belts' : 'from shared stock'
            }}</small
          >
          <div class="flow" v-for="input in inputs" :key="input.item">
            <span
              ><ResourceItemIcon :item="input.item" decorative />{{ input.required }}
              {{ name(input.item) }} ·
              {{
                input.inlet
                  ? input.received + ' received from ' + input.sources
                  : input.have + ' here'
              }}</span
            >
            <button
              v-if="input.load"
              type="button"
              :data-testid="'factory-load-' + input.item"
              :aria-label="'Load ' + input.load + ' ' + name(input.item) + ' from pack'"
              :disabled="pending"
              @click="move(input.item, input.load, 'deposit')"
            >
              <WorldBuildIcon name="load" />
              Load {{ input.load }}
            </button>
            <button
              type="button"
              v-if="!input.inlet || input.inlet.from === -1"
              :data-testid="'factory-feed-' + input.item"
              :aria-label="'Feed ' + name(input.item) + ' by conveyor'"
              :disabled="pending"
              @click="emit('route', input.item, true)"
            >
              <WorldBuildIcon name="belt" />
              Feed →
            </button>
          </div>
          <small v-if="outputs.length > 1"
            >All co-products need output space. Route or collect each output if the line
            stops.</small
          >
          <div
            v-for="output in outputs"
            :key="output.item"
            class="flow output"
            :data-output="output.item"
          >
            <span
              ><ResourceItemIcon :item="output.item" decorative />{{ name(output.item) }} ·
              {{ output.quantity ? 'Next +' + output.quantity : 'Partial' }} ·
              {{
                output.outlets.length
                  ? '→ ' +
                    output.outlets
                      .map((b) => (b.to === -1 ? 'buffer' : 'bay ' + (b.to + 1)))
                      .join(', ')
                  : (stock[output.item] ?? 0) + ' here'
              }}</span
            >
            <button
              v-if="stock[output.item] && output.buffered"
              type="button"
              :data-testid="'factory-collect-' + output.item"
              :aria-label="'Collect ' + name(output.item) + ' to pack'"
              :disabled="pending"
              @click="move(output.item, stock[output.item], 'withdraw')"
            >
              <WorldBuildIcon name="collect" />
              Collect
            </button>
            <button
              type="button"
              v-if="output.buffered"
              :data-testid="'factory-send-' + output.item"
              :aria-label="'Send ' + name(output.item) + ' by conveyor'"
              :disabled="pending"
              @click="emit('route', output.item, false)"
            >
              <WorldBuildIcon name="belt" />
              Send →
            </button>
          </div>
        </template>
      </template>
      <p v-if="pending || message" role="status" class="feedback">
        {{ pending ? 'Saving…' : message }}
      </p>
    </div>
    <div class="meter" data-testid="factory-energy">
      <strong
        >{{ meter?.connected ? 'Grid connected' : 'Off grid' }} ·
        {{ (meter?.chargeKwh ?? 0).toFixed(3) }} / {{ BATTERY_KWH }} kWh</strong
      >
      <progress :value="meter?.chargeKwh ?? 0" :max="BATTERY_KWH" aria-label="Factory battery" />
      <span
        >{{ (meter?.inputKw ?? 0).toFixed(1) }} kW in · {{ (meter?.drawKw ?? 0).toFixed(1) }} /
        {{ (meter?.demandKw ?? 0).toFixed(1) }} kW drawn ·
        {{ (meter?.usedKwh ?? 0).toFixed(2) }} kWh used</span
      >
      <small v-if="!meter?.connected"
        >Connect a generator directly or through a pylon to charge this factory.</small
      >
    </div>
    <FactoryBelts
      v-if="editing"
      :bays="bays"
      :belts="belts"
      :pending="pending"
      :running="meter?.runningBelts ?? []"
      :focus-belt="focusBelt"
      @tune="
        (key, side, value) => submit(() => production.tuneBelt(props.siteId, key, side, value))
      "
      @power="
        (b) => submit(() => production.setBeltPower(props.siteId, b.from, b.to, b.item, !!b.off))
      "
      @connect="
        (from, to, item) => submit(() => production.connectBelt(props.siteId, from, to, item))
      "
      @disconnect="(b) => submit(() => production.removeBelt(props.siteId, b.from, b.to, b.item))"
    />
    <small class="hint">Edit floor &amp; belts to move machines, connect ports or expand.</small
    >
  </section>
</template>
<style scoped>
.starter {
  flex: 1 1 100%;
  background: #103541;
  border-radius: 7px;
  padding: 0 10px;
  color: #d8eff6;
}
.kit-inputs {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(145px, 1fr));
  gap: 4px;
}
.kit-inputs span {
  background: #082733;
  border-radius: 4px;
  padding: 3px;
  display: flex;
  align-items: center;
  gap: 5px;
}
.kit-inputs img {
  width: 24px;
  height: 24px;
}
.starter :deep(.select-label) {
  display: none;
}
.starter summary {
  min-height: 44px;
  box-sizing: border-box;
  cursor: pointer;
  color: #94f4db;
  padding: 13px 0;
  font-weight: 650;
}
.starter button {
  width: fit-content;
  margin-bottom: 10px;
  min-height: 44px;
}
.starter p {
  margin: 7px 0;
}

.bays {
  container-type: inline-size;
  display: flex;
  gap: 10px 18px;
  flex-wrap: wrap;
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  font-size: 13px;
  line-height: 1.35;
  color: #e3f2fa;
  padding: 12px;
  background: #091b27;
  border: 1px solid #325269;
  border-radius: 10px;
  margin: 8px 0;
  text-align: left;
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}
.layout {
  flex: 1 1 228px;
  min-width: 0;
}
.layout.wide {
  flex: 1 1 298px;
}
.switch {
  width: 100%;
  margin: 6px 0;
}
.expansion {
  display: grid;
  gap: 6px;
  border-top: 1px solid #365163;
  padding-top: 8px;
}
.meter {
  flex: 1 1 100%;
  display: flex;
  align-items: center;
  gap: 6px 12px;
  flex-wrap: wrap;
  background: #132c3a;
  padding: 8px;
  border-radius: 5px;
}
.meter strong {
  color: #90e4f0;
}
.meter progress {
  max-width: 118px;
}
.editor {
  flex: 2 1 310px;
  display: grid;
  align-content: start;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  min-width: 0;
}
.bar,
.actions,
.flow,
.axis,
.cost,
.flow span {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.bar,
.axis {
  justify-content: space-between;
  color: #b8d0de;
}
.bar strong {
  color: #83e5f3;
}
.bays :is(button, input, select) {
  box-sizing: border-box;
  background: #173446;
  border: 1px solid #486c80;
  border-radius: 6px;
  color: inherit;
  font: inherit;
  cursor: pointer;
  padding: 6px 9px;
  max-width: 100%;
  min-width: 0;
  min-height: 44px;
}
.bays button:disabled {
  opacity: 0.58;
  cursor: default;
}
.bays button:hover:not(:disabled),
.bays button[aria-pressed='true'] {
  background: #19475b;
  border-color: #82e5f5;
  color: #bdf5ff;
}
.bays :focus-visible {
  outline: 2px solid #ffcb80;
  outline-offset: 2px;
}
.bays button.primary {
  --build-icon-color: currentColor;
  background: #83e5f3;
  color: #081e2a;
  border-color: #83e5f3;
  font-weight: bold;
}
.bays button.danger,
.bays .short {
  color: #ffb299;
}
.bay-group {
  width: 100%;
}
.bay-group summary,
.expansion summary {
  min-height: 44px;
  display: flex;
  align-items: center;
  cursor: pointer;
}
.bay-group summary::before,
.expansion summary::before {
  content: '▸';
  margin-right: 6px;
}
.bay-group[open] summary::before,
.expansion[open] summary::before {
  content: '▾';
}
.bay-group button.slot {
  width: 100%;
}
.expansion {
  flex-basis: 100%;
}
.expansion > button {
  width: fit-content;
  min-height: 44px;
}
.plan {
  display: flex;
  flex-direction: column;
  gap: 0;
  margin-top: 6px;
}
.layout .switch {
  width: 44px;
  min-height: 44px;
  flex: 0 0 44px;
}
.axis {
  grid-column: 1/-1;
  text-transform: uppercase;
  letter-spacing: 0.1em;
  font-size: 10px;
  background: #091b27;
  padding: 2px;
  color: #9ec2d5;
}
.entry {
  justify-content: center;
}
.plan button.slot {
  border: 0;
  border-bottom: 1px solid #345166;
  border-radius: 0;
  background: transparent;
  display: flex;
  align-items: center;
  gap: 6px;
  text-align: left;
  font-size: 12px;
  min-height: 46px;
  position: relative;
  padding: 6px;
}
.slot b {
  color: #94e3f5;
  font-size: 14px;
}
.slot :deep(.build-icon) {
  width: 16px;
  height: 16px;
}
.slot span {
  min-width: 0;
  overflow-wrap: break-word;
}
.plan button.empty:not([aria-pressed='true']) {
  background: #0e2533;
  color: #acc5d4;
  border-style: dashed;
}
.slot small {
  display: block;
}
.slot progress {
  position: absolute;
  bottom: 0;
  left: 0;
  height: 5px;
}
.choices {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
}
.choices button {
  padding: 5px;
}
.bays p {
  margin: 0;
}
.actions {
  align-items: end;
}
.cost {
  background: #142c3c;
  padding: 4px 7px;
  border-radius: 5px;
}
.bays img {
  width: 24px;
  height: 24px;
  border-radius: 4px;
}
.bays small {
  font-size: 12px;
  color: #b2cede;
}
.hint {
  flex-basis: 100%;
}
.bays label,
.recipe {
  display: grid;
  gap: 3px;
  min-width: 0;
}
.recipe,
.flow span {
  flex: 1 1 136px;
}
progress {
  width: 100%;
  accent-color: #81e7f7;
  height: 8px;
}
.bays input {
  width: 70px;
}
.flow {
  gap: 5px;
}
.output {
  border-top: 1px solid #345166;
  padding-top: 6px;
}
.feedback {
  color: #ffe3ae;
}
@media (max-width: 580px) {
  .bays {
    padding: 8px;
  }
}
@container (max-width: 380px) {
  .choices {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .choices button {
    flex-direction: column;
    gap: 3px;
    min-height: 44px;
    overflow-wrap: normal;
  }
}
</style>

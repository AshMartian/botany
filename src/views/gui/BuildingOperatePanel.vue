<script setup lang="ts">
import { FLOODLIGHT } from '@/models/building/FloodlightSpec';
import { FARM } from '@/models/machines/Irrigation';
import { COMPOSTER } from '@/models/biology/Biosphere';
import { recipeInputs } from '@/models/machines/Production';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import FloodlightControls from './FloodlightControls.vue';
import StorageTargets from './StorageTargets.vue';
import ProcessorOrders from './ProcessorOrders.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import { computed, ref, watch } from 'vue';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import type { LineKind } from '@/models/building/SitePlan';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useBuildingInspectorStore } from '@/stores/buildingInspectorStore';
import { inspectorCapabilities } from '@/models/machines/BuildingCapabilities';
import { describeQueue } from './replicatorQueue';
import BuildingProductionStatus from './BuildingProductionStatus.vue';
import { METHANE_GENERATOR } from '@/models/machines/MethaneGenerator';
import { POWERPACK } from '@/models/machines/Powerpack';
import GridBattery from './GridBattery.vue';
import { GRID_BATTERY } from '@/models/machines/FactoryEnergy';
import WorldStation from './WorldStation.vue';
import BuildingCraftPanel from './BuildingCraftPanel.vue';
import ResidentRoster from './ResidentRoster.vue';
import BuildingSdkPanel from './BuildingSdkPanel.vue';
import ReplicatorQueue from './ReplicatorQueue.vue';
import ExcavatorWorkPanel from './ExcavatorWorkPanel.vue';
import ServicePanel from './ServicePanel.vue';
import TradePanel from './TradePanel.vue';
const props = defineProps<{ site: PlacedBuildingData; initialBay?: number }>();
defineEmits<{
  connect: [kind: LineKind, source: boolean, item?: string];
  rooms: [];
  haul: [];
  fit: [];
  deployed: [];
  console: [id?: string];
}>();
const p = useProductionStore(),
  m = useMachineStore(),
  c = useColonyStore(),
  inspector = useBuildingInspectorStore();
const state = computed(() => inspector.session(props.site.id));
// Crop panels show their own costs and outputs. Recovery and power details live in Manage.
const cropPanel = computed(() =>
  [FARM, COMPOSTER, 'freezer_01', 'grocery_01', 'restaurant_01', 'digester_01'].includes(
    props.site.blueprintId
  )
);
const caps = computed(() => inspectorCapabilities(props.site));
// Initial charging priority is stable throughout a visit; background ticks do not reorder controls.
const serviceFirst = ref(
  props.site.blueprintId === 'hauler_01' && !!p.data.units[props.site.id]?.service
);
const suggested = ref('');
const suggestion = computed(() => suggested.value && CraftingRegistry.getById(suggested.value));
function reviewSuggestion(chooseTask = true) {
  if (!suggestion.value) return;
  if (chooseTask) inspector.chooseOperation(props.site.id, 'orders');
  const order = state.value.order;
  order.recipe = suggestion.value.id;
  order.batches = 1;
  suggested.value = '';
}
watch(
  [() => props.site.id, () => p.ready, () => state.value.suggestedOrder],
  ([id, ready, hint], previous) => {
    if (previous?.[0] !== id) suggested.value = '';
    if (!ready || !hint || !caps.value.replicator) return;
    state.value.suggestedOrder = undefined;
    const order = state.value.order,
      unit = p.data.units[id];
    suggested.value = hint;
    // Prepare only the first idle draft. A live order or an unsaved edit
    // requires an explicit choice, and the existing Save action still commits.
    if (!order.initialized && !unit?.batches && suggestion.value) {
      order.baselineRecipe = unit?.recipeId ?? '';
      order.baselineBatches = 0;
      order.initialized = true;
      reviewSuggestion(false);
    } else if (order.recipe === hint && order.batches > 0) suggested.value = '';
  },
  { immediate: true }
);
const readyToStart = computed(() => {
  const order = state.value.order,
    unit = p.data.units[props.site.id];
  if (!caps.value.replicator || !order.recipe || order.batches !== 1 || unit?.batches) return false;
  const inputs = Object.entries(recipeInputs(order.recipe));
  return inputs.length > 0 && inputs.every(([id, n]) => (unit?.stock[id] ?? 0) >= n);
});
const queue = computed(() =>
  describeQueue(
    p.data.units[props.site.id],
    m.isMachineEnabled(props.site.id),
    m.powerDispatch?.siteEfficiency?.get(props.site.id) ?? 1,
    c.level,
    props.site.blueprintId === 'refinery_01'
  )
);
</script>
<template>
  <section aria-label="Building operation">
    <div
      v-show="
        (!caps.replicator && site.blueprintId !== 'refinery_01') || state.operation === 'orders'
      "
      :data-order-recipe="caps.replicator ? state.order.recipe : undefined"
      :data-ready-to-start="readyToStart"
    >
      <button
        v-if="suggestion"
        type="button"
        class="order-suggestion"
        @click="reviewSuggestion(true)"
      >
        <WorldBuildIcon name="build" /> Draft 1 × {{ suggestion.name }}
      </button>
      <ResidentRoster
        v-if="
          ['habitat_dome_01', 'residential_tower_01'].includes(site.blueprintId) &&
          c.data.residents.some((r) => r.home === site.id)
        "
        :home="site.id"
        :powered="m.isCrewPowered"
      />
      <FloodlightControls v-if="site.blueprintId === FLOODLIGHT.id" :site="site" />
      <GridBattery
        v-if="site.blueprintId === GRID_BATTERY.host || site.blueprintId === POWERPACK.host"
        :key="site.id"
        :id="site.id"
        :stack="site.blueprintId === POWERPACK.host"
      />
      <StorageTargets v-if="site.blueprintId === 'storage_depot_01'" :id="site.id" overview />
      <BuildingProductionStatus v-if="!caps.excavator" :site="site" /><ServicePanel
        v-if="serviceFirst"
        :site-id="site.id"
      /><ProcessorOrders
        v-if="caps.replicator || site.blueprintId === 'refinery_01'"
        :key="site.id"
        :site="site"
        @connect="(...args) => $emit('connect', ...args)"
        @queue="inspector.chooseOperation(site.id, 'queue')"
      />
      <WorldStation
        v-else-if="site.blueprintId !== POWERPACK.host"
        :site="site"
        :initial-bay="initialBay"
        embedded
        :hide-recovery="
          cropPanel ||
          site.blueprintId === FLOODLIGHT.id ||
          site.blueprintId === METHANE_GENERATOR.host
        "
        @connect="(...args) => $emit('connect', ...args)"
        @rooms="$emit('rooms')"
        @haul="$emit('haul')"
        @fit="$emit('fit')"
        @deployed="$emit('deployed')"
        @console="$emit('console', $event)"
      /><BuildingProductionStatus v-if="caps.excavator" :site="site" /><ExcavatorWorkPanel
        v-if="caps.excavator"
        :site-id="site.id"
      /><TradePanel v-if="caps.trade" :site-id="site.id" /><ServicePanel
        v-if="caps.hauler && !serviceFirst"
        :site-id="site.id"
      /><BuildingSdkPanel
        v-if="site.blueprintId !== POWERPACK.host && site.blueprintId !== METHANE_GENERATOR.host"
        :site="site"
        :mode="cropPanel ? 'actions' : 'overview'"
      />
    </div>
    <BuildingCraftPanel
      v-if="caps.replicator"
      v-show="state.operation === 'craft'"
      :active="state.tab === 'operate' && state.operation === 'craft' && !state.collapsed"
      :site="site"
    /><ReplicatorQueue
      embedded
      v-if="caps.replicator || site.blueprintId === 'refinery_01'"
      :refinery="site.blueprintId === 'refinery_01'"
      v-show="state.operation === 'queue'"
      :site-id="site.id"
      :queue="queue"
      @switch="inspector.chooseOperation(site.id, $event === 'craft' ? 'craft' : 'orders')"
    />
  </section>
</template>
<style scoped>
section {
  min-width: 0;
}
.order-suggestion {
  min-height: 44px;
  width: 100%;
  margin-bottom: 8px;
  border-color: #80e4e7;
  color: #bbf4ff;
  background: #124057;
}
</style>

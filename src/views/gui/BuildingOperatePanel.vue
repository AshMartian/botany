<script setup lang="ts">
import { recipeInputs } from '@/models/machines/Production';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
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
import { useMachineControlsStore } from '@/stores/machineControlsStore';
import { describeQueue } from './replicatorQueue';
import BuildingProductionStatus from './BuildingProductionStatus.vue';
import WorldStation from './WorldStation.vue';
import BuildingCraftPanel from './BuildingCraftPanel.vue';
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
const caps = computed(() => inspectorCapabilities(props.site));
// Initial charging priority is stable throughout a visit; background ticks do not reorder controls.
const serviceFirst = ref(
  props.site.blueprintId === 'hauler_01' && !!p.data.units[props.site.id]?.service
);
const controls = useMachineControlsStore();
const suggested = ref('');
const suggestion = computed(() => suggested.value && CraftingRegistry.getById(suggested.value));
function reviewSuggestion() {
  if (!suggestion.value) return;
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
      reviewSuggestion();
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
    <nav
      v-if="caps.replicator || (site.blueprintId === 'refinery_01' && state.operation === 'queue')"
      class="modes"
      :aria-label="caps.replicator ? 'Replicator tasks' : 'Refinery tasks'"
    >
      <button
        v-for="mode in caps.replicator
          ? (['orders', 'craft', 'queue'] as const)
          : (['orders', 'queue'] as const)"
        :key="mode"
        :aria-pressed="state.operation === mode"
        :aria-keyshortcuts="
          controls.bindings.key[mode === 'craft' ? 'F' : mode === 'queue' ? 'Power' : 'E'] ||
          undefined
        "
        @click="state.operation = mode"
      >
        {{ mode === 'orders' ? 'Orders' : mode === 'craft' ? 'Craft' : 'Queue' }}
      </button>
    </nav>
    <div
      v-show="
        (!caps.replicator && site.blueprintId !== 'refinery_01') || state.operation === 'orders'
      "
      :data-order-recipe="caps.replicator ? state.order.recipe : undefined"
      :data-ready-to-start="readyToStart"
    >
      <button v-if="suggestion" type="button" class="order-suggestion" @click="reviewSuggestion">
        <WorldBuildIcon name="build" /> Draft 1 × {{ suggestion.name }}
      </button>
      <StorageTargets v-if="site.blueprintId === 'storage_depot_01'" :id="site.id" overview />
      <BuildingProductionStatus v-if="!caps.excavator" :site="site" /><ServicePanel
        v-if="serviceFirst"
        :site-id="site.id"
      /><ProcessorOrders
        v-if="caps.replicator || site.blueprintId === 'refinery_01'"
        :key="site.id"
        :site="site"
        @connect="(...args) => $emit('connect', ...args)"
        @queue="state.operation = 'queue'"
      />
      <WorldStation
        v-else
        :site="site"
        :initial-bay="initialBay"
        embedded
        @connect="(...args) => $emit('connect', ...args)"
        @rooms="$emit('rooms')"
        @haul="$emit('haul')"
        @fit="$emit('fit')"
        @deployed="$emit('deployed')"
        @console="$emit('console', $event)"
      /><BuildingProductionStatus v-if="caps.excavator" :site="site" /><ExcavatorWorkPanel v-if="caps.excavator" :site-id="site.id" /><TradePanel
        v-if="caps.trade"
        :site-id="site.id"
      /><ServicePanel v-if="caps.hauler && !serviceFirst" :site-id="site.id" /><BuildingSdkPanel
        :site="site"
      />
    </div>
    <BuildingCraftPanel
      v-if="caps.replicator"
      v-show="state.operation === 'craft'"
      :active="state.tab === 'operate' && state.operation === 'craft' && !state.collapsed"
      :site="site"
    /><ReplicatorQueue
      v-if="caps.replicator || site.blueprintId === 'refinery_01'"
      :refinery="site.blueprintId === 'refinery_01'"
      v-show="state.operation === 'queue'"
      :site-id="site.id"
      :queue="queue"
      @switch="state.operation = $event === 'craft' ? 'craft' : 'orders'"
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
.modes {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.modes button {
  color: #def3ff;
  background: #18394c;
  border: 1px solid #42677a;
  border-radius: 7px;
  font: inherit;
  cursor: pointer;
  min-width: 44px;
  min-height: 44px;
  flex: 1;
  padding: 8px;
}
.modes button[aria-pressed='true'] {
  border-color: #80e4e7;
  background: #245469;
}
</style>

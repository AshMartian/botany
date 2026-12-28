<script setup lang="ts">
import { computed, ref } from 'vue';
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
const queue = computed(() =>
  describeQueue(
    p.data.units[props.site.id],
    m.isMachineEnabled(props.site.id),
    m.powerDispatch?.siteEfficiency?.get(props.site.id) ?? 1,
    c.level
  )
);
</script>
<template>
  <section aria-label="Building operation">
    <nav v-if="caps.replicator" class="modes" aria-label="Replicator tasks">
      <button
        v-for="mode in ['orders', 'craft', 'queue'] as const"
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
    <div v-show="!caps.replicator || state.operation === 'orders'">
      <BuildingProductionStatus :site="site" /><ServicePanel
        v-if="serviceFirst"
        :site-id="site.id"
      /><WorldStation
        :site="site"
        :initial-bay="initialBay"
        embedded
        @connect="(...args) => $emit('connect', ...args)"
        @rooms="$emit('rooms')"
        @haul="$emit('haul')"
        @fit="$emit('fit')"
      /><ExcavatorWorkPanel v-if="caps.excavator" :site-id="site.id" /><TradePanel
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
      v-if="caps.replicator"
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
.modes {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.modes button {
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

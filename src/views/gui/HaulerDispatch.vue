<script setup lang="ts">
import { computed, ref } from 'vue';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import ResourceItemIcon from './ResourceItemIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{ id: string }>();
defineEmits<{ haul: []; fit: [] }>();
const production = useProductionStore(),
  buildings = useBuildingStore(),
  colony = useColonyStore();
const unit = computed(() => production.data.units[props.id]);
const assigned = computed(() => !!unit.value?.sourceId && !!unit.value.destinationId);
const cargo = computed(() => unit.value?.cargo);
const auto = computed(() => !!unit.value?.autopilot);
const motion = computed(() => unit.value?.motion);
const onRoad = computed(
  () => !unit.value?.service && !!motion.value?.path[motion.value.waypoint]?.lane
);
const leg = computed(() => {
  if (unit.value?.service) return 'Service trip';
  if (!assigned.value) return '';
  return motion.value?.phase === 'loading'
    ? 'Loading at A'
    : motion.value?.phase === 'unloading'
      ? 'Unloading at B'
      : cargo.value
        ? 'To delivery'
        : 'To pickup';
});
const endpoints = computed(() =>
  [unit.value?.sourceId, unit.value?.destinationId].map((id) => {
    const site = buildings.placedBuildings.find((s) => s.id === id);
    if (!id || !site) return { name: 'Missing stop', count: 0 };
    const { x, z } = site.position;
    return {
      name:
        colony.data.names[id] ||
        [BuildRegistry.getById(site.blueprintId)?.name, Math.round(x) + ', ' + Math.round(z)].join(
          ' · '
        ),
      count: production.data.units[id]?.stock[unit.value?.itemId ?? ''] ?? 0,
    };
  })
);
const busy = ref(false);
const feedback = ref('');
const toggleLabel = computed(() =>
  !auto.value
    ? 'Autopilot'
    : unit.value?.stopAfterDelivery
      ? 'Keep autopilot on'
      : cargo.value
        ? 'Stop after delivery'
        : unit.value?.manualRoute
          ? 'Resume manual route'
          : 'Stop autopilot'
);
async function toggle() {
  if (busy.value) return;
  busy.value = true;
  try {
    const ok = await production.setAutopilot(
      props.id,
      !auto.value || !!unit.value?.stopAfterDelivery
    );
    feedback.value = ok ? '' : production.message;
  } finally {
    busy.value = false;
  }
}
async function park() {
  if (busy.value) return;
  busy.value = true;
  try {
    await production.clearRoute(props.id);
    feedback.value = production.message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section class="dispatch" aria-label="Hauler dispatch">
    <div class="dispatch-head">
      <strong>{{ auto ? 'Autopilot' : assigned ? 'Manual route' : 'No route' }}</strong>
      <span>{{ leg }}</span>
    </div>
    <template v-if="assigned && unit?.itemId">
      <div class="freight-item">
        <ResourceItemIcon :item="unit.itemId" decorative />
        {{ getItemDisplayName(unit.itemId) }}
        <span>{{
          cargo
            ? cargo.quantity + ' on board'
            : unit.dispatchQuantity
              ? unit.dispatchQuantity + ' requested'
              : 'Empty'
        }}</span>
      </div>
      <div class="stop" v-for="(stop, i) in endpoints" :key="i">
        <b>{{ i ? 'B' : 'A' }}</b>
        <div>
          <small>{{ i ? 'Delivery' : 'Pickup' }}</small
          >{{ stop.name }}
        </div>
        <span>{{ stop.count }} stocked</span>
      </div>
      <div class="legend">
        <span>Order</span>
        <span v-if="motion?.path[motion.waypoint]" class="live">Driving path</span>
        <button @click="$emit('fit')"><WorldBuildIcon name="center" />Fit route</button>
      </div>
    </template>
    <p v-if="unit?.stopAfterDelivery">
      {{ unit.manualRoute ? 'Manual route resumes' : 'Truck parks' }} after delivery.
    </p>
    <p v-else-if="auto">{{ unit?.dispatchReason || unit?.status || 'Looking for work…' }}</p>
    <p v-if="!auto && !assigned">
      Set a repeating route or let autopilot supply queued orders from producers and connected
      storage.
    </p>
    <p v-else-if="cargo || onRoad">
      Route editing resumes {{ cargo ? 'after delivery' : 'off the road' }}.
    </p>
    <div class="actions">
      <button
        :class="{ primary: !auto }"
        :disabled="busy || !!cargo || onRoad || !production.ready"
        @click="$emit('haul')"
      >
        <WorldBuildIcon name="route" />{{ assigned && !auto ? 'Edit route' : 'Set route' }}
      </button>
      <button
        :aria-pressed="auto"
        :disabled="busy || !production.ready || (cargo ? !auto : onRoad)"
        @click="toggle"
      >
        <WorldBuildIcon name="robot" />{{ toggleLabel }}
      </button>
      <button
        v-if="assigned && !auto"
        :disabled="busy || !!cargo || onRoad || !production.ready"
        @click="park"
      >
        <WorldBuildIcon name="pause" />Park truck
      </button>
    </div>
    <p v-if="feedback" role="status">{{ feedback }}</p>
  </section>
</template>
<style scoped>
.dispatch {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  overflow-wrap: anywhere;
  gap: 9px;
  font-size: 13px;
  color: #e0f0fa;
}
.dispatch-head,
.freight-item,
.stop,
.actions,
.legend {
  display: flex;
  align-items: center;
  gap: 8px;
}
.dispatch-head strong {
  color: var(--accent);
}
.dispatch span,
.dispatch p {
  color: #b6cdda;
  margin: 0;
}
.dispatch-head span,
.freight-item span,
.stop span,
.legend button {
  margin-left: auto;
  flex-shrink: 0;
}
.freight-item {
  border-block: 1px solid #345361;
  padding-block: 6px;
}
.freight-item img {
  width: 28px;
  height: 28px;
}
.stop b {
  color: #071824;
  background: #ffbe75;
  border-radius: 50%;
  line-height: 26px;
  width: 26px;
  flex-shrink: 0;
  text-align: center;
}
.stop + .stop b {
  background: var(--accent);
}
.stop div {
  overflow-wrap: anywhere;
}
.stop small {
  display: block;
  color: #a2bac6;
}
.stop span,
.legend {
  font-size: 12px;
}
.legend {
  flex-wrap: wrap;
}
.legend span::before {
  content: '';
  display: inline-block;
  width: 18px;
  border-top: 2px dashed #ffbe75;
  margin-right: 4px;
  vertical-align: middle;
}
.legend .live::before {
  border-top: 3px solid var(--accent);
}
.actions button {
  flex: 1 1 96px;
}
.actions {
  flex-wrap: wrap;
}
@media (pointer: coarse), (max-width: 820px) {
  .dispatch {
    gap: 4px;
    font-size: 12px;
  }
  .freight-item {
    padding-block: 3px;
  }
  .stop small {
    display: inline;
    margin-right: 5px;
  }
}
</style>

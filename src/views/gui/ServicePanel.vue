<template>
  <MachineJobPanel
    v-if="
      site &&
      ['replicator_01', 'refinery_01', 'excavator_01', 'hauler_01', 'polar_harvester_01'].includes(
        site.blueprintId
      )
    "
    class="service"
    data-testid="service-panel"
  >
    <div class="service-heading">
      <h3>Condition and service</h3>
      <InfoTooltip
        label="Machine service information"
        text="Below 25% condition, work slows gradually; machines never break permanently. Carry a manufactured kit or fund it from nearby storage. Terr-H services machines within 18 m."
      />
    </div>
    <div class="service-metric">
      <strong>{{ (unit?.condition ?? 100).toFixed(1) }}%</strong><span>Condition</span>
    </div>
    <progress aria-label="Machine condition" :value="unit?.condition ?? 100" max="100" />
    <button
      :disabled="!production.ready || pending || (unit?.condition ?? 100) >= 100"
      @click="service('repair')"
    >
      <ResourceItemIcon item="maintenance_kit" decorative />Repair +25 · 1 Maintenance Kit
    </button>
    <template v-if="site.blueprintId === 'hauler_01'">
      <p>Battery {{ (unit?.energyWh ?? 200).toFixed(1) }} / 200 Wh · 2 kW traction</p>
      <progress aria-label="Rover battery charge" :value="unit?.energyWh ?? 200" max="200" />
      <p class="charging-status" role="status" aria-live="polite">
        <template v-if="unit?.service">
          {{
            unit.service.phase === 'charging' ? 'Docked for charging' : 'Returning to Service Depot'
          }}
          · cargo remains onboard.
        </template>
        <template v-else
          >No active charging visit. Charging preserves cargo and route settings.</template
        >
      </p>
      <InfoTooltip
        label="Rover charging information"
        text="Returns to a powered Service Depot at 25% charge. Empty rovers use slow reserve return without hauling. Charging preserves cargo and routes; maintain clear approaches."
      />
      <button
        :disabled="!production.ready || pending || (unit?.energyWh ?? 200) >= 200"
        @click="service('replaceBattery')"
      >
        <ResourceItemIcon item="power_core" decorative />Emergency battery · 1 Power Core
      </button>
    </template>

    <p v-if="production.message" role="status">{{ production.message }}</p>
  </MachineJobPanel>
</template>
<script setup lang="ts">
import InfoTooltip from './InfoTooltip.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import MachineJobPanel from './MachineJobPanel.vue';
import { computed, ref } from 'vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
const production = useProductionStore(),
  machines = useMachineStore();
const props = defineProps<{ siteId?: string }>();
const site = computed(() =>
  useBuildingStore().placedBuildings.find((s) => s.id === (props.siteId ?? machines.activeBuildingId))
);
const unit = computed(() => (site.value ? production.data.units[site.value.id] : undefined));
const pending = ref(false);
async function service(action: 'repair' | 'replaceBattery') {
  if (pending.value || !site.value || !production.ready) return;
  pending.value = true;
  try {
    await production[action](site.value.id);
  } finally {
    pending.value = false;
  }
}
</script>
<style scoped>
.service-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.service-heading h3 {
  margin: 0;
}
.service-metric {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.service-metric strong {
  font-size: 24px;
  color: #79e4fb;
}
.service button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 44px;
}
.service button :deep(img) {
  width: 28px;
  height: 28px;
}
.service progress {
  width: 100%;
}

.service {
  padding: 16px;
  border: 1px solid #365869;
  border-radius: 10px;
  background: #102331;
  color: #d5e8f0;
}
button {
  max-width: 100%;
  white-space: normal;
  padding: 8px;
  margin: 4px;
}
p {
  overflow-wrap: anywhere;
}
.charging-status {
  min-height: 4.5em;
}
</style>

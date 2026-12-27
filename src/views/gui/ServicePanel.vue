<template>
  <MachineJobPanel
    v-if="
      site &&
      ['replicator_01', 'excavator_01', 'hauler_01', 'polar_harvester_01'].includes(
        site.blueprintId
      )
    "
    class="service"
    data-testid="service-panel"
  >
    <h3>Condition and service</h3>
    <p>
      Condition {{ (unit?.condition ?? 100).toFixed(1) }}%. Below 25%, work slows gradually;
      machines never break permanently.
    </p>
    <button
      :disabled="production.busy || (unit?.condition ?? 100) >= 100"
      @click="production.repair(site.id)"
    >
      Repair +25 · 1 Maintenance Kit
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
      <p>
        Returns to a powered Service Depot at 25% charge. Empty rovers use slow reserve return
        without hauling. Maintain clear approaches.
      </p>
      <button
        :disabled="production.busy || (unit?.energyWh ?? 200) >= 200"
        @click="production.replaceBattery(site.id)"
      >
        Emergency battery · 1 Power Core
      </button>
    </template>
    <p>
      Carry a manufactured kit or fund it from a nearby Storage Zone. Terr-H can service machines
      automatically within 18 m.
    </p>
    <p v-if="production.message" role="status">{{ production.message }}</p>
  </MachineJobPanel>
</template>
<script setup lang="ts">
import MachineJobPanel from './MachineJobPanel.vue';
import { computed } from 'vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
const production = useProductionStore(),
  machines = useMachineStore();
const site = computed(() =>
  useBuildingStore().placedBuildings.find((s) => s.id === machines.activeBuildingId)
);
const unit = computed(() => (site.value ? production.data.units[site.value.id] : undefined));
</script>
<style scoped>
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

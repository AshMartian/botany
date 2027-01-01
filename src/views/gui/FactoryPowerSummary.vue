<script setup lang="ts">
import { computed } from 'vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import ColonyResourceSummary from './ColonyResourceSummary.vue';

import GridOutlook from './GridOutlook.vue';
import { BATTERY_KWH, isModular } from '@/models/machines/FactoryEnergy';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';

defineProps<{ dashboard?: boolean; hint?: string }>();

const buildings = useBuildingStore(),
  machines = useMachineStore(),
  production = useProductionStore();
const grid = computed(() => machines.powerGridStats);
const dispatch = computed(() => machines.powerDispatch);
const reserve = computed(() => machines.gridReserve);
const limited = computed(() => dispatch.value.unmetKw > 1e-7);
const batteries = computed(() => {
  const factories = buildings.placedBuildings.filter(isModular);
  let charge = 0,
    limited = 0,
    disconnected = 0,
    draw = 0;
  for (const factory of factories) {
    const m = production.data.units[factory.id]?.meter;
    charge += m?.chargeKwh ?? 0;
    if (!machines.isMachineEnabled(factory.id)) continue;
    if (!m?.connected) disconnected++;
    if (m && m.drawKw + 1e-7 < m.demandKw) limited++;
    draw += m?.drawKw ?? 0;
  }
  return { charge, max: BATTERY_KWH * factories.length, limited, disconnected, draw };
});
</script>
<template>
  <ColonyResourceSummary v-if="dashboard" :hint="hint" />
  <div
    v-else
    class="power-strip"
    data-testid="factory-grid"
    role="group"
    aria-label="Grid and factory batteries"
  >
    <span class="power-metric generation">
      <b>{{ dispatch.generatedKw.toFixed(1) }} kW</b>
      <small>Generation</small>
    </span>
    <span class="power-metric" :class="{ short: grid.netPowerKw < 0 }">
      <b>{{ dispatch.consumedKw.toFixed(1) }} kW</b>
      <small>Consumed</small>
    </span>
    <div v-if="limited" class="power-balance short">
      <WorldBuildIcon name="warning" />
      <span>Unmet demand</span>
      <b>{{ dispatch.unmetKw.toFixed(1) }} kW</b>
    </div>
    <span>{{ dispatch.demandKw.toFixed(1) }} kW demand</span>
    <span v-if="reserve.max" class="battery-charge">
      <progress aria-label="Grid reserve" :max="reserve.max" :value="reserve.stored" />
      Grid reserve <b>{{ reserve.stored.toFixed(2) }} / {{ reserve.max }} kWh</b>
      <small v-if="Math.abs(reserve.kw) >= 0.05"
        >{{ reserve.kw > 0 ? 'Supplying' : 'Charging' }}
        {{ Math.abs(reserve.kw).toFixed(1) }} kW</small
      >
    </span>
    <GridOutlook v-if="reserve.max" />
    <template v-if="batteries.max">
      <strong v-if="batteries.limited" class="short">{{ batteries.limited }} short of power</strong>
      <strong v-else-if="batteries.disconnected" class="short"
        >{{ batteries.disconnected }} off grid · Connect Wire</strong
      >
      <span class="battery-charge"
        ><progress
          aria-label="Total factory charge"
          :max="batteries.max"
          :value="batteries.charge"
        />
        Factory batteries
        <b>{{ batteries.charge.toFixed(3) }} / {{ batteries.max.toFixed(2) }} kWh</b></span
      >
      <span>Factory draw last second · {{ batteries.draw.toFixed(1) }} kW</span>
    </template>
  </div>
</template>
<style scoped>
.power-strip {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 16px;
  font-size: 12px;
  color: #c3d9e0;
  line-height: 1.45;
  padding-block: 4px;
}
.power-strip span {
  display: inline-flex;
  gap: 5px;
  align-items: center;
}
b {
  font-variant-numeric: tabular-nums;
  color: #89e8f4;
}
.short,
.short b {
  color: #ffbf72;
}
progress {
  accent-color: #68deca;
  width: 58px;
  height: 9px;
}
</style>

<style scoped>
.power-metric small {
  font-size: inherit;
}
.battery-charge {
  flex-wrap: wrap;
}
.power-balance {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
}
.power-balance b {
  margin-left: auto;
  color: inherit;
}
</style>

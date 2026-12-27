<script setup lang="ts">
import { computed } from 'vue';
import { BATTERY_KWH, isModular } from '@/models/machines/FactoryEnergy';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';

const buildings = useBuildingStore(),
  machines = useMachineStore(),
  production = useProductionStore();
const grid = computed(() => machines.powerGridStats);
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
  <div
    class="power-strip"
    data-testid="factory-grid"
    role="group"
    aria-label="Grid and factory batteries"
  >
    <span
      ><b>{{ grid.totalGenerationKw.toFixed(1) }} kW</b> generation</span
    >
    <span :class="{ short: grid.netPowerKw < 0 }"
      ><b>{{ grid.totalDemandKw.toFixed(1) }} kW</b> demand</span
    >
    <template v-if="batteries.max">
      <span
        ><progress
          aria-label="Total factory charge"
          :max="batteries.max"
          :value="batteries.charge"
        />
        Factory batteries
        <b>{{ batteries.charge.toFixed(3) }} / {{ batteries.max.toFixed(2) }} kWh</b></span
      >
      <span>Factory draw last second · {{ batteries.draw.toFixed(1) }} kW</span>
      <strong v-if="batteries.limited" class="short">{{ batteries.limited }} short of power</strong>
      <strong v-else-if="batteries.disconnected" class="short"
        >{{ batteries.disconnected }} off grid · Connect Wire</strong
      >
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

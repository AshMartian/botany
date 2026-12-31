<script setup lang="ts">
import { computed } from 'vue';
import WorldBuildIcon from './WorldBuildIcon.vue';

import { POWERPACK, powerpackModules } from '@/models/machines/Powerpack';
import { BATTERY_KWH, GRID_BATTERY, isModular } from '@/models/machines/FactoryEnergy';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';

defineProps<{ dashboard?: boolean; hint?: string }>();

const buildings = useBuildingStore(),
  machines = useMachineStore(),
  production = useProductionStore();
const grid = computed(() => machines.powerGridStats);
const reserve = computed(() => {
  let max = 0,
    stored = 0,
    kw = 0;
  for (const site of buildings.placedBuildings) {
    const stack = site.blueprintId === POWERPACK.host;
    if (!stack && site.blueprintId !== GRID_BATTERY.host) continue;
    const unit = production.data.units[site.id];
    if (!stack && unit?.reserveKwh === undefined) continue;
    max += stack ? POWERPACK.capacityKwh * powerpackModules(unit) : GRID_BATTERY.capacityKwh;
    stored += unit?.reserveKwh ?? 0;
    kw += machines.powerDispatch?.batteryKw?.get(site.id) ?? 0;
  }
  return { max, stored, kw };
});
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
    :class="{ dashboard }"
    data-testid="factory-grid"
    role="group"
    aria-label="Grid and factory batteries"
  >
    <header v-if="dashboard" class="dashboard-heading">
      <WorldBuildIcon name="grid" />
      <strong>Colony overview</strong>
    </header>
    <span class="power-metric generation">
      <WorldBuildIcon v-if="dashboard" name="power" />
      <b>{{ grid.totalGenerationKw.toFixed(1) }} kW</b>
      <small>Generation</small>
    </span>
    <span class="power-metric" :class="{ short: grid.netPowerKw < 0 }">
      <WorldBuildIcon v-if="dashboard" name="performance" />
      <b>{{ grid.totalDemandKw.toFixed(1) }} kW</b>
      <small>Demand</small>
    </span>
    <div v-if="dashboard" class="power-balance" :class="{ short: grid.netPowerKw < 0 }">
      <WorldBuildIcon :name="grid.netPowerKw < 0 ? 'warning' : 'power'" />
      <span>{{
        grid.netPowerKw < 0
          ? 'Power shortfall'
          : grid.netPowerKw > 0
            ? 'Power surplus'
            : 'Power balanced'
      }}</span>
      <b>{{ Math.abs(grid.netPowerKw).toFixed(1) }} kW</b>
    </div>
    <span v-if="reserve.max" class="battery-charge">
      <progress aria-label="Grid reserve" :max="reserve.max" :value="reserve.stored" />
      Grid reserve <b>{{ reserve.stored.toFixed(2) }} / {{ reserve.max }} kWh</b>
      <small v-if="Math.abs(reserve.kw) >= 0.05"
        >{{ reserve.kw > 0 ? 'Supplying' : 'Charging' }}
        {{ Math.abs(reserve.kw).toFixed(1) }} kW</small
      >
    </span>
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
    <p v-if="dashboard && hint !== ''" class="selection-hint">
      <WorldBuildIcon name="manage" />
      {{ hint || 'Select a building or line to manage it.' }}
    </p>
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
.dashboard {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  padding: 14px;
}
.dashboard .battery-charge {
  grid-column: 1 / -1;
  flex-wrap: wrap;
}
.dashboard-heading {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: 8px;
  color: #c9f4f8;
  font-size: 13px;
  letter-spacing: 0.02em;
  margin-bottom: 2px;
}
.dashboard-heading :deep(.build-icon) {
  color: #79d9e6;
}
.dashboard .power-metric {
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr);
  column-gap: 8px;
  row-gap: 2px;
  padding: 10px;
  background: #071a2466;
  border: 1px solid #345663;
  border-radius: 9px;
}
.dashboard .power-metric :deep(.build-icon) {
  grid-row: 2;
  color: #89b6c5;
}
.dashboard .power-metric b {
  grid-column: 1 / -1;
  grid-row: 1;
  font-size: 17px;
  line-height: 1.2;
  white-space: nowrap;
}
.dashboard .generation b {
  color: #a3e2bb;
}
.dashboard .power-metric small {
  grid-column: 2;
  grid-row: 2;
  font-size: 11px;
  color: #a8c1cb;
}
.power-balance {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: 7px;
  color: #a3e2bb;
  font-size: 12px;
}
.power-balance b {
  margin-left: auto;
  color: inherit;
}
.dashboard > span:not(.power-metric),
.dashboard > strong {
  grid-column: 1 / -1;
  flex-wrap: wrap;
}
.selection-hint {
  grid-column: 1 / -1;
  display: flex;
  gap: 8px;
  align-items: center;
  margin: 0;
  padding-top: 10px;
  border-top: 1px solid #345663;
  color: #aac4ce;
  font-size: 11px;
}
.dashboard .short {
  color: #ffbf72;
}
</style>

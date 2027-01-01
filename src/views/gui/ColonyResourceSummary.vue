<script setup lang="ts">
import { computed } from 'vue';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { BATTERY_KWH, isModular } from '@/models/machines/FactoryEnergy';
import { colonyMaterialBalances, type BalanceContribution } from '@/models/machines/ColonyBalance';
import { nativeOxygen } from '@/models/scene/Climate';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useMachineStore } from '@/stores/machineStore';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { useProductionStore } from '@/stores/productionStore';
import GridOutlook from './GridOutlook.vue';
import InfoTooltip from './InfoTooltip.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';

defineProps<{ hint?: string }>();
const buildings = useBuildingStore(),
  colony = useColonyStore(),
  machines = useMachineStore(),
  glance = useMachineGlanceStore(),
  production = useProductionStore();
const labels = {
  power: 'Power',
  food: 'Food',
  oxygen: 'Oxygen',
  methane: 'Methane',
  biomass: 'Biomass',
};
const materialUnits = {
  food: 'rations',
  oxygen: 'canisters',
  methane: 'canisters',
  biomass: 'units',
};
const dispatch = computed(() => machines.powerDispatch);
const reserve = computed(() => machines.gridReserve);
const energySites = computed(() =>
  buildings.placedBuildings.filter(
    (site) => production.data.recovery?.['building:' + site.id]?.phase !== 'reserved'
  )
);
const bankStored = computed(() =>
  energySites.value.reduce((n, site) => n + (production.data.units[site.id]?.reserveKwh ?? 0), 0)
);
const batteries = computed(() => {
  const sites = energySites.value.filter(isModular);
  return {
    stored: sites.reduce(
      (n, site) => n + (production.data.units[site.id]?.meter?.chargeKwh ?? 0),
      0
    ),
    max: sites.length * BATTERY_KWH,
  };
});
const rows = computed(() => [
  {
    id: 'power' as const,
    stored: bankStored.value + batteries.value.stored,
    supply: dispatch.value.generatedKw + dispatch.value.dischargingKw,
    demand: dispatch.value.demandKw + dispatch.value.chargingKw,
    net: machines.powerGridStats.netPowerKw,
    producers: [] as BalanceContribution[],
    consumers: [] as BalanceContribution[],
  },
  ...colonyMaterialBalances({
    sites: buildings.placedBuildings,
    production: production.data,
    colony: colony.data,
    circuits: machines.irrigation,
    readings: glance.network.machines,
    disabled: machines.disabledBuildingIds,
    efficiency: machines.powerGridStats.efficiency,
    siteEfficiency: dispatch.value.siteEfficiency,
  }),
]);
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 });
const exact = new Intl.NumberFormat('en', { maximumSignificantDigits: 4 });
function number(n: number) {
  return n !== 0 && Math.abs(n) < 0.01 ? '<0.01' : compact.format(Math.abs(n));
}
function signed(n: number) {
  return (n > 1e-8 ? '+' : n < -1e-8 ? '−' : '') + number(Math.abs(n) < 1e-8 ? 0 : n);
}
function end(supply: number, demand: number) {
  const net = supply - demand;
  return (
    50 +
    (Math.abs(net) < 1e-8
      ? 0
      : Math.sign(net) * Math.max(7, (40 * Math.abs(net)) / Math.max(supply, demand, 1e-8)))
  );
}
function arrow(supply: number, demand: number) {
  const x = end(supply, demand),
    back = x + (supply > demand ? -5 : 5);
  return `${back},13 ${x},17 ${back},21`;
}
function contributors(items: BalanceContribution[]) {
  const totals = new Map<string, number>();
  for (const item of items) totals.set(item.site, (totals.get(item.site) ?? 0) + item.rate);
  return (
    [...totals]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([id, rate]) => {
        const site = buildings.placedBuildings.find((s) => s.id === id);
        const name =
          id === 'residents'
            ? 'Residents'
            : colony.data.names[id] ||
              (site && BuildRegistry.getById(site.blueprintId)?.name) ||
              id;
        return `${name} ${exact.format(rate)}/min`;
      })
      .join(' · ') + (totals.size > 3 ? ` · +${totals.size - 3} more` : '')
  );
}
</script>

<template>
  <div
    class="colony-balance"
    data-testid="factory-grid"
    role="group"
    aria-label="Colony resource balance"
    :aria-busy="!production.ready"
  >
    <InfoTooltip
      class="balance-heading"
      label="How to read colony balances"
      :text="
        'Stored stock, then net flow: right is surplus, left is deficit, center is zero. Each row has its own scale. Production is a running cycle estimate; demand is the full rate of enabled consumers. Pack and transport cargo are excluded. ' +
        (hint || '')
      "
    >
      <WorldBuildIcon name="grid" /><strong>Colony overview</strong><WorldBuildIcon name="info" />
    </InfoTooltip>
    <InfoTooltip
      v-for="row in rows"
      :key="row.id"
      class="balance-row"
      :class="{ surplus: row.net > 1e-8, deficit: row.net < -1e-8 }"
      :data-resource="row.id"
      :data-net="row.net"
      :label="
        labels[row.id] +
        (production.ready
          ? ' balance; ' +
            exact.format(row.stored) +
            ' stored; net ' +
            signed(row.net) +
            (row.id === 'power' ? ' kilowatts' : ' per minute')
          : ' balance; loading')
      "
      text=""
    >
      <span class="resource-symbol">
        <WorldBuildIcon
          v-if="row.id === 'power'"
          :name="dispatch.unmetKw > 1e-7 ? 'warning' : 'power'"
          :class="{ warning: dispatch.unmetKw > 1e-7 }"
        />
        <ResourceItemIcon v-else :item="row.id" decorative />
        <small v-if="row.id === 'oxygen' || row.id === 'methane'">{{
          row.id === 'oxygen' ? 'O₂' : 'CH₄'
        }}</small>
      </span>
      <span class="stored"
        ><WorldBuildIcon v-if="row.id !== 'power'" name="cargo" /><b>{{
          production.ready ? number(row.stored) : '—'
        }}</b
        ><small v-if="row.id === 'power'">kWh</small></span
      >
      <svg class="balance-line" viewBox="0 0 100 27" aria-hidden="true">
        <path class="track" d="M5 17H95M50 11V24" />
        <text x="50" y="8" text-anchor="middle">0</text>
        <template v-if="production.ready && Math.abs(row.net) >= 1e-8">
          <line x1="50" y1="17" :x2="end(row.supply, row.demand)" y2="17" class="flow" />
          <polyline :points="arrow(row.supply, row.demand)" class="flow" />
        </template>
        <circle v-else cx="50" cy="17" r="2.5" class="zero" />
      </svg>
      <span class="net"
        ><b>{{ production.ready ? signed(row.net) : '—' }}</b
        ><small>{{ row.id === 'power' ? 'kW' : '/min' }}</small></span
      >
      <template #content>
        <div class="balance-detail">
          <strong>{{ labels[row.id] }}</strong>
          <template v-if="production.ready">
            <dl>
              <dt>
                {{ row.id === 'power' ? 'Production + battery supply' : 'Production estimate' }}
              </dt>
              <dd>+{{ exact.format(row.supply) }} {{ row.id === 'power' ? 'kW' : '/min' }}</dd>
              <dt>Stored</dt>
              <dd>
                {{ exact.format(row.stored) }}
                {{ row.id === 'power' ? 'kWh' : materialUnits[row.id] }}
              </dd>
              <dt>Enabled demand{{ row.id === 'power' ? ' + charging' : '' }}</dt>
              <dd>−{{ exact.format(row.demand) }} {{ row.id === 'power' ? 'kW' : '/min' }}</dd>
              <dt>Net</dt>
              <dd>{{ signed(row.net) }} {{ row.id === 'power' ? 'kW' : '/min' }}</dd>
            </dl>
            <template v-if="row.id === 'power'">
              <p v-if="dispatch.unmetKw > 1e-7" class="warning">
                Unmet demand · {{ exact.format(dispatch.unmetKw) }} kW. Check power and wire
                capacity.
              </p>
              <p v-if="dispatch.chargingKw">
                Charging · {{ exact.format(dispatch.chargingKw) }} kW
              </p>
              <p v-if="reserve.max">
                Available grid reserve · {{ exact.format(reserve.stored) }} /
                {{ exact.format(reserve.max) }} kWh
              </p>
              <p v-if="bankStored > reserve.stored + 1e-8">
                Stored also includes paused banks; they cannot supply the grid.
              </p>
              <p v-if="batteries.max">
                Factory batteries · {{ exact.format(batteries.stored) }} /
                {{ exact.format(batteries.max) }} kWh; local motor use only.
              </p>
              <GridOutlook :inline-help="false" />
              <p v-if="reserve.max">Backup assumes no generation and full grow lights.</p>
            </template>
            <template v-else>
              <p v-if="row.producers.length">↑ {{ contributors(row.producers) }}</p>
              <p v-if="row.consumers.length">↓ {{ contributors(row.consumers) }}</p>
              <p v-if="row.id === 'oxygen'">
                Canisters only; breathing air is separate. Air:
                {{ exact.format(nativeOxygen(colony.data.atmosphere)) }}% O₂ · +{{
                  exact.format((colony.climateReport?.captured ?? 0) * 60)
                }}/−{{ exact.format((colony.climateReport?.respiration ?? 0) * 60) }} air units/min.
              </p>
            </template>
          </template>
          <p v-else>Loading colony balances…</p>
        </div>
      </template>
    </InfoTooltip>
  </div>
</template>

<style scoped>
.colony-balance {
  display: grid;
  padding: 2px;
  color: #c6dee6;
  font-variant-numeric: tabular-nums;
}
.balance-heading,
.balance-row {
  display: flex;
  width: 100%;
  min-width: 0;
}
.balance-heading :deep(.info-tooltip-trigger) {
  width: 100%;
  justify-content: flex-start;
  padding: 4px 6px;
  color: #b7e7ef;
  font-size: 13px;
  gap: 8px;
}
.balance-heading strong {
  flex: 1;
  text-align: left;
}
.balance-heading :deep(.build-icon:last-child) {
  width: 16px;
  height: 16px;
  color: #87aebb;
}
.balance-row :deep(button.info-tooltip-trigger) {
  display: grid;
  grid-template-columns: 28px minmax(50px, 0.85fr) minmax(56px, 1fr) minmax(62px, 1fr);
  width: 100%;
  min-height: 44px;
  height: 44px;
  gap: 5px;
  padding: 3px 5px;
  border-radius: 5px;
  color: #b9ced9;
}
.balance-row + .balance-row {
  border-top: 1px solid #34566366;
}
.resource-symbol {
  display: grid;
  justify-items: center;
  align-content: center;
  min-width: 0;
}
.resource-symbol :deep(.resource-item-icon) {
  width: 25px;
  height: 25px;
  background: transparent;
}
.resource-symbol small {
  margin-top: -2px;
  font-size: 10px;
  line-height: 10px;
  color: #c8e6f1;
}
.stored,
.net {
  display: flex;
  align-items: baseline;
  gap: 3px;
  white-space: nowrap;
  min-width: 0;
}
.stored {
  color: #dceaf0;
  font-size: 14px;
}
.stored :deep(.build-icon) {
  align-self: center;
  width: 12px;
  height: 12px;
  color: #8faebc;
}
.stored small {
  font-size: 10px;
  color: #a8c3cf;
}
.net {
  justify-content: flex-end;
  font-size: 14px;
}
.net small {
  font-size: 10px;
  color: #b4cbd4;
}
.surplus .net,
.surplus .flow {
  color: #9ae6b7;
}
.deficit .net,
.deficit .flow {
  color: #ffad98;
}
.warning {
  color: #ffbf72;
}
.balance-line {
  width: 100%;
  height: 27px;
  overflow: visible;
}
.track {
  stroke: #547583;
  stroke-width: 1;
  fill: none;
}
.balance-line text {
  fill: #a7c1cd;
  font: 10px system-ui;
}
.flow {
  stroke: currentColor;
  stroke-width: 2.5;
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.zero {
  stroke: #b5d1dc;
  fill: #102a38;
  stroke-width: 1.5;
}
.balance-detail {
  display: grid;
  gap: 7px;
}
.balance-detail dl {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 4px 10px;
  margin: 0;
}
.balance-detail dt {
  color: #b3cdd7;
}
.balance-detail dd {
  margin: 0;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.balance-detail p {
  margin: 0;
}
</style>

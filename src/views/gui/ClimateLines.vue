<script setup lang="ts">
import { computed } from 'vue';
import { getBlueprintIcon, getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import { PLANET_INDUSTRY, AIR_TERMINAL, CARBON_VAULT } from '@/models/machines/PlanetIndustry';
import { duration } from '@/models/machines/SupplyRunway';
import { atClimateTarget } from '@/models/scene/Climate';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';

const buildings = useBuildingStore();
const production = useProductionStore();
const machines = useMachineStore();
const colony = useColonyStore();

const lines = computed(() =>
  PLANET_INDUSTRY.map((station) => {
    const sites = buildings.placedBuildings.filter((site) => station.id === site.blueprintId);
    const active = (id: string) =>
      machines.isMachineEnabled(id) && production.data.units[id]?.status === station.activity;
    const working = sites.filter((s) => active(s.id)).length;
    const regulated = atClimateTarget(colony.data.atmosphere, station.id);
    const runway = (id: string) => {
      const unit = production.data.units[id];
      return (
        (unit?.planetSeconds ?? 0) +
        Math.floor((unit?.stock[station.item] ?? 0) / station.quantity) * station.seconds
      );
    };
    // Address stopped stations first, then the earliest potential shortage.
    const visit = sites.sort(
      (a, b) => Number(active(a.id)) - Number(active(b.id)) || runway(a.id) - runway(b.id)
    )[0];
    const running = working + ' / ' + sites.length + ' running';
    const stalled = !regulated && visit && !active(visit.id);
    const status = !visit
      ? 'Build'
      : regulated
        ? 'Target met · Paused'
        : stalled
          ? !machines.isMachineEnabled(visit.id)
            ? 'Standby'
            : production.data.units[visit.id]?.status || 'Check supply'
          : running;
    const total = (sites.length * station.quantity * 60) / station.seconds;
    const fleet = !visit
      ? ''
      : regulated
        ? 'Supplies held in reserve'
        : stalled
          ? running
          : 'Shortest reserve ' + duration(runway(visit.id));
    return {
      ...station,
      status,
      visit,
      healthy: regulated || (visit && !stalled),
      fleet,
      capacity:
        sites.length > 1
          ? `Fleet · ${sites.length * station.kw} kW · ${+total.toFixed(2)} units/min`
          : '',
      purpose:
        station.id === AIR_TERMINAL
          ? 'Raise pressure'
          : station.id === CARBON_VAULT
            ? 'Lock away CO₂'
            : 'Keep Mars warm',
    };
  })
);

function open(id: string, site?: string) {
  if (site) {
    machines.openMachine(site, id);
    return;
  }
  if (buildings.isPlacementPending) return;
  machines.closeMachine();
  if (buildings.worldBuild) buildings.exitWorldBuild();
  buildings.cancelPlacement();
  buildings.openConstruction(id);
}
</script>
<template>
  <section class="lines" aria-label="Terraforming supply lines">
    <button
      v-for="line in lines"
      :key="line.id"
      type="button"
      :data-testid="'climate-' + line.id"
      :disabled="line.visit?.id === machines.activeBuildingId"
      @click="open(line.id, line.visit?.id)"
    >
      <img :src="getBlueprintIcon(line.id)" alt="" />
      <span class="purpose">{{ line.purpose }}</span>
      <strong>{{ line.name }}</strong>
      <span class="route">{{ line.pipeline }}</span>
      <span class="rate"
        >Each · {{ line.kw }} kW · {{ line.quantity }} {{ getItemDisplayName(line.item) }} /
        {{ line.seconds }} s</span
      >
      <span class="rate" v-if="line.capacity">{{ line.capacity }} at full load</span>
      <span class="rate" v-if="line.fleet">{{ line.fleet }}</span>
      <span class="status" :class="{ active: line.healthy }">
        {{ line.status
        }}<span v-if="line.visit && line.visit.id !== machines.activeBuildingId"> · Inspect</span>
      </span>
    </button>
  </section>
</template>
<style scoped>
.lines {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(212px, 100%), 1fr));
  gap: 8px;
}
.lines button {
  display: grid;
  grid-template-columns: 36px 1fr;
  align-items: center;
  gap: 3px 8px;
  background: #122e42;
  border: 1px solid #32566b;
  border-radius: 10px;
  font: 13px/1.35 system-ui;
  text-align: left;
  color: #c2deeb;
  padding: 10px;
  cursor: pointer;
}
.lines img {
  width: 36px;
  height: 36px;
  grid-row: span 2;
  border-radius: 8px;
  mix-blend-mode: screen;
}
.lines strong {
  color: #f0f8ff;
  font-size: 14px;
}
.purpose {
  color: #98dcff;
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  font-weight: 700;
}
.route,
.rate,
.status {
  grid-column: 1/-1;
}
.route {
  margin-top: 6px;
}
.rate {
  font-size: 12px;
  color: #adcbdd;
}
.status {
  padding-top: 5px;
  font-weight: 650;
  color: #ffcc91;
}
.status.active {
  color: #8ef3ca;
}
.lines button:disabled {
  cursor: default;
  background: #0d2435;
}
.lines button:enabled:hover,
.lines button:focus-visible {
  background: #193f58;
  border-color: #90d9fc;
}
.lines button:enabled .status::after {
  content: ' ›';
  font-weight: bold;
}
@media (max-width: 540px) {
  .lines button {
    grid-template-columns: 32px 1fr;
    font-size: 12px;
    gap: 2px 8px;
  }
  .lines img {
    width: 32px;
    height: 32px;
  }
  .lines strong {
    font-size: 13px;
  }
  .route {
    margin-top: 2px;
  }
}
</style>

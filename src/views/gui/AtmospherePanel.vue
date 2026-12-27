<script setup lang="ts">
import { computed } from 'vue';
import {
  AIR,
  CLIMATE_GOALS,
  CONDENSATE_AWARD,
  EXCHANGE,
  airAt,
  type ExchangeStatus,
} from '@/models/scene/Climate';
import { worldPosition } from '@/models/machines/Spatial';
import { useColonyStore } from '@/stores/colonyStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMaterialStore } from '@/stores/materialStore';

const props = defineProps<{ siteId: string }>();
const colony = useColonyStore(),
  buildings = useBuildingStore(),
  materials = useMaterialStore();
const site = computed(() => buildings.placedBuildings.find((s) => s.id === props.siteId));
const station = computed(() => site.value?.blueprintId === EXCHANGE);
const air = computed(() => colony.data.atmosphere);
const report = computed(() => colony.climateReport);
const planet = computed(() => airAt(air.value));
const local = computed(() => {
  const location = site.value
    ? worldPosition(site.value, materials.spatialOrigin())
    : materials.center();
  return airAt(air.value, location);
});
const dust = (value: number) => Math.round(value * 100) + '%';
const next = computed(() => CLIMATE_GOALS[air.value.awards]);
const rows = computed(() => [
  {
    title: 'Oxygen',
    a: local.value.oxygen.toFixed(3) + '%',
    b: planet.value.oxygen.toFixed(3) + '%',
    icon: 'O₂',
  },
  {
    title: 'Carbon dioxide',
    a: local.value.co2.toFixed(3) + '%',
    b: planet.value.co2.toFixed(3) + '%',
    icon: 'CO₂',
  },
  {
    title: 'Mean air',
    a: local.value.temperature.toFixed(1) + '°C',
    b: planet.value.temperature.toFixed(1) + '°C',
  },
  { title: 'Dust lift', a: dust(local.value.dustFactor), b: dust(planet.value.dustFactor) },
]);
const stations = computed(
  () => report.value?.stations.filter((s) => !station.value || s.id === props.siteId) ?? []
);
const unlocked = computed(() => air.value.awards >= CONDENSATE_AWARD);
function stationName(id: string) {
  const name = colony.data.names[id]?.trim();
  const number = (report.value?.stations.findIndex((s) => s.id === id) ?? 0) + 1;
  return name && name !== id && !/[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}/i.test(name)
    ? name
    : 'Atmospheric Exchange ' + number;
}
function advice(s: ExchangeStatus) {
  if (!s.enabled) return 'Enable this exchange.';
  if (!s.power) return 'Restore full grid power.';
  if (!s.greenery) return 'Irrigate a garden or moss bed, or grow a forest or living dome nearby.';
  if (!s.home) return 'Add a habitat or residential tower nearby.';
  if (s.water < 1) return 'Reserve 1\u00a0L in nearby water tanks.';
  if (!s.generation || s.generation < s.demand)
    return 'Add ' + (s.demand - s.generation).toFixed(1) + '\u00a0kW of nearby generation.';
  if (s.seconds < AIR.seconds)
    return 'Maintain local supplies for ' + (AIR.seconds - s.seconds) + '\u00a0s.';
  return s.counts
    ? 'Sustained district'
    : 'Shares an existing district. Build farther away for another bonus.';
}
</script>
<template>
  <details class="atmo" :open="station" data-testid="climate-panel">
    <summary>
      <svg
        aria-hidden="true"
        viewBox="0 0 32 32"
        width="30"
        height="30"
        fill="none"
        stroke="currentColor"
        stroke-width="1.6"
      >
        <circle cx="16" cy="16" r="11" />
        <path d="M7 12q4 3 7 0t7 0m-9 11q4-5 9-1m2-17c12-4 7 6-5 13S0 26 3 20" />
      </svg>
      <span>
        Atmosphere <small>{{ report?.districts ?? 0 }} sustained</small>
      </span>
      <b>{{ planet.oxygen.toFixed(3) }}% O₂</b>
    </summary>
    <div class="readings">
      <section
        :class="{ network: !station }"
        data-testid="atmosphere-stations"
        v-if="stations.length"
      >
        <div class="station" v-for="s in stations" :key="s.id">
          <strong>{{ stationName(s.id) }}</strong>
          <b v-if="s.greenery && s.power">×{{ 2 * (report?.multiplier ?? 1) }}&nbsp;O₂</b>
          <p :class="s.counts ? 'sustained' : 'advice'">{{ advice(s) }}</p>
          <p>
            Generation {{ s.generation.toFixed(1) }}&nbsp;kW · Demand
            {{ s.demand.toFixed(1) }}&nbsp;kW
          </p>
          <p>
            {{ s.water < 1 && s.water >= 0.95 ? '<1' : s.water.toFixed(1) }}&nbsp;L stored ·
            {{ s.residents }} {{ s.residents === 1 ? 'resident' : 'residents' }} · {{ s.greenery }}
            {{ s.greenery === 1 ? 'green site' : 'green sites' }}
          </p>
          <p v-if="s.recycling" class="sustained">
            {{
              unlocked && s.canopy >= AIR.canopy && s.residents
                ? '100% drinking water recovered'
                : '90% water recycling available'
            }}
            · Canopy {{ Math.floor(s.canopy * 100) }}%
          </p>
        </div>
      </section>
      <table aria-label="Atmosphere readings">
        <thead>
          <tr>
            <th>Outside air</th>
            <th>Local</th>
            <th>Mars</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.title">
            <th :aria-label="row.title">{{ row.icon ?? row.title }}</th>
            <td>{{ row.a }}</td>
            <td>{{ row.b }}</td>
          </tr>
        </tbody>
      </table>
      <p v-if="report" class="flux">
        O₂ net {{ ((report.captured - report.respiration) * 60).toFixed(1) }}&nbsp;ppm/min · CO₂
        vented {{ (report.vented * 60).toFixed(1) }}&nbsp;ppm/min ·
        {{ report.heatKw.toFixed(1) }}&nbsp;kW heat
      </p>
      <section class="goal" data-testid="climate-goal">
        <strong>{{ next?.name ?? 'Terraformed atmosphere achieved' }}</strong>
        <template v-if="next">
          <b>+{{ next.xp }} XP</b>
          <progress
            :aria-label="next.inhabited ? 'Occupied sustained districts' : 'Sustained districts'"
            :max="next.districts"
            :value="next.inhabited ? (report?.inhabitedDistricts ?? 0) : (report?.districts ?? 0)"
          />
          <p>
            <template v-if="next.inhabited">
              {{ report?.inhabitedDistricts ?? 0 }} / {{ next.inhabited }} occupied sustained
              districts
            </template>
            <template v-else
              >{{ report?.districts ?? 0 }} / {{ next.districts }} sustained districts</template
            >
            <span v-if="next.oxygen"> · Reach {{ next.oxygen }}%&nbsp;O₂ on Mars</span>
          </p>
        </template>
        <p v-if="!next">Mars reached the oxygen target. Keep helmets on outside sealed habitats.</p>
        <p v-if="!next || report?.regulating" class="flux">
          Automatic O₂ control slows conversion at {{ AIR.oxygenTarget }}% and resumes as oxygen
          falls.
        </p>
        <p v-if="air.awards">
          Earned {{ CLIMATE_GOALS.slice(0, air.awards).reduce((n, g) => n + g.xp, 0) }} XP from
          atmospheric milestones.
        </p>
      </section>
      <section>
        <strong>Condensate recovery · {{ unlocked ? 'Unlocked' : 'Oxygen network reward' }}</strong>
        <p>
          <template v-if="!unlocked">Reach 1%&nbsp;O₂ with 3 sustained districts. </template>
          Occupied sustained districts with {{ AIR.canopy * 100 }}% forest canopy recover all
          drinking water. Farms still need irrigation.
        </p>
        <p v-if="report && colony.data.settlers" class="flux" data-testid="climate-water">
          {{ report.residentsRecycling }} / {{ colony.data.settlers }} residents recycling ·
          {{ report.residentsCondensing }} at full recovery ·
          {{ report.waterSavedPerMinute.toFixed(2) }}&nbsp;L/min saved
        </p>
      </section>
      <section>
        <strong>Atmospheric Exchange</strong>
        <p>
          Full power doubles nearby O₂ production. Keep greenery, a home, 1&nbsp;L stored water and
          enough generation within {{ AIR.radius }}&nbsp;m for {{ AIR.seconds }}&nbsp;s. Each extra
          district {{ AIR.spacing }}&nbsp;m away adds 25% to output, up to 100%.
        </p>
        <p>
          Mature moss, a healthy grown living dome or 50% forest canopy enables
          {{ AIR.recycling * 100 }}% drinking water recycling in sustained districts.
        </p>
        <p>Hot air lifts more dust. 100% is normal dust lift.</p>
      </section>
    </div>
  </details>
</template>
<style scoped>
.atmo {
  min-width: 0;
  color: #dbeef7;
  background: #0a1b28;
  border: 1px solid #335669;
  border-radius: 12px;
  overflow: hidden;
  font: 14px/1.4 system-ui;
  font-variant-numeric: tabular-nums;
}
.atmo summary {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 10px 12px;
  cursor: pointer;
  font-weight: 600;
  min-height: 44px;
  flex-wrap: wrap;
}
.atmo summary:hover {
  background: #113448;
}
.atmo summary:focus-visible {
  outline: 2px solid #ffbf89;
  outline-offset: -3px;
}
.atmo summary small {
  display: block;
  font-weight: 400;
  color: #a8c6d3;
}
.atmo summary::after {
  content: '⌄';
  font-size: 18px;
}
.atmo[open] summary::after {
  transform: rotate(180deg);
}
.atmo summary b {
  margin-left: auto;
}
.atmo svg,
.atmo b,
.atmo .sustained {
  color: #93f0cd;
}
.readings {
  padding: 0 13px 14px;
  display: grid;
  gap: 10px;
  overflow-wrap: anywhere;
}
.atmo table {
  table-layout: fixed;
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.atmo th,
.atmo td {
  padding: 6px 2px;
  text-align: right;
  border-bottom: 1px solid #264653;
  font-weight: 500;
}
.atmo tbody td:last-child {
  color: #93f0cd;
}
.atmo th:first-child {
  text-align: left;
}
.atmo th {
  color: #a7c2d1;
}
.atmo p {
  color: #b5cfdc;
  margin: 4px 0 0;
  font: 13px/1.45 system-ui;
}
.atmo .flux {
  color: #8fdfff;
}
.goal,
.station {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  flex-wrap: wrap;
  padding: 10px;
  margin-top: 5px;
  background: #142f42;
  border-radius: 9px;
}
.atmo progress {
  width: 100%;
  height: 8px;
  accent-color: #82e5c4;
  margin: 4px 0 0;
}
.atmo section p {
  width: 100%;
}
.network {
  order: 1;
}
.atmo .advice {
  color: #ffd5a3;
}
@media (max-width: 490px) {
  .atmo table {
    font-size: 11px;
  }
  .atmo summary {
    font-size: 12px;
  }
  .atmo summary svg {
    display: none;
  }
  .readings {
    padding: 0 8px 10px;
  }
}
</style>

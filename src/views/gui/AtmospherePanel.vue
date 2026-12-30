<script setup lang="ts">
import { computed } from 'vue';
import {
  AIR,
  CLIMATE_GOALS,
  CONDENSATE_AWARD,
  OPEN_SKY_AWARD,
  nativeOxygen,
  exchangeMultiplier,
  canUnseal,
  EXCHANGE,
  airAt,
  type ExchangeStatus,
} from '@/models/scene/Climate';
import ClimateLines from './ClimateLines.vue';
import { planetIndustry } from '@/models/machines/PlanetIndustry';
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
const location = computed(() =>
  site.value ? worldPosition(site.value, materials.spatialOrigin()) : materials.center()
);
const local = computed(() => airAt(air.value, location.value));
const open = computed(() => canUnseal(air.value, location.value));
const climateMachine = computed(
  () =>
    station.value ||
    !!planetIndustry(site.value?.blueprintId ?? '') ||
    (props.siteId === 'terr_a' && air.value.awards >= OPEN_SKY_AWARD - 1)
);
const next = computed(() => CLIMATE_GOALS[air.value.awards]);
const stabilizing = computed(() => air.value.awards === OPEN_SKY_AWARD - 1);
const reserve = computed(() => nativeOxygen(air.value));
const exchangeBoost = computed(
  () => +exchangeMultiplier(air.value, report.value?.multiplier ?? 1).toFixed(1)
);
const warning = computed(() => {
  const here = local.value.breathable ? planet.value : local.value;
  if (here.temperature < AIR.temperatureMin)
    return `Cold air · ${here.temperature.toFixed(2)}°C. Supply Solar Mirror Arrays with wafers and power.`;
  if (here.co2KPa > AIR.co2Max)
    return 'CO₂ too high. Supply Carbon Vaults with regolith and sustain greenery at Exchanges.';
  if (here.pressure < AIR.pressureMin || here.oxygenKPa < AIR.oxygenKPaMin)
    return 'Thin air. Supply Orbital Air Terminals with wire.';
  if (here.temperature > AIR.temperatureMax)
    return 'Excess heat. Reduce local industrial output and let the air cool.';
  return 'Check the gas mix and nearby emissions. Both local and planetary readings must recover.';
});
const rows = computed(() => {
  const column = (
    key: 'pressure' | 'oxygen' | 'oxygenKPa' | 'co2KPa' | 'temperature',
    title: string,
    min: number,
    max: number,
    suffix: string,
    digits: number
  ) => {
    const read = (n: number) => ({
      text:
        (n < min && +n.toFixed(digits) >= min
          ? '<' + min
          : n > max && +n.toFixed(digits) <= max
            ? '>' + max
            : n.toFixed(digits)) + suffix,
      state: n < min ? 'low' : n > max ? 'high' : 'ok',
    });
    return {
      title,
      target: (min === 0 ? '≤' : min + '–') + max + suffix,
      a: read(local.value[key]),
      b: read(planet.value[key]),
    };
  };
  return [
    column('pressure', 'Total kPa', AIR.pressureMin, AIR.pressureMax, '', 2),
    column('oxygen', 'O₂ mix', AIR.oxygenMin, AIR.oxygenMax, '%', 2),
    column('oxygenKPa', 'O₂ kPa', AIR.oxygenKPaMin, AIR.oxygenKPaMax, '', 3),
    column('co2KPa', 'CO₂ kPa', 0, AIR.co2Max, '', 3),
    column('temperature', 'Temp.', AIR.temperatureMin, AIR.temperatureMax, '°C', 2),
  ];
});
const status = computed(() => {
  if (open.value) return 'Breathable · helmets off';
  if (local.value.breathable && planet.value.breathable) return 'Air in range · awaiting clearance';
  return air.value.awards >= OPEN_SKY_AWARD ? 'Suits resealed' : 'Helmets required';
});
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
  <details class="atmo" :open="climateMachine" data-testid="climate-panel">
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
      <b data-testid="outside-status" :class="{ advice: !open }">{{ status }}</b>
    </summary>
    <div class="readings">
      <section
        :class="{ network: !station }"
        data-testid="atmosphere-stations"
        v-if="stations.length"
      >
        <div class="station" v-for="s in stations" :key="s.id">
          <strong>{{ stationName(s.id) }}</strong>
          <b v-if="s.greenery && s.power">×{{ exchangeBoost }}&nbsp;O₂ capacity</b>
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
            <th>Outside</th>
            <th>Local</th>
            <th>Mars</th>
            <th>Target</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.title">
            <th>{{ row.title }}</th>
            <td v-for="(data, index) in [row.a, row.b]" :key="index" :class="data.state">
              <span :aria-label="data.state">{{
                data.state === 'low' ? '↓' : data.state === 'high' ? '↑' : '✓'
              }}</span>
              {{ data.text }}
            </td>
            <td>{{ row.target }}</td>
          </tr>
        </tbody>
      </table>
      <p class="mix">
        CO₂ by volume &nbsp; {{ local.co2.toFixed(3) }}% local · {{ planet.co2.toFixed(3) }}% Mars
        <template v-if="report?.co2KPaPerMinute != null">
          · {{ report.co2KPaPerMinute > 0 ? '+' : ''
          }}{{ report.co2KPaPerMinute.toFixed(4) }} kPa/min net</template
        >
        &nbsp; · &nbsp; Local dust lift {{ Math.round(local.dustFactor * 100) }}%
      </p>
      <section class="goal" data-testid="climate-goal">
        <strong :class="{ advice: !next && !open }">{{
          next?.name ?? (open ? 'Open sky achieved' : 'Helmets required')
        }}</strong>
        <template v-if="next">
          <b>+{{ next.xp }} XP</b>
          <progress
            v-if="stabilizing"
            aria-label="Breathable seconds"
            :max="AIR.stableSeconds"
            :value="air.stableSeconds"
          />
          <progress
            v-else
            :aria-label="next.inhabited ? 'Occupied sustained districts' : 'Sustained districts'"
            :max="next.districts"
            :value="next.inhabited ? (report?.inhabitedDistricts ?? 0) : (report?.districts ?? 0)"
          />
          <p v-if="stabilizing">
            {{ report?.safeDistricts ?? 0 }} / {{ next.inhabited }} occupied, sustained districts in
            range · {{ air.stableSeconds }} / {{ AIR.stableSeconds }} s
          </p>
          <p v-else>
            <template v-if="next.inhabited">
              {{ report?.inhabitedDistricts ?? 0 }} / {{ next.inhabited }} occupied sustained
              districts
            </template>
            <template v-else
              >{{ report?.districts ?? 0 }} / {{ next.districts }} sustained districts</template
            >
            <span v-if="next.oxygen"> · Grow a {{ next.oxygen }}% oxygen reserve</span>
          </p>
          <p v-if="stabilizing">
            Keep Mars and all three districts in range. A breach resets the timer.
          </p>
        </template>
        <p v-else-if="open">
          Residents can take their helmets off here. Keep the mirrors supplied to maintain warmth.
        </p>
        <p v-else class="advice">
          {{ warning }}
        </p>
        <p class="flux">
          <template v-if="next">Native O₂ reserve {{ reserve.toFixed(3) }}%</template>
          <span v-if="air.awards">
            {{ next ? '·' : 'Milestones' }}
            {{ CLIMATE_GOALS.slice(0, air.awards).reduce((n, g) => n + g.xp, 0) }} XP earned</span
          >
        </p>
      </section>
      <ClimateLines />
      <section class="instructions">
        <strong>Power the supply lines</strong>
        <p>
          Set up belts or haulers. Select “Repeat while supplied” on replicators. Export wire for a
          bulk mix of buffer gas and oxygen. Vaults bind carbon in rock and leave CO₂ for plants.
          Maintain the orbital mirrors with wafers.
        </p>
        <p>
          Only oxygen grown here counts toward the {{ AIR.oxygenTarget }}% reserve, measured against
          the original atmosphere and new emissions. Denser air speeds up growth near powered
          Exchanges.
        </p>
        <p v-if="report" class="flux">
          Imported {{ air.imported.toFixed(2) }} kPa · Mirror warming +{{
            air.solarHeat.toFixed(1)
          }}°C · {{ report.heatKw.toFixed(1) }} kW waste heat
        </p>
      </section>
      <section>
        <strong>Condensate recovery · {{ unlocked ? 'Unlocked' : 'Oxygen network reward' }}</strong>
        <p>
          <template v-if="!unlocked">Grow a 1% O₂ reserve with 3 sustained districts. </template>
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
          50% outdoor cover, a healthy grown living dome or 50% forest canopy enables
          {{ AIR.recycling * 100 }}% drinking water recycling in sustained districts.
        </p>
        <p>Warming lifts dust. Denser air and greenery reduce it.</p>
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
.atmo td:last-child {
  color: #abc7d5;
}
.atmo td.low,
.atmo td.high {
  color: #ffd5a3;
}
.atmo td.ok {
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
    font-size: clamp(10px, 2.9vw, 12px);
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

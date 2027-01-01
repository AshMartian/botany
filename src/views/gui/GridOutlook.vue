<script setup lang="ts">
import { computed } from 'vue';
import { climateAt } from '@/models/MarsClimate';
import { worldPosition } from '@/models/machines/Spatial';
import WorldManager from '@/models/terrain/WorldManager';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import InfoTooltip from './InfoTooltip.vue';
const props = withDefaults(defineProps<{ siteId?: string; inlineHelp?: boolean }>(), {
  inlineHelp: true,
});
const machines = useMachineStore();
const buildings = useBuildingStore();
const sky = computed(() => {
  const site = props.siteId && buildings.placedBuildings.find((s) => s.id === props.siteId);
  return climateAt(
    site ? (site.globalPosition ?? worldPosition(site, WorldManager.getSpatialOrigin())) : undefined
  );
});
const duration = (n: number) => {
  const t = Math.max(0, Math.floor(n));
  if (t >= 3600) return Math.floor(t / 3600) + 'h ' + Math.floor((t % 3600) / 60) + 'm';
  return t >= 60 ? Math.floor(t / 60) + 'm ' + (t % 60) + 's' : t + 's';
};
const night = computed(() =>
  sky.value.daylight ? sky.value.nightSeconds : sky.value.secondsToSunrise
);
const reserve = computed(() => machines.gridReserve);
const load = computed(() => reserve.value.demandKw);
const risk = computed(() => reserve.value.seconds < night.value);
const backup = computed(() => {
  const b = reserve.value;
  if (!load.value) return 'No load';
  if (!b.stored) return 'Empty';
  if (b.rate < load.value) return 'Over ' + b.rate + ' kW limit';
  return duration(b.seconds);
});
</script>
<template>
  <div class="outlook" data-testid="grid-outlook">
    <div class="conditions" v-if="!siteId">
      <span>{{ sky.daylight ? 'Day' : 'Night' }}</span>
      <span>Wind {{ sky.windMps.toFixed(1) }} m/s</span>
      <span>Dust {{ Math.round(100 * sky.dust) }}%</span>
    </div>
    <div v-else class="conditions">
      <span>Grid {{ machines.powerDispatch.generatedKw.toFixed(1) }} kW</span>
      <span>Using {{ machines.powerDispatch.consumedKw.toFixed(1) }} kW</span>
    </div>
    <div class="conditions" v-if="sky.daylight && Number.isFinite(sky.secondsToSunset)">
      <span>Sunset in</span><strong>{{ duration(Math.ceil(sky.secondsToSunset)) }}</strong>
    </div>
    <div v-if="reserve.max" class="outlook-row">
      <div>
        <div class="conditions" :class="{ risk }">
          <span
            >Backup<template v-if="load > 0"> at {{ +load.toFixed(2) }} kW</template></span
          >
          <strong>{{ backup }}</strong>
        </div>
        <div class="conditions" v-if="Number.isFinite(night) && night > 0">
          <span>{{ sky.daylight ? 'Next night' : 'Until sunrise' }}</span>
          <strong>{{ duration(Math.ceil(night)) }}</strong>
        </div>
        <span v-else>{{ sky.daylight ? 'Polar day' : 'Polar night' }}</span>
      </div>
      <InfoTooltip
        v-if="inlineHelp"
        label="How long will backup last?"
        text="Backup assumes no generation and full grow lights. Unwired starter machines use internal power. Cables can limit delivery."
      />
    </div>
  </div>
</template>
<style scoped>
.outlook {
  grid-column: 1 / -1;
  display: grid;
  gap: 4px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: #c3d9e0;
  line-height: 1.45;
}
.conditions {
  display: flex;
  gap: 2px 8px;
  flex-wrap: wrap;
  justify-content: space-between;
}
.outlook-row {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 6px;
  align-items: center;
}
.risk {
  color: #ffbf72;
}
</style>

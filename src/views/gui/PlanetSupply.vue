<script setup lang="ts">
import { computed } from 'vue';
import type { PlanetIndustry } from '@/models/machines/PlanetIndustry';
import type { ProductionUnit } from '@/models/machines/Production';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import ResourceItemIcon from './ResourceItemIcon.vue';

const props = defineProps<{
  station: PlanetIndustry;
  unit?: ProductionUnit;
  carried: number;
}>();
const reserve = computed(() => props.unit?.stock[props.station.item] ?? 0);
const paid = computed(() => Math.ceil(props.unit?.planetSeconds ?? 0));
</script>

<template>
  <section class="planet-supply" aria-label="Atmospheric production" data-testid="planet-supply">
    <div class="input">
      <ResourceItemIcon :item="station.item" decorative />
      <div>
        <strong
          >{{ station.quantity }} {{ getItemDisplayName(station.item) }} / {{ station.seconds }} s ·
          {{ station.kw }} kW</strong
        >
        <div>{{ reserve }} here · {{ carried }} in pack · {{ paid }} s prepaid</div>
      </div>
    </div>
    <progress aria-label="Prepaid time remaining" :value="paid" :max="station.seconds" />
    <div>{{ station.effect }}</div>
    <div class="pipeline">{{ station.pipeline }}</div>
    <slot />
  </section>
</template>

<style scoped>
.planet-supply {
  display: grid;
  gap: 7px;
  padding: 12px;
  border: 1px solid #4a6f7b;
  border-radius: 10px;
  background: #102733;
  color: #c3d8de;
  font-size: 13px;
  line-height: 1.45;
  font-variant-numeric: tabular-nums;
}
.input {
  display: flex;
  gap: 9px;
  align-items: center;
}
strong {
  color: #f1f8f8;
}
.pipeline {
  color: #94dfcd;
}
progress {
  accent-color: #75ddc0;
  width: 100%;
  height: 6px;
}
</style>

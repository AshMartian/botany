<script setup lang="ts">
import { computed } from 'vue';
import { resistance, type FlowerGenes } from '@/models/biology/FlowerGenes';
import {
  startingLow,
  startingPressure,
  limits,
  outdoorLevel,
  canFruit,
  habitatFit,
} from '@/models/biology/PlantClimate';
import { fruitFood } from '@/models/biology/Garden';

const props = defineProps<{ genes: FlowerGenes }>();
const range = computed(() => limits(props.genes));
const surface = computed(
  () =>
    !habitatFit(props.genes, { temperature: startingLow, pressure: startingPressure, soil: 1 })
      .length
);
</script>
<template>
  <section class="limits" aria-label="Plant tolerances">
    <div class="title">
      <b>Hardiness</b><strong>{{ Math.round(resistance(genes) * 100) }}%</strong>
      <i><span :style="{ width: resistance(genes) * 100 + '%' }" /></i>
    </div>
    <div class="measure">
      <span>Minimum soil</span
      ><b>{{ range.soil ? Math.round(range.soil * 100) + '%' : 'Bare regolith' }}</b>
    </div>
    <div class="measure">
      <span>Minimum moisture</span><b>{{ Math.round(range.moisture * 100) }}%</b>
    </div>
    <div class="measure" v-if="genes.pioneer === 'moss'">
      <span>Ground cover</span><b>Mycelium required</b>
    </div>
    <div class="measure">
      <span>Temperature</span><b>{{ range.minC }} to {{ range.maxC }} °C</b>
    </div>
    <div class="measure">
      <span>Pressure</span><b>{{ range.minKPa }} to {{ range.maxKPa }} kPa</b>
    </div>
    <div class="measure" v-if="canFruit(genes)">
      <span>Ripe fruit</span><b>+{{ fruitFood({ genes }) }} food per pick</b>
    </div>
    <div class="field">
      <b>Moss Seeder · Bio {{ outdoorLevel(genes) }}</b>
      <span :class="{ fits: surface }"
        >{{ surface ? 'Tolerates' : 'Too fragile for' }}
        {{ startingLow.toString().replace('-', '−') }} °C at {{ startingPressure }} kPa</span
      >
    </div>
  </section>
</template>
<style scoped>
.limits {
  margin: 10px 0 3px;
  padding: 11px 13px 10px;
  border: 1px solid #375652;
  border-radius: 9px;
  background: linear-gradient(118deg, #142f30, #102127);
  color: #b5ccca;
  font: 12px/1.5 system-ui;
  font-variant-numeric: tabular-nums;
}
.title,
.measure,
.field {
  display: flex;
  gap: 3px 9px;
  align-items: center;
  flex-wrap: wrap;
  justify-content: space-between;
}
.title {
  margin-bottom: 7px;
  color: #a1e9c8;
  font-size: 13px;
}
.title i {
  height: 4px;
  border-radius: 5px;
  background: #385853;
  flex: 1;
}
.title i span {
  display: block;
  height: 100%;
  background: linear-gradient(90deg, #56bda3, #cbec9b);
  border-radius: inherit;
}
.measure b,
.field b {
  color: #e5f2ed;
  font-weight: 550;
}
.measure {
  padding: 1px 0;
}
.field {
  margin-top: 7px;
  border-top: 1px solid #35514f;
  padding-top: 7px;
  color: #ffcb94;
}
.field .fits {
  color: #a5e8b4;
}
</style>

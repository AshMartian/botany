<script setup lang="ts">
import { computed } from 'vue';
import type { FlowerPlot } from '@/models/biology/FlowerGenes';
import { canFruit, habitatFit, witherSeconds, type Climate } from '@/models/biology/PlantClimate';
import { fruitFood, ripe } from '@/models/biology/Garden';

const props = defineProps<{
  plot: FlowerPlot;
  climate: Climate;
  disabled: boolean;
  starved?: boolean;
}>();
defineEmits<{ pick: [] }>();
const issues = computed(() => {
  const problems = habitatFit(props.plot.genes, props.climate);
  if (props.starved) problems.unshift('Needs nutrients');
  return problems;
});
const pct = (n: number) => Math.floor(100 * n) + '%';
</script>
<template>
  <div class="vitals">
    <span v-if="plot.health === 0" class="warning"
      >Withered · clears in {{ witherSeconds - (plot.wither ?? 0) }} s</span
    >
    <template v-else>
      <span :class="{ warning: issues.length }">
        Health {{ pct(plot.health ?? 1) }}
        <template v-if="issues.length"> · {{ issues.join(' · ') }}</template>
        <template v-else-if="(plot.health ?? 1) < 1"> · Recovering</template>
      </span>
      <template v-if="canFruit(plot.genes)">
        <button v-if="ripe(plot)" :disabled="disabled" @click="$emit('pick')">
          Pick fruit · {{ fruitFood(plot) }} food
        </button>
        <span v-else>{{
          plot.growth === 1 ? 'Fruit ' + pct(plot.fruit ?? 0) : 'Fruits at maturity'
        }}</span>
      </template>
    </template>
  </div>
</template>
<style scoped>
.vitals {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 10px;
  color: #b7e7c0;
  font: 12px/1.4 system-ui;
}
.warning {
  color: #ffb988;
}
button {
  font: 13px/1.4 system-ui;
  color: #ffe3a1;
  background: #3e3523;
  border: 1px solid #947741;
  border-radius: 6px;
  padding: 6px 9px;
  min-height: 36px;
  cursor: pointer;
}
button:enabled:hover {
  border-color: #ffe3a1;
}
button:disabled {
  opacity: 0.52;
  cursor: default;
}
</style>

<script setup lang="ts">
import { computed } from 'vue';
import type { ProductionUnit } from '@/models/machines/Production';
import {
  METHANE_GENERATOR,
  methaneRuntime,
  methaneStatus,
} from '@/models/machines/MethaneGenerator';
import { gases } from '@/models/machines/PipeMedia';
import ResourceItemIcon from './ResourceItemIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{
  unit?: ProductionUnit;
  enabled: boolean;
  connectable?: boolean;
}>();
defineEmits<{ pipe: [item: string] }>();
const seconds = computed(() => Math.floor(methaneRuntime(props.unit)));
</script>
<template>
  <section class="generator" aria-label="Generator fuel">
    <div class="summary">
      <strong v-if="connectable">Fuel supply</strong>
      <strong v-else>{{ enabled ? methaneStatus(unit) : 'Paused' }}</strong>
      <span>{{ Math.floor(seconds / 60) }}m {{ seconds % 60 }}s of fuel</span>
    </div>
    <div class="inlets">
      <div v-for="(count, item) in METHANE_GENERATOR.fuel" :key="item">
        <span><ResourceItemIcon :item="item" decorative />{{ gases[item].name }}</span>
        <small>{{ unit?.stock[item] ?? 0 }} stored · {{ count }}/min</small>
        <button
          v-if="connectable"
          type="button"
          :aria-label="'Pipe in ' + gases[item].name"
          @click="$emit('pipe', item)"
        >
          <WorldBuildIcon name="pipe" /> Pipe in {{ gases[item].symbol }}
        </button>
      </div>
    </div>
  </section>
</template>
<style scoped>
.generator,
.inlets > div {
  display: grid;
  gap: 6px;
}
.generator {
  margin: 0 0 8px;
}
.summary,
.inlets {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: space-between;
}
.summary strong {
  color: #a5effa;
}
.inlets > div {
  flex: 1 1 112px;
}
.inlets span,
button {
  display: flex;
  align-items: center;
  gap: 5px;
}
.inlets small {
  color: #c3dbe6;
  font-size: 0.86em;
}
button {
  justify-content: center;
  min-height: 44px;
  padding: 4px;
}
</style>

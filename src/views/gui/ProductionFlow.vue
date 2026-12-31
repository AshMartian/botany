<script setup lang="ts">
import { cycleSeconds } from '@/models/machines/ProcessorQueue';
import { metals, recoverSoil } from '@/models/machines/RegolithRecovery';
import UpcomingOrders from './UpcomingOrders.vue';
import { computed, ref, onMounted, onBeforeUnmount } from 'vue';
import { recipeOutputs, CraftingRegistry } from '@/models/building/CraftingRecipe';
import { recipeInputs, type ProductionUnit } from '@/models/machines/Production';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import ResourceItemIcon from './ResourceItemIcon.vue';
const props = defineProps<{
  recipeId: string;
  unit?: ProductionUnit;
  running: boolean;
  preview?: boolean;
  hideUpcoming?: boolean;
  compact?: boolean;
}>();
const figure = ref<HTMLElement>();
const inView = ref(true),
  pageVisible = ref(!document.hidden);
let visibility: IntersectionObserver | undefined;
const pageChanged = () => {
  pageVisible.value = !document.hidden;
};
onMounted(() => {
  document.addEventListener('visibilitychange', pageChanged);
  if (typeof IntersectionObserver !== 'undefined' && figure.value) {
    visibility = new IntersectionObserver(([entry]) => {
      inView.value = entry.isIntersecting;
    });
    visibility.observe(figure.value);
  }
});
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', pageChanged);
  visibility?.disconnect();
});
const recipe = computed(() => CraftingRegistry.getById(props.recipeId));
const seconds = computed(() => cycleSeconds(props.recipeId));
const recovery = computed(() => recoverSoil(props.recipeId, props.unit?.residue));
const outputs = computed(() => {
  const soil = recovery.value;
  if (soil && props.compact)
    return Object.keys(soil.possible).map((id) => [id, soil.outputs[id] ?? 0] as const);
  // Ore can take priority just as soil byproducts become ready.
  if (props.compact && recipe.value && props.unit?.residue) {
    const products = recipeOutputs(recipe.value);
    for (const id of metals) if (props.unit.stock[id] && !products[id]) products[id] = 0;
    return Object.entries(products);
  }
  return Object.entries(soil?.outputs ?? (recipe.value ? recipeOutputs(recipe.value) : {}));
});
const inputs = computed(() => Object.entries(recipeInputs(props.recipeId)));
const progress = computed(() =>
  props.preview ? 0 : Math.min(seconds.value, Math.max(0, props.unit?.progress ?? 0))
);
</script>
<template>
  <figure
    ref="figure"
    class="production-flow"
    :class="{ compact, 'is-running': running && !preview && inView && pageVisible }"
    data-testid="production-flow"
    aria-label="Production input, powered cycle and output"
  >
    <figcaption>
      <span
        >{{ preview ? 'Recipe preview' : unit?.queueSlot === -1 ? 'Paused' : 'Live cycle' }} ·
        <b>{{ recipe?.name }}</b></span
      ><span v-if="!preview">{{ unit?.automatic ? 'Auto' : (unit?.batches ?? 0) + ' left' }}</span>
    </figcaption>
    <div class="flow-grid">
      <div class="flow-inputs">
        <div v-for="[id, needed] in inputs" :key="id" class="flow-item">
          <ResourceItemIcon :item="id" decorative /><span>{{ getItemDisplayName(id) }}</span>
          <strong
            >{{ unit?.stock[id] ?? 0 }} <small>/ {{ needed }}</small></strong
          ><small>Buffered / batch</small>
        </div>
      </div>
      <svg class="flow-link" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M0 12h21m-5-5 5 5-5 5" />
      </svg>
      <div
        class="cycle-meter"
        role="progressbar"
        aria-label="Powered cycle progress"
        :aria-valuenow="progress"
        :aria-valuemax="seconds"
        aria-valuemin="0"
      >
        <svg viewBox="0 0 80 80" aria-hidden="true">
          <circle class="cycle-track" cx="40" cy="40" r="33" />
          <circle
            class="cycle-progress"
            cx="40"
            cy="40"
            r="33"
            :style="{ strokeDashoffset: 207.35 * (1 - progress / seconds) }"
          />
        </svg>
        <span
          ><b>{{ Math.floor(progress) }}</b
          ><small>/ {{ seconds }} s</small></span
        >
      </div>
      <svg class="flow-link output-link" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M0 12h21m-5-5 5 5-5 5" />
      </svg>
      <div class="flow-outputs">
        <template v-for="[id, quantity] in outputs" :key="id">
          <slot name="output" :id="id" :quantity="quantity">
            <div class="flow-item" :data-output="id">
              <ResourceItemIcon :item="id" decorative /><span
                >{{ getItemDisplayName(id) }} × {{ quantity }}</span
              >
              <strong>{{ unit?.stock[id] ?? 0 }}</strong
              ><small>Output buffer</small>
            </div>
          </slot>
        </template>
      </div>
    </div>
    <p v-if="outputs.length > 1 && !compact" class="coproduct-hint">
      All co-products need output space before a batch can finish.
    </p>
    <UpcomingOrders v-if="!hideUpcoming" :jobs="unit?.upcoming" />
  </figure>
</template>
<style scoped>
.production-flow {
  margin: 0;
  padding: 14px 0;
  border-block: 1px solid #345361;
}
.coproduct-hint {
  margin: 10px 0 0;
  font-size: 12px;
  color: #abc6d0;
}
figcaption {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 5px;
  font-size: 12px;
  color: #abc6d0;
}
figcaption b {
  font-weight: 500;
  color: #e4f0f6;
}
.flow-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 20px 78px 20px minmax(0, 1fr);
  align-items: center;
  padding-top: 14px;
  gap: 2px;
}
.flow-inputs,
.flow-outputs {
  display: grid;
  gap: 12px;
}
.flow-item {
  display: grid;
  justify-items: center;
  gap: 4px;
  text-align: center;
  min-width: 0;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.flow-item strong {
  font: 600 18px/1.2 system-ui;
  color: #e4f0f6;
  font-variant-numeric: tabular-nums;
}
.flow-item small {
  font-size: 11px;
  font-weight: 400;
  color: #abc6d0;
}
.flow-link {
  width: 100%;
  color: #79e4fb;
}
.flow-link path {
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-dasharray: 4 4;
  opacity: 0.35;
}
.output-link {
  color: #edbd7b;
}
.is-running .flow-link path {
  animation: production-flow 1.2s linear infinite;
  opacity: 1;
}
.cycle-meter {
  position: relative;
  display: grid;
  place-items: center;
  width: 78px;
  height: 78px;
  font-variant-numeric: tabular-nums;
  text-align: center;
}
.cycle-meter svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  transform: rotate(-90deg);
}
.cycle-meter circle {
  fill: none;
  stroke-width: 4;
}
.cycle-track {
  stroke: #203e4c;
}
.cycle-progress {
  stroke: #79e4fb;
  stroke-dasharray: 207.35;
  stroke-linecap: round;
  transition: stroke-dashoffset 0.3s linear;
}
.cycle-meter b {
  display: block;
  color: #e7f3f8;
  font-size: 18px;
}
.cycle-meter small {
  color: #abc6d0;
  font-size: 11px;
}
@keyframes production-flow {
  to {
    stroke-dashoffset: -24;
  }
}
@media (max-height: 650px) {
  .production-flow {
    padding-block: 8px;
  }
  .flow-grid {
    padding-top: 6px;
  }
  .flow-inputs {
    grid-template-columns: repeat(auto-fit, minmax(36px, 1fr));
    gap: 4px;
  }
  .flow-item {
    gap: 1px;
  }
  .flow-item > small {
    display: none;
  }
}
@media (max-width: 360px) {
  .flow-grid {
    grid-template-columns: minmax(0, 1fr) 12px 66px 12px minmax(0, 1fr);
  }
  .cycle-meter {
    width: 66px;
    height: 66px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .is-running .flow-link path {
    animation: none;
    stroke-dasharray: none;
  }
  .cycle-progress {
    transition: none;
  }
}
@media (pointer: coarse) and (max-height: 460px) {
  .production-flow {
    padding-block: 7px;
  }
  .flow-grid {
    grid-template-columns: minmax(0, 1fr) 20px 66px 20px minmax(0, 1fr);
    padding-top: 6px;
  }
  .cycle-meter {
    width: 66px;
    height: 66px;
  }
  .flow-item {
    gap: 2px;
  }
  .flow-item :deep(img) {
    width: 26px;
    height: 26px;
  }
  .flow-item > small {
    display: none;
  }
}
.compact .flow-inputs,
.compact .flow-outputs {
  grid-template-columns: 1fr;
  gap: 6px;
}
.compact .flow-item {
  grid-template-columns: 28px 1fr;
  text-align: left;
  justify-items: start;
  align-items: center;
  gap: 0 4px;
}
.compact .flow-item :deep(img) {
  grid-row: 1 / 3;
  width: 28px;
  height: 28px;
}
.compact .flow-item > small {
  display: none;
}
.compact .flow-item strong {
  font-size: 14px;
}
</style>

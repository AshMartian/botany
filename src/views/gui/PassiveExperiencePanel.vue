<script setup lang="ts">
import { computed, ref } from 'vue';
import { useColonyStore } from '@/stores/colonyStore';
import {
  FACTORY_UNITS_PER_XP,
  FACTORY_XP_CAP,
  HEALTHY_FRACTION,
  PASSIVE_SOL_SECONDS,
  projectPassiveExperience,
} from '@/models/PassiveExperience';
import WorldBuildIcon from './WorldBuildIcon.vue';

const colony = useColonyStore();
const open = ref(false),
  hovering = ref(false),
  hoverSuppressed = ref(false);
const state = computed(() => colony.data.passiveExperience);
const factory = computed(() => projectPassiveExperience(state.value).factory);
const target = Math.ceil(PASSIVE_SOL_SECONDS * HEALTHY_FRACTION);
const reachable = computed(
  () => state.value.healthySeconds + PASSIVE_SOL_SECONDS - state.value.seconds >= target
);
const wellbeing = computed(() =>
  state.value.healthySeconds >= target || (state.value.currentlyWell && reachable.value) ? 1 : 0
);
const secondsLeft = computed(() => PASSIVE_SOL_SECONDS - state.value.seconds);
const remaining = computed(
  () => `${Math.floor(secondsLeft.value / 60)}:${String(secondsLeft.value % 60).padStart(2, '0')}`
);
const preview = computed(() => hovering.value && !open.value && !hoverSuppressed.value);
function setHover(value: boolean) {
  if (globalThis.matchMedia?.('(hover: hover)').matches) {
    hovering.value = value;
    if (!value) hoverSuppressed.value = false;
  }
}
function toggleDetails() {
  if (open.value) {
    open.value = false;
    hoverSuppressed.value = true;
  } else {
    open.value = true;
    hoverSuppressed.value = false;
  }
}
</script>

<template>
  <section class="passive" data-testid="passive-xp">
    <div class="heading">
      <div>
        <strong>Colony rewards</strong><span> · {{ remaining }} until review</span>
      </div>
      <b>+{{ factory + wellbeing }} XP projected</b>
    </div>
    <progress
      :value="state.seconds"
      :max="PASSIVE_SOL_SECONDS"
      aria-label="Time until colony reward review"
    />
    <button
      class="details-toggle"
      :aria-expanded="open"
      aria-controls="passive-xp-details"
      @mouseenter="setHover(true)"
      @mouseleave="setHover(false)"
      @click="toggleDetails"
    >
      <WorldBuildIcon name="info" /> {{ open ? 'Hide details' : 'Reward details' }}
    </button>
    <div
      v-if="open || preview"
      id="passive-xp-details"
      class="breakdown"
      :class="{ floating: preview }"
    >
      <div>
        <WorldBuildIcon name="structures" />
        <span
          >Factory · {{ state.factoryUnits }} / {{ FACTORY_UNITS_PER_XP * FACTORY_XP_CAP }} work
          <small>Tier 1/2/3 = 1/2/3 work · 5 work per XP</small> </span
        ><b>+{{ factory }} XP</b>
      </div>
      <div>
        <WorldBuildIcon name="suit" />
        <span
          >Wellbeing · {{ state.healthySeconds }} / {{ target }} healthy seconds
          <small>80% housed and needs 40+ · no shortages</small> </span
        ><b>{{
          wellbeing
            ? '+1 XP projected'
            : !colony.data.settlers
              ? 'No residents'
              : !reachable
                ? 'Next sol'
                : 'Needs care'
        }}</b>
      </div>
    </div>
  </section>
</template>

<style scoped>
.passive {
  position: relative;
  padding: 10px 12px;
  border: 1px solid #35596b;
  border-radius: 10px;
  background: #102d3d;
}
.heading,
.breakdown > div {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: space-between;
}
.heading {
  flex-wrap: wrap;
  color: #c3dce9;
}
.heading strong {
  color: #fff;
}
.heading b,
.breakdown b {
  color: #9cf0d3;
  white-space: nowrap;
}
progress {
  width: 100%;
  height: 7px;
  margin: 8px 0 2px;
  accent-color: #76e1ff;
}
.details-toggle {
  min-height: 44px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 7px;
  border: 0;
  background: transparent;
  color: #a9dced;
  font: inherit;
  cursor: pointer;
}
.details-toggle:focus-visible {
  outline: 2px solid #9cf0ff;
  outline-offset: 2px;
}
.details-toggle :deep(svg),
.breakdown :deep(svg) {
  width: 18px;
  height: 18px;
  flex: none;
}
.breakdown {
  border-top: 1px solid #35596b;
  padding-top: 6px;
  color: #c3dce9;
}
.breakdown.floating {
  position: absolute;
  pointer-events: none;
  z-index: 3;
  top: 100%;
  left: 0;
  right: 0;
  padding: 10px 12px;
  border: 1px solid #548aa4;
  border-radius: 8px;
  background: #102d3d;
  box-shadow: 0 6px 18px #0008;
}
.breakdown > div {
  justify-content: initial;
  min-height: 28px;
}
.breakdown > div span {
  flex: 1;
}
.breakdown small {
  display: block;
  font-size: 12px;
  line-height: 1.4;
  color: #a9c7d5;
}
</style>

<template>
  <section v-if="ship.piloting && telemetry && plan" class="flight-plan" aria-label="Flight plan">
    <h2 v-if="ship.landingPhase">Autoland</h2>
    <IconSelect
      v-else
      label="Maneuver"
      :model-value="selected"
      :options="options"
      :disabled="ship.mode === 'autopilot' || engaging"
      @update:model-value="choose"
    />
    <dl class="flight-values">
      <div>
        <dt>Apoapsis</dt>
        <dd>{{ altitude(telemetry.vacuum.apoapsisAltitude) }}</dd>
      </div>
      <div>
        <dt>Periapsis</dt>
        <dd>{{ altitude(telemetry.vacuum.periapsisAltitude) }}</dd>
      </div>
      <div>
        <dt>{{ ship.landingPhase ? 'Fuel remaining' : 'Burn estimate' }}</dt>
        <dd>{{ percent(ship.landingPhase ? ship.fuel : plan.fuelRequired) }}</dd>
      </div>
      <div>
        <dt>{{ ship.landingPhase ? 'Descent budget' : 'Landing reserve' }}</dt>
        <dd>
          {{
            percent(
              ship.landingPhase ? telemetry.landingReserve.fuelFraction : plan.reserveFraction
            )
          }}
        </dd>
      </div>
    </dl>
    <p
      v-if="!ship.landingPhase && plan.fuelAfter < plan.reserveFraction"
      class="plan-warning"
      role="status"
    >
      Need ≥{{ percent(plan.fuelRequired + plan.reserveFraction) }} including reserve · Have
      {{ percent(ship.fuel) }}
    </p>
    <button
      v-if="ship.mode === 'autopilot' || engaging"
      class="plan-action"
      @click="service()?.setAutopilot(false)"
    >
      {{ ship.mode === 'autopilot' ? 'Take manual control' : 'Cancel maneuver' }}
    </button>
    <button v-else class="plan-action" :disabled="!plan.feasible" @click="engage">
      {{
        selected === 'launch'
          ? 'Launch to orbit'
          : selected === 'circularize'
            ? 'Circularize orbit'
            : 'Begin deorbit'
      }}
    </button>
    <p
      v-if="
        ship.maneuver ||
        ship.landingPhase ||
        (!plan.feasible && plan.fuelAfter >= plan.reserveFraction)
      "
      class="flight-note"
    >
      {{ ship.landingPhase || ship.maneuver ? ship.maneuverPhase || ship.status : plan.warning }}
    </p>
    <p v-if="ship.error" class="plan-warning" role="alert">{{ ship.error }}</p>
    <details @toggle="revealDetails">
      <summary>Flight data and estimate limits</summary>
      <dl class="flight-values">
        <div v-if="!ship.landingPhase">
          <dt>After burn</dt>
          <dd>{{ percent(Math.max(0, plan.fuelAfter)) }}</dd>
        </div>
        <div v-if="!ship.landingPhase">
          <dt>Full-thrust time</dt>
          <dd>{{ plan.burnSeconds.toFixed(1) }} s</dd>
        </div>
        <div v-if="!ship.landingPhase">
          <dt>Burn Δv</dt>
          <dd>{{ plan.deltaV.toFixed(0) }} m/s</dd>
        </div>
        <div>
          <dt>Altitude</dt>
          <dd>{{ altitude(telemetry.altitude) }}</dd>
        </div>
        <div>
          <dt>Orbital speed</dt>
          <dd>{{ telemetry.speed.toFixed(1) }} m/s</dd>
        </div>
        <div>
          <dt>Usable Δv</dt>
          <dd>{{ telemetry.availableDeltaV.toFixed(0) }} m/s</dd>
        </div>
        <div>
          <dt>Air density</dt>
          <dd>{{ telemetry.density.toExponential(2) }} kg/m³</dd>
        </div>
        <div>
          <dt>Forecast</dt>
          <dd>
            <template v-if="ship.landed">Landed</template>
            <template v-else
              >{{ prediction?.elapsed.toFixed(0) }} s
              {{ prediction?.impact ? 'to ground' : 'ahead' }}</template
            >
          </dd>
        </div>
        <div>
          <dt>Planet radius</dt>
          <dd>{{ ((snapshot?.environment.planet.radius ?? 0) / 1000).toFixed(1) }} km</dd>
        </div>
      </dl>
      <p v-if="!ship.landingPhase" class="flight-note">
        {{ plan.warning || 'Impulse estimate; finite burns and steering change the actual cost.' }}
      </p>
      <p class="flight-note">
        Reserve is a planning margin. Landing still needs clear, loaded terrain.
      </p>
    </details>
  </section>
</template>
<script setup lang="ts">
import IconSelect, { type IconSelectValue } from './IconSelect.vue';
import { useStarshipStore } from '@/stores/starshipStore';
import { getPersonalStarship } from '@/services/PersonalStarship';
import type { usePioneerFlightPlan } from './usePioneerFlightPlan';
import { computed, ref } from 'vue';
const props = defineProps<{ flightPlan: ReturnType<typeof usePioneerFlightPlan> }>();
const selected = computed(() => props.flightPlan.selected.value);
const snapshot = computed(() => props.flightPlan.snapshot.value);
const telemetry = computed(() => props.flightPlan.telemetry.value);
const plan = computed(() => props.flightPlan.plan.value);
const prediction = computed(() => props.flightPlan.prediction.value);
const ship = useStarshipStore();
const engaging = ref(false);
const service = () => getPersonalStarship();
const options = [
  { value: 'launch', label: 'Launch to orbit' },
  { value: 'circularize', label: 'Circularize at current altitude' },
  { value: 'deorbit', label: 'Deorbit into atmosphere' },
];
function choose(value: IconSelectValue) {
  if (value === 'launch' || value === 'circularize' || value === 'deorbit')
    props.flightPlan.selectManeuver(value);
}
function percent(value: number) {
  return `${(value * 100).toFixed(1)}%`;
}
function altitude(value: number | null) {
  if (value === null) return 'Escape';
  return Math.abs(value) >= 1000 ? `${(value / 1000).toFixed(2)} km` : `${value.toFixed(0)} m`;
}
async function engage() {
  if (engaging.value) return;
  engaging.value = true;
  try {
    props.flightPlan.refresh();
    await service()?.executeManeuver(selected.value);
  } finally {
    engaging.value = false;
  }
}
function revealDetails(event: Event) {
  const details = event.currentTarget as HTMLDetailsElement;
  if (details.open)
    details.querySelector('summary')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}
</script>
<style scoped>
.flight-plan {
  font: 14px/1.35 system-ui;
  color: #e3f0f7;
}
.flight-values {
  margin: 10px 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
  font-variant-numeric: tabular-nums;
}
.flight-values > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
dt {
  color: #bcd3dc;
}
dd {
  margin: 0;
  font-variant-numeric: tabular-nums;
}
.flight-note,
.plan-warning {
  margin: 8px 0;
  font-size: 12px;
}
.flight-note {
  color: #bcd3dc;
}
.plan-warning {
  color: #ffd09d;
}
.plan-action {
  min-height: 44px;
  padding: 7px 12px;
  color: #e3f0f7;
  background: #24596b;
  border: 1px solid #89e3e7;
  border-radius: 5px;
  font: inherit;
  cursor: pointer;
}
.plan-action:disabled {
  opacity: 0.5;
  cursor: default;
}
.plan-action:focus-visible,
summary:focus-visible {
  outline: 2px solid #ffcf72;
  outline-offset: 2px;
}
summary {
  display: flex;
  align-items: center;
  min-height: 44px;
  cursor: pointer;
  color: #bcd3dc;
}
summary::before {
  content: '▸';
  margin-right: 6px;
}
details[open] summary::before {
  content: '▾';
}
</style>

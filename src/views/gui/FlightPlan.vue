<template>
  <section v-if="ship.piloting && pendingRoute" class="flight-plan" aria-label="Flight plan">
    <p role="status">
      Planning flight… X {{ pendingRoute.x.toFixed(1) }} / Z {{ pendingRoute.z.toFixed(1) }}
    </p>
    <button class="plan-action" @click="service()?.setAutopilot(false)">Cancel flight</button>
  </section>
  <section v-else-if="ship.piloting && telemetry && plan" class="flight-plan" aria-label="Flight plan">
    <h2 v-if="ship.landingPhase">Autoland</h2>
    <h2 v-else-if="route">Waypoint flight</h2>
    <IconSelect
      v-else
      label="Maneuver"
      :model-value="waypointPreview ? '' : selected"
      placeholder="Choose a maneuver"
      :options="options"
      :disabled="ship.mode === 'autopilot' || engaging || !!ship.routeCommandPending"
      @update:model-value="choose"
    />
    <dl v-if="!waypointPreview" class="flight-values">
      <div>
        <dt>Apoapsis</dt>
        <dd>{{ altitude(telemetry.vacuum.apoapsisAltitude) }}</dd>
      </div>
      <div>
        <dt>Periapsis</dt>
        <dd>{{ altitude(telemetry.vacuum.periapsisAltitude) }}</dd>
      </div>
      <div>
        <dt>
          {{ ship.landingPhase ? 'Fuel remaining' : route ? 'Burn fuel' : 'Burn estimate' }}
        </dt>
        <dd>
          {{
            percent(ship.landingPhase ? ship.fuel : route ? route.fuelRequired : plan.fuelRequired)
          }}
        </dd>
      </div>
      <div>
        <dt>{{ ship.landingPhase ? 'Descent budget' : 'Landing reserve' }}</dt>
        <dd>
          {{
            percent(
              ship.landingPhase
                ? telemetry.landingReserve.fuelFraction
                : route
                  ? route.landingReserve
                  : plan.reserveFraction
            )
          }}
        </dd>
      </div>
    </dl>
    <p
      v-if="!waypointPreview && !route && !ship.landingPhase && plan.fuelAfter < plan.reserveFraction"
      class="plan-warning"
      role="status"
    >
      Need ≥{{ percent(plan.fuelRequired + plan.reserveFraction) }} including reserve · Have
      {{ percent(ship.fuel) }}
    </p>
    <p v-if="route" class="flight-note route-progress" role="status">
      {{ ship.maneuverPhase.split(' · ')[0] || ship.status }} · {{ duration(remainingSeconds) }} to
      approach
    </p>
    <p v-if="route && ship.fuel < route.landingReserve" class="plan-warning" role="alert">
      Below landing reserve · Take manual control
    </p>
    <button
      v-if="ship.mode === 'autopilot' || engaging"
      class="plan-action"
      @click="service()?.setAutopilot(false)"
    >
      {{ ship.mode === 'autopilot' ? 'Take manual control' : 'Cancel maneuver' }}
    </button>
    <button v-else-if="!waypointPreview" class="plan-action" :disabled="!plan.feasible" @click="engage">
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
        !waypointPreview &&
        !route &&
        (ship.maneuver ||
          ship.landingPhase ||
          (!plan.feasible && plan.fuelAfter >= plan.reserveFraction))
      "
      class="flight-note"
    >
      {{ ship.landingPhase || ship.maneuver ? ship.maneuverPhase || ship.status : plan.warning }}
    </p>
    <p v-if="ship.error && !flightPlan.rejectedWaypoint.value" class="plan-warning" role="alert">
      {{ ship.error }}
    </p>
    <details v-if="!waypointPreview" @toggle="revealDetails">
      <summary>Flight data and estimate limits</summary>
      <dl class="flight-values">
        <div v-if="route">
          <dt>After approach</dt>
          <dd>{{ percent(Math.max(0, route.fuelAfter)) }}</dd>
        </div>
        <div v-if="route">
          <dt>Planned flight</dt>
          <dd>{{ duration(route.travelSeconds) }}</dd>
        </div>
        <div v-if="!ship.landingPhase && !route">
          <dt>After burn</dt>
          <dd>{{ percent(Math.max(0, plan.fuelAfter)) }}</dd>
        </div>
        <div v-if="!ship.landingPhase && !route">
          <dt>Full-thrust time</dt>
          <dd>{{ plan.burnSeconds.toFixed(1) }} s</dd>
        </div>
        <div v-if="!ship.landingPhase && !route">
          <dt>Burn Δv</dt>
          <dd>{{ plan.deltaV.toFixed(0) }} m/s</dd>
        </div>
        <div>
          <dt>Altitude ASL</dt>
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
      <ol v-if="route && remainingBurns.length" class="route-burns" aria-label="Next planned burns">
        <li v-for="(burn, index) in remainingBurns" :key="index">
          {{ flightRoutePhaseLabel(burn.phase, route) }} ·
          {{ duration(Math.max(0, burn.startSeconds - ship.routeElapsedSeconds)) }} from now ·
          {{ percent(burn.fuelRequired) }}
        </li>
      </ol>
      <p v-if="route" class="flight-note">
        Finite-thrust forecast. Terrain checks may divert the shuttle.
      </p>
      <p v-else-if="!ship.landingPhase" class="flight-note">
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
import { flightDuration as duration, flightPercent as percent } from './flightFormat';
import type { usePioneerFlightPlan } from './usePioneerFlightPlan';
import { computed } from 'vue';
import { flightRoutePhaseLabel } from '@/models/starship/FlightRouteFeedback';
const props = defineProps<{ flightPlan: ReturnType<typeof usePioneerFlightPlan> }>();
const selected = computed(() => props.flightPlan.selected.value);
const snapshot = computed(() => props.flightPlan.snapshot.value);
const telemetry = computed(() => props.flightPlan.telemetry.value);
const plan = computed(() => props.flightPlan.plan.value);
const prediction = computed(() => props.flightPlan.prediction.value);
const ship = useStarshipStore();
const route = computed(() => props.flightPlan.activeRoute.value);
const pendingRoute = computed(() =>
  props.flightPlan.forecast.value === 'pending-route' ? ship.routeCommandPending : null
);
const waypointPreview = computed(() => props.flightPlan.forecast.value === 'waypoint');
const remainingSeconds = computed(() =>
  Math.max(0, (route.value?.travelSeconds ?? 0) - ship.routeElapsedSeconds)
);
const remainingBurns = computed(
  () =>
    route.value?.burns.filter((burn) => burn.endSeconds >= ship.routeElapsedSeconds).slice(0, 8) ??
    []
);
const engaging = props.flightPlan.engaging;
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
function altitude(value: number | null) {
  if (value === null) return 'Escape';
  return Math.abs(value) >= 1000 ? `${(value / 1000).toFixed(2)} km` : `${value.toFixed(0)} m`;
}
async function engage() {
  if (engaging.value || waypointPreview.value || ship.routeCommandPending) return;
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
    details.querySelector('summary')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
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
.route-burns {
  margin: 8px 0;
  padding-left: 18px;
  color: #bcd3dc;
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

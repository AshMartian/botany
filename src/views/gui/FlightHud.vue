<template>
  <section
    v-if="ship.piloting && ship.flight && !app.mapOpen"
    class="flight-hud no_focus_game"
    :class="{ 'touch-flight': app.isMobile && app.touchControls }"
    aria-label="Pioneer flight controls"
    @pointerdown.stop
    @pointerup.stop
    @click.stop
    @wheel.stop
    @keydown.stop
  >
    <div class="flight-readout" aria-label="Surface flight telemetry">
      <div class="telemetry">
        <span>ALTITUDE ASL</span
        ><strong>{{ number(telemetry?.altitude ?? ship.altitude, 0) }} <small>m</small></strong>
      </div>
      <div class="telemetry">
        <span>VERTICAL</span
        ><strong
          >{{ signed(telemetry?.radialSpeed ?? ship.flight.velocity.y) }} <small>m/s</small></strong
        >
      </div>
      <div class="telemetry">
        <span>SURFACE SPEED</span
        ><strong>{{ number(horizontalSpeed, 1) }} <small>m/s</small></strong>
      </div>
      <div class="telemetry">
        <span>PROPELLANT</span
        ><strong :class="{ low: ship.flight.fuel < 0.1 }"
          >{{ number(ship.flight.fuel * 100, 1) }}<small>%</small></strong
        >
      </div>
    </div>
    <p class="flight-target">
      <template v-if="ship.routeCommandPending">
        {{ ship.activeRoutePlan ? 'Redirecting…' : 'Planning flight…' }}
        X {{ number(ship.routeCommandPending.x, 1) }} / Z {{ number(ship.routeCommandPending.z, 1) }}
        <template v-if="activeTargetDistance !== null">
          · Current site {{ number(activeTargetDistance, 0) }} m
        </template>
      </template>
      <template v-else-if="ship.landingPhase">{{ ship.maneuverPhase || ship.status }}</template>
      <template v-else-if="ship.landed && ship.contactSpeed !== null"
        >{{ ship.landingOutcome === 'impact' ? 'Hard contact' : 'Touchdown' }} ·
        {{ number(ship.contactSpeed, 1) }} m/s</template
      >
      <template v-else-if="ship.maneuver">{{ ship.maneuverPhase }}</template>
      <template v-else-if="activeTargetDistance !== null">
        {{ ship.maneuverPhase.split(' · ')[0] || 'Landing site' }} ·
        {{ number(activeTargetDistance, 0) }} m
      </template>
      <template v-else-if="navigation.waypoint"
        >{{ navigation.waypointLabel }} ·
        {{
          autopilotQuote === null || !Number.isFinite(autopilotQuote)
            ? 'Plan in Atlas'
            : autopilotQuote > 1
              ? 'Route unavailable · Open Atlas'
              : quoteIsCurrent
                ? 'Last plan ' + flightPercent(autopilotQuote)
                : 'Replan in Atlas'
        }}</template
      >
      <template v-else>Autopilot destination: choose a waypoint in Atlas</template>
    </p>
    <div class="flight-instruments">
      <div
        class="attitude"
        aria-label="Attitude navball"
        :title="'Heading ' + heading + ' degrees'"
      >
        <svg
          viewBox="0 0 176 176"
          role="img"
          :aria-label="
            'Heading ' + heading + ' degrees; nose elevation ' + number(elevation, 0) + ' degrees'
          "
        >
          <defs>
            <clipPath id="pioneer-navball-clip"><circle cx="88" cy="88" r="70" /></clipPath>
            <radialGradient id="pioneer-navball-shade">
              <stop offset="55%" stop-color="#071a30" stop-opacity="0" />
              <stop offset="100%" stop-color="#071a30" stop-opacity="0.64" />
            </radialGradient>
          </defs>
          <circle cx="88" cy="88" r="76" fill="#142d3c" stroke="#668d9b" stroke-width="2" />
          <g clip-path="url(#pioneer-navball-clip)">
            <rect x="0" y="0" width="176" height="176" fill="#286794" />
            <g
              :transform="`translate(88 88) rotate(${-rollDegrees}) translate(0 ${elevation * 1.5})`"
            >
              <rect x="-240" y="0" width="480" height="420" fill="#8c533a" />
              <path d="M-220 0 H220" stroke="#f2e6c5" stroke-width="2" />
              <g
                v-for="pitch in [-90, -60, -30, 30, 60, 90]"
                :key="pitch"
                :transform="`translate(0 ${-pitch * 1.5})`"
              >
                <path d="M-28 0 H-9 M9 0 H28" stroke="#dcecf1" fill="none" />
                <text x="33" y="4" fill="#e3f0f7" font-size="10">{{ Math.abs(pitch) }}</text>
              </g>
            </g>
            <circle cx="88" cy="88" r="70" fill="url(#pioneer-navball-shade)" />
            <g
              v-if="prograde"
              :transform="`translate(${prograde.x} ${prograde.y})`"
              stroke="#c5ff8a"
              stroke-width="2"
              fill="none"
            >
              <circle r="6" />
              <path d="M-12 0 H-6 M6 0 H12 M0 -12 V-6" />
            </g>
            <g
              v-if="retrograde"
              :transform="`translate(${retrograde.x} ${retrograde.y})`"
              stroke="#d5f58b"
              stroke-width="2"
              fill="none"
            >
              <circle r="6" />
              <path d="M-10 -10 L-4 -4 M10 -10 L4 -4 M0 6 V13 M-3 -3 L3 3 M3 -3 L-3 3" />
            </g>
          </g>
          <path
            d="M58 88 H77 L82 93 H94 L99 88 H118 M88 78 V85"
            fill="none"
            stroke="#ffc976"
            stroke-width="3"
          />
          <rect x="64" y="145" width="48" height="23" rx="4" fill="#102331" stroke="#89b0be" />
          <text x="88" y="161" text-anchor="middle" fill="#e3f0f7" font-size="14">
            {{ heading }}°
          </text>
        </svg>
        <FlightAttitudeStick
          v-if="app.isMobile && app.touchControls && ship.mode === 'manual'"
          :active="!app.mapOpen && ship.piloting"
          @input="service()?.setInput($event)"
        />
      </div>
      <div class="throttle-control">
        <label for="pioneer-throttle"
          >THROTTLE <strong>{{ Math.round(ship.flight.throttle * 100) }}%</strong></label
        >
        <input
          id="pioneer-throttle"
          aria-label="Engine throttle"
          type="range"
          min="0"
          max="100"
          step="1"
          :value="ship.flight.throttle * 100"
          :disabled="ship.mode !== 'manual'"
          @input="throttle"
        />
        <div class="cut-controls">
          <button
            type="button"
            :disabled="ship.mode !== 'manual'"
            title="Cut throttle (X)"
            @click="service()?.setThrottle(0)"
          >
            Cut</button
          ><button
            type="button"
            :disabled="ship.mode !== 'manual'"
            title="Full throttle (Z)"
            @click="service()?.setThrottle(1)"
          >
            Full
          </button>
        </div>
      </div>
      <div class="flight-command">
        <div class="flight-actions">
          <button
            type="button"
            :aria-pressed="ship.routeCommandPending ? undefined : ship.mode === 'autopilot'"
            :title="ship.routeCommandPending ? 'Cancel flight (T)' : 'Toggle autopilot (T)'"
            @click="service()?.setAutopilot(!ship.autopilotRequested)"
          >
            {{
              ship.routeCommandPending
                ? 'Cancel flight'
                : ship.mode === 'autopilot'
                  ? 'Autopilot on'
                  : 'Autopilot off'
            }}
          </button>
          <button
            type="button"
            :aria-pressed="ship.sas"
            title="Stability assist (R)"
            @click="service()?.setSas(!ship.sas)"
          >
            SAS {{ ship.sas ? 'on' : 'off' }}
          </button>
          <button
            type="button"
            :disabled="ship.landed"
            title="Land on nearby clear ground (L)"
            @click="service()?.land()"
          >
            Autoland
          </button>
          <button type="button" title="Choose a destination (M)" @click="app.setMapOpen(true)">
            Atlas
          </button>
          <button
            type="button"
            :title="`Cycle flight camera (C): ${ship.cameraMode}`"
            :aria-label="`Camera, View: ${ship.cameraMode === 'Overhead' ? 'Top (Overhead)' : ship.cameraMode}`"
            @click="service()?.cycleCamera()"
          >
            View: {{ ship.cameraMode === 'Overhead' ? 'Top' : ship.cameraMode }}
          </button>
          <button v-if="ship.landed" type="button" @click="service()?.exit()">Exit ship</button>
        </div>
        <div
          v-if="app.isMobile && app.touchControls && ship.mode === 'manual'"
          class="flight-pad"
          role="group"
          aria-label="Manual attitude controls"
        >
          <div v-for="axis in axes" :key="axis.axis" class="axis-pair">
            <span>{{ axis.label }}</span>
            <button
              v-for="direction in [-1, 1]"
              :key="direction"
              type="button"
              :aria-label="axis.names[direction === -1 ? 0 : 1]"
              :disabled="ship.mode !== 'manual'"
              @pointerdown.prevent="press($event, axis.axis, direction)"
              @pointerup.prevent="release(axis.axis)"
              @pointercancel="release(axis.axis)"
              @lostpointercapture="release(axis.axis)"
              data-gamepad-hold
              @keydown.space.prevent="service()?.setInput({ [axis.axis]: direction })"
              @keyup.space.prevent="release(axis.axis)"
              @blur="release(axis.axis)"
            >
              {{ axis.icons[direction === -1 ? 0 : 1] }}
            </button>
          </div>
        </div>
      </div>
    </div>
    <p v-if="telemetry" class="flight-budget" :class="{ low: !telemetry.landingReserve.adequate }">
      Δv {{ number(telemetry.availableDeltaV, 0) }} m/s · Landing reserve
      {{ number(telemetry.landingReserve.fuelFraction * 100, 1) }}%
      <span v-if="!telemetry.landingReserve.adequate"> · Below reserve</span>
    </p>
    <p v-if="ship.error" class="flight-error" role="alert">{{ ship.error }}</p>
  </section>
</template>
<script setup lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import { computed, onBeforeUnmount, onMounted, watch } from 'vue';
import FlightAttitudeStick from './FlightAttitudeStick.vue';
import { flightPercent } from './flightFormat';
import { Vector3 } from '@babylonjs/core';
import { inverseFlightAttitudeMatrix } from '@/models/starship/FlightAttitude';

import { rocketThrustDirection } from '@/models/starship/FlightDynamics';
import { flightTelemetry } from '@/models/starship/FlightPlanning';
import { flightHeading } from '@/models/starship/FlightHeading';
import {
  dot,
  localPositionToPlanet,
  planetVectorToGlobe,
  unit,
} from '@/models/starship/PlanetFlight';
import { useNavigationStore } from '@/stores/navigationStore';
import { useAppStore } from '@/stores/appStore';
import { useStarshipStore } from '@/stores/starshipStore';
import { getPersonalStarship } from '@/services/PersonalStarship';
const app = useAppStore();
const navigation = useNavigationStore();
const autopilotQuote = computed(() =>
  navigation.waypoint ? (getPersonalStarship()?.quote(navigation.waypoint) ?? null) : null
);
const ship = useStarshipStore();
// A saved survey is a quote from one departure state. Compare its first SI
// sample at HUD precision instead of rerunning the route solver every frame.
const quoteIsCurrent = computed(() => {
  const start = ship.routePlan?.prediction[0],
    flight = ship.flight;
  if (!start || start.time !== 0 || !flight) return false;
  const { position: p, velocity: v } = flight;
  return (
    ship.routeGeographicAnchor?.x === ship.flightGeographicAnchor?.x &&
    ship.routeGeographicAnchor?.z === ship.flightGeographicAnchor?.z &&
    Math.hypot(p.x - start.position.x, p.y - start.position.y, p.z - start.position.z) < 1 &&
    Math.hypot(v.x - start.velocity.x, v.y - start.velocity.y, v.z - start.velocity.z) < 0.1 &&
    Math.abs(flight.fuel - start.fuel) < 0.001
  );
});
const telemetry = computed(() =>
  ship.flight && ship.flightEnvironment
    ? flightTelemetry(ship.flight, ship.flightEnvironment)
    : null
);
const radialUp = computed(() =>
  ship.flight && ship.flightEnvironment
    ? unit(localPositionToPlanet(ship.flight.position, ship.flightEnvironment))
    : { x: 0, y: 1, z: 0 }
);
const service = () => getPersonalStarship();
const activeTargetDistance = computed(() => {
  const target = ship.commandedLandingTarget ?? ship.landingTarget;
  const environment = ship.flightEnvironment,
    anchor = ship.flightGeographicAnchor;
  if (ship.mode !== 'autopilot' || !target || !ship.flight || !environment || !anchor) return null;
  const radial = unit(localPositionToPlanet(ship.flight.position, environment));
  const current = planetVectorToGlobe(radial, anchor, environment.planet);
  const destination = planetVectorToGlobe({ x: 0, y: 1, z: 0 }, target, environment.planet);
  return (
    Math.acos(Math.max(-1, Math.min(1, dot(current, destination)))) * environment.planet.radius
  );
});
const number = (value: number, decimals: number) => {
  if (!Number.isFinite(value)) return '—';
  const rounded = Number(value.toFixed(decimals));
  return (rounded === 0 ? 0 : rounded).toFixed(decimals);
};
const signed = (value: number) => {
  const rounded = Number(value.toFixed(1));
  return (rounded > 0 ? '+' : '') + number(rounded === 0 ? 0 : rounded, 1);
};
const horizontalSpeed = computed(
  () =>
    telemetry.value?.tangentialSpeed ??
    Math.hypot(ship.flight?.velocity.x ?? 0, ship.flight?.velocity.z ?? 0)
);
const nose = computed(() => rocketThrustDirection(ship.flight ?? { pitch: 0, yaw: 0 }));
const heading = computed(() => {
  const f = ship.flight;
  if (f && ship.flightEnvironment && ship.flightGeographicAnchor)
    return String(
      Math.round(flightHeading(f, ship.flightEnvironment, ship.flightGeographicAnchor)) % 360
    ).padStart(3, '0');
  const angle =
    Math.hypot(nose.value.x, nose.value.z) > 0.001
      ? Math.atan2(nose.value.x, nose.value.z)
      : (f?.yaw ?? 0);
  return String(Math.round(((angle * 180) / Math.PI + 360) % 360) % 360).padStart(3, '0');
});
const elevation = computed(
  () => (Math.asin(Math.max(-1, Math.min(1, dot(nose.value, radialUp.value)))) * 180) / Math.PI
);
const inverseAttitude = computed(() =>
  inverseFlightAttitudeMatrix(ship.flight ?? { pitch: 0, yaw: 0, roll: 0 })
);
const rollDegrees = computed(() => {
  const up = Vector3.TransformNormal(
    new Vector3(radialUp.value.x, radialUp.value.y, radialUp.value.z),
    inverseAttitude.value
  );
  return Math.hypot(up.x, up.z) < 0.001
    ? ((ship.flight?.roll ?? 0) * 180) / Math.PI
    : (Math.atan2(up.x, -up.z) * 180) / Math.PI;
});
function velocityMark(sign: number) {
  const f = ship.flight;
  if (!f) return null;
  const v = new Vector3(f.velocity.x, f.velocity.y, f.velocity.z);
  if (v.length() < 0.3) return null;
  const local = Vector3.TransformNormal(v.normalize().scale(sign), inverseAttitude.value);
  if (local.y < 0) return null;
  return { x: 88 + local.x * 63, y: 88 + local.z * 63 };
}
const prograde = computed(() => velocityMark(1));
const retrograde = computed(() => velocityMark(-1));
const axes = [
  { axis: 'roll' as const, label: 'Roll', names: ['Roll left', 'Roll right'], icons: ['↶', '↷'] },
];
function throttle(event: Event) {
  service()?.setThrottle(Number((event.target as HTMLInputElement).value) / 100);
}
function press(event: PointerEvent, axis: 'pitch' | 'yaw' | 'roll', direction: number) {
  captureControlPointer(event);

  service()?.setInput({ [axis]: direction });
}
function release(axis: 'pitch' | 'yaw' | 'roll') {
  service()?.setInput({ [axis]: 0 });
}
function reset() {
  service()?.setInput({ pitch: 0, yaw: 0, roll: 0 });
}
watch(() => [app.mapOpen, ship.mode, ship.piloting, app.touchControls], reset);
onMounted(() => window.addEventListener('blur', reset));
onBeforeUnmount(() => {
  window.removeEventListener('blur', reset);
  reset();
});
</script>
<style scoped>
.flight-hud {
  box-sizing: border-box;
  text-transform: none;
  letter-spacing: normal;
  font-weight: 400;
  position: fixed;
  z-index: 130;
  bottom: max(12px, env(safe-area-inset-bottom));
  left: 50%;
  transform: translateX(-50%);
  width: min(660px, calc(100vw - 24px));
  padding: 10px 12px;
  color: #e3f0f7;
  background: #102331f5;
  border: 1px solid #668d9b;
  border-radius: 12px;
  font:
    14px/1.25 system-ui,
    sans-serif;
  pointer-events: auto;
  touch-action: none;
}
.flight-target {
  position: absolute;
  bottom: calc(100% + 6px);
  left: 0;
  width: max-content;
  max-width: 100%;
  box-sizing: border-box;
  margin: 0;
  padding: 6px 8px;
  background: #102331f5;
  border: 1px solid #668d9b;
  border-radius: 6px;
  overflow-wrap: anywhere;
  color: #bcd3dc;
  font-size: 12px;
  line-height: 1.3;
}
.flight-readout {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
}
.telemetry {
  display: flex;
  flex-direction: column;
  gap: 3px;
  white-space: nowrap;
}
.telemetry > span,
.throttle-control label {
  color: #bcd3dc;
  font-size: 10px;
  letter-spacing: 0.04em;
}
.telemetry strong {
  font-size: 19px;
  font-variant-numeric: tabular-nums;
}
.telemetry small {
  font-size: 11px;
  font-weight: normal;
}
.telemetry .low {
  color: #ffcb83;
}
.flight-instruments {
  display: grid;
  grid-template-columns: 176px 1fr 230px;
  align-items: center;
  gap: 10px;
}
.attitude {
  position: relative;
}
.attitude svg {
  display: block;
  width: 176px;
  height: 176px;
}
.throttle-control {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}
.throttle-control label {
  display: flex;
  justify-content: space-between;
}
.throttle-control label strong {
  color: #e3f0f7;
  font-size: 14px;
}
.throttle-control input {
  width: 100%;
  height: 44px;
  margin: 0;
  accent-color: #89e3e7;
}
.cut-controls,
.flight-actions {
  display: flex;
  gap: 6px;
}
.flight-command {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.flight-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.flight-hud button {
  min-height: 44px;
  min-width: 44px;
  padding: 0 10px;
  border: 1px solid #486a7c;
  border-radius: 6px;
  background: #18394c;
  color: inherit;
  font: inherit;
  cursor: pointer;
  touch-action: none;
}
.flight-hud button[aria-pressed='true'] {
  background: #24596b;
  border-color: #89e3e7;
}
.flight-hud button:focus-visible,
.flight-hud input:focus-visible {
  outline: 2px solid #ffc976;
  outline-offset: 2px;
}
.flight-hud button:disabled {
  opacity: 0.45;
  cursor: default;
}
.flight-pad {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
.axis-pair {
  display: grid;
  grid-template-columns: 44px 44px;
  gap: 4px;
}
.axis-pair > span {
  grid-column: 1/-1;
  text-align: center;
  color: #bcd3dc;
  font-size: 12px;
}
.axis-pair button {
  font-size: 23px;
  padding: 0;
}
.flight-error {
  margin: 6px 0 0;
  color: #ffcb83;
}
.flight-budget {
  margin: 4px 0 0;
  color: #bcd3dc;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.flight-budget.low {
  color: #ffcb83;
}
@media (max-width: 600px) {
  .flight-hud {
    bottom: max(8px, env(safe-area-inset-bottom));
    padding: 8px;
    width: calc(100vw - 16px);
  }
  .flight-instruments {
    grid-template-columns: 138px minmax(75px, 1fr);
    gap: 6px 12px;
  }
  .attitude svg {
    width: 138px;
    height: 138px;
  }
  .flight-command {
    grid-column: 1/-1;
  }
  .flight-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    margin-bottom: 8px;
  }
  .flight-readout {
    gap: 4px;
  }
  .telemetry > span {
    font-size: 8px;
    letter-spacing: 0;
  }
  .telemetry strong {
    font-size: 16px;
  }
  .axis-pair {
    gap: 3px;
  }
}
@media (max-height: 540px) and (min-width: 601px) {
  .flight-target {
    max-width: 38%;
  }
  .flight-hud {
    width: min(820px, calc(100vw - 24px));
    padding: 6px 10px;
  }
  .flight-instruments {
    grid-template-columns: 110px 120px minmax(0, 1fr);
    gap: 12px;
  }
  .attitude svg {
    width: 110px;
    height: 110px;
  }
  .flight-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-start;
  }
  .flight-pad {
    position: static;
    justify-content: space-evenly;
  }
  .axis-pair > span {
    display: block;
  }
  .flight-command {
    gap: 6px;
  }
}
</style>
<style scoped>
.touch-flight .flight-pad {
  justify-content: flex-end;
}
.touch-flight .cut-controls {
  justify-content: flex-end;
}
.touch-flight .axis-pair {
  grid-template-columns: auto 44px 44px;
  align-items: center;
}
.touch-flight .axis-pair > span {
  grid-column: auto;
  padding-right: 4px;
}
@media (max-width: 600px) {
  .touch-flight .flight-instruments {
    grid-template-columns: 144px minmax(0, 1fr);
    grid-template-rows: 164px auto;
    gap: 6px 10px;
  }
  .touch-flight .attitude {
    grid-column: 1;
    grid-row: 1;
  }
  .touch-flight .attitude svg {
    width: 144px;
    height: 144px;
  }
  .touch-flight .flight-command {
    display: contents;
  }
  .touch-flight .flight-actions {
    grid-column: 1/-1;
    grid-row: 2;
    justify-content: flex-end;
    margin: 0;
    gap: 6px;
  }
  .touch-flight .flight-pad {
    grid-column: 2;
    grid-row: 1;
    align-self: end;
  }
  .touch-flight .throttle-control {
    grid-column: 2;
    grid-row: 1;
    align-self: start;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
  }
  .touch-flight .throttle-control label,
  .touch-flight .throttle-control input,
  .touch-flight .cut-controls {
    grid-column: 1/-1;
  }
}
@media (max-height: 540px) and (min-width: 601px) {
  .touch-flight .flight-instruments {
    grid-template-columns: 128px minmax(0, 1fr) 144px;
  }
  .touch-flight .attitude {
    grid-column: 1;
    grid-row: 1;
  }
  .touch-flight .flight-command {
    grid-column: 2;
    grid-row: 1;
  }
  .touch-flight .throttle-control {
    grid-column: 3;
    grid-row: 1;
  }
  .touch-flight .attitude svg {
    width: 128px;
    height: 128px;
  }
  .touch-flight .flight-pad {
    justify-content: flex-end;
  }
}
</style>

<template>
  <section
    class="orbital-map no_focus_game"
    role="dialog"
    aria-modal="true"
    aria-labelledby="atlas-title"
    @keydown.stop
    :data-view="mode"
    :data-arrival="arrival"
    :data-transitioning="transitioning"
    :style="{ '--atlas-fade-ms': `${fadeMs}ms` }"
  >
    <header class="atlas-header">
      <div>
        <span class="eyebrow">{{
          arrival ? 'PIONEER / MARS ORBIT' : 'TERRAFORM TOGETHER / NAVIGATION'
        }}</span>
        <h1 id="atlas-title">
          {{ arrival ? 'Choose your landing site' : 'Mars' }}
          <span v-if="!arrival">orbital atlas</span>
        </h1>
      </div>
      <div class="atlas-header-actions">
        <button
          v-if="starship.piloting && mode === 'planet'"
          :disabled="transitioning || preparingSurvey || transferring"
          @click="frameTrajectory"
        >
          Fit trajectory
        </button>
        <button
          v-if="!arrival"
          data-testid="atlas-return-player"
          :disabled="transitioning || preparingSurvey || transferring"
          @click="focusPlayer"
        >
          {{ starship.piloting ? 'Locate shuttle' : 'Locate player' }}
        </button>
        <button
          ref="closeButton"
          class="close-atlas"
          :aria-label="arrival ? 'Exit arrival to main menu' : 'Close atlas'"
          @click="close"
        >
          {{ arrival ? 'Exit mission' : 'Close' }} <kbd>M / Esc</kbd>
        </button>
      </div>
    </header>
    <div class="atlas-body">
      <main
        ref="viewport"
        class="atlas-viewport"
        @wheel.capture.prevent.stop="zoomWheel"
        @pointerdown.capture="zoomPointerDown"
        @pointermove.capture="zoomPointerMove"
        @pointerup.capture="zoomPointerEnd"
        @pointercancel.capture="zoomPointerEnd"
        @lostpointercapture="zoomCaptureLost"
      >
        <canvas
          @touchmove.capture.prevent
          @mousedown.prevent
          @contextmenu.prevent
          ref="planetCanvas"
          class="planet-canvas atlas-map-layer"
          :class="{
            'is-active': mode === 'planet' && !renderError,
            'is-backdrop': mode === 'surface' && rendererReady && !surfaceCovered,
          }"
          :aria-hidden="mode !== 'planet' || !!renderError"
          :tabindex="mode === 'planet' && !renderError ? 0 : -1"
          aria-label="Mars globe. Drag to orbit, scroll to zoom, click to select a destination."
        />
        <SurfaceSurvey
          v-if="surveyMounted"
          ref="surfaceSurvey"
          class="atlas-map-layer"
          :class="{ 'is-active': mode === 'surface' }"
          :aria-hidden="mode !== 'surface'"
          :inert="mode !== 'surface'"
          :active="mode === 'surface' || preparingSurvey"
          :zoom-out-enabled="!zoomNavigationLocked"
          external-zoom
          :entry-span="entrySpan"
          :globe-available="rendererReady"
          :projected-pick="projectedPick"
          :initial-span="entrySpan"
          :focus="surveyFocus"
          :selected="selected"
          :player="playerPoint"
          :waypoint="guidance.waypointsVisible ? navigation.waypoint : null"
          :landing-target="landingTarget"
          :landing-target-label="landingTargetLabel"
          :sites="sites"
          :entrances="entrances"
          :wrecks="wreckMarkers"
          :level="seaLevel"
          :water="water"
          :patches="patches"
          :structures="structures"
          @select="select"
          @height="setHeight"
          @ready="surveyReady = true"
          @zoomout="returnFromSurvey"
          @zoom="zoomFactor"
          @viewchange="surveyViewChanged"
        />
        <AtlasLandmarks
          v-if="!starship.piloting || mode === 'surface'"
          :read-frame="landmarkFrame"
          :anchors="landmarkAnchors"
        />
        <svg
          v-if="landingCallout && landingTarget && mode === 'planet' && !transitioning && !renderError"
          class="landing-callout"
          aria-hidden="true"
        >
          <g :transform="`translate(${landingCallout.x} ${landingCallout.y})`">
            <circle r="9" fill="none" stroke="currentColor" stroke-width="2" />
            <line
              :x1="landingCallout.dx / 4"
              :y1="landingCallout.dy / 4"
              :x2="landingCallout.dx"
              :y2="landingCallout.dy"
              stroke="currentColor"
              stroke-width="2"
            />
            <g :transform="`translate(${landingCallout.dx < 0 ? landingCallout.dx - 96 : landingCallout.dx} ${landingCallout.dy})`">
              <rect y="-12" width="96" height="24" rx="5" fill="#07231d" stroke="currentColor" />
              <path d="M14 -9 L17 -1 L22 4 L17 3 L16 7 H12 L11 3 L6 4 L11 -1 Z" fill="currentColor" />
              <text x="27" y="4" fill="currentColor">LANDING</text>
            </g>
          </g>
        </svg>
        <div v-if="mode === 'planet' && !renderError" class="planet-caption">
          <span class="eyebrow"
            >MARS / {{ water ? 'FUTURE SEA-LEVEL PREVIEW' : 'PLANETARY OVERVIEW' }}</span
          >
          <small v-if="!starship.piloting">Drag to orbit · Zoom to inspect · Click to select</small>
        </div>
        <div v-if="renderError" class="render-error" role="alert">
          {{ renderError }} <button @click="openSurvey">Open surface survey</button>
        </div>
      </main>
      <aside class="atlas-sidebar">
        <FlightPlan v-if="starship.piloting" :flight-plan="flightPlan" />
        <section v-if="selectedWreck" class="wreck-section" aria-label="Wrecked shuttles">
          <div class="wreck-controls">
            <label v-if="wrecks.length > 1" class="wreck-number">
              <span class="wreck-number-label">Wreck</span>
              <input
                type="number"
                aria-label="Wreck number"
                :value="wreckNumberDraft"
                min="1"
                :max="wrecks.length"
                @input="updateWreckDraft"
                @change="setWreckIndex"
              />
              <span>/ {{ wrecks.length }}</span>
            </label>
            <button
              :aria-label="`Locate wreck${wrecks.length > 1 ? ` · ${Math.round(selectedWreck.anchor.x)}, ${Math.round(selectedWreck.anchor.z)}` : ''} · ${selectedWreck.items.reduce((sum, item) => sum + item.quantity, 0)} items`"
              @click="locateWreck(selectedWreck.anchor)"
            >
              {{ wrecks.length > 1 ? 'Locate' : 'Locate wreck'
              }}<span v-if="wrecks.length > 1">
                · {{ Math.round(selectedWreck.anchor.x) }},
                {{ Math.round(selectedWreck.anchor.z) }}</span
              >
              · {{ selectedWreck.items.reduce((sum, item) => sum + item.quantity, 0) }} items
            </button>
          </div>
        </section>
        <p v-if="wreckLoading" class="help" role="status">Checking wreck locations…</p>
        <div v-if="wreckLoadError" class="notice" role="alert">
          {{ wreckLoadError }} <button @click="refreshWreckMarkers()">Retry</button>
        </div>
        <section>
          <div v-if="!arrival" class="section-label">DESTINATION</div>
          <template v-if="arrival">
            <IconSelect
              v-if="suggestions.length"
              label="Suggested landing region"
              :model-value="suggestedIndex"
              :options="suggestionOptions"
              @update:model-value="chooseSuggestion"
            />
            <h2 v-else>Custom coordinates</h2>
          </template>
          <h2 v-if="!arrival">{{ selectedSite?.name ?? 'Surface waypoint' }}</h2>
          <details v-if="!arrival" class="coordinate-entry">
            <summary aria-label="Edit destination coordinates">
              <span class="coords">
                {{ latitude }} · {{ longitude }}<br />PATCH {{ destinationChunk.x }}:{{
                  destinationChunk.z
                }}
                · {{ Math.round(selected.x) }}, {{ Math.round(selected.z) }}
              </span>
              <span>Edit</span>
            </summary>
            <div class="coordinate-fields">
              <label v-for="axis in axes" :key="axis">
                Map {{ axis.toUpperCase() }}
                <input
                  :aria-label="'Destination map ' + axis.toUpperCase()"
                  :aria-invalid="!!coordinateErrors[axis]"
                  type="number"
                  inputmode="decimal"
                  step="any"
                  min="0"
                  required
                  :value="coordinateDraft[axis] ?? displayCoordinate(axis)"
                  @input="draftCoordinate(axis, $event)"
                  @change="editCoordinate(axis)"
                  @keydown.enter.prevent="finishCoordinate"
                  @keydown.esc.prevent="restoreCoordinate(axis, $event)"
                />
              </label>
            </div>
          </details>
          <p v-else class="coords">
            {{ latitude }} · {{ longitude }}<br />PATCH {{ destinationChunk.x }}:{{
              destinationChunk.z
            }}
            · {{ Math.round(selected.x) }}, {{ Math.round(selected.z) }}
          </p>
          <small v-if="coordinateError" role="alert">{{ coordinateError }}</small>
          <p v-if="selectedSite?.estimated" class="notice">
            Legacy save: position estimated from the current world origin.
          </p>
          <div v-if="!arrival" class="destination-actions">
            <button :disabled="!!coordinateError" @click="openSurvey">Inspect surface ↗</button>
            <button
              v-if="!redirect"
              :class="{ 'primary-action': !starship.piloting }"
              :disabled="!!coordinateError || navigation.pending.waypoint || transferring || !!starship.routeCommandPending"
              @click="setWaypoint"
            >
              {{
                waypointTarget && navigation.pending.waypoint
                  ? 'Saving…'
                  : waypointSet
                    ? 'Waypoint saved ✓'
                    : 'Set waypoint'
              }}
            </button>
          </div>
          <small v-if="waypointTarget && navigation.errors.waypoint" role="alert">{{
            navigation.errors.waypoint
          }}</small>
          <template v-if="arrival">
            <div class="arrival-commit">
              <p class="risk" :class="risk" role="status">{{ riskText }}</p>
              <p class="help" v-if="height !== null">
                Elevation {{ height.toFixed(1) }} · {{ Math.abs(height - seaLevel).toFixed(1) }}
                {{ height >= seaLevel ? 'above' : 'below' }} planning water
              </p>
              <label v-if="risk !== 'highland'" class="toggle"
                ><input
                  type="checkbox"
                  v-model="acceptRisk"
                  @pointerdown="lockArrivalSelection"
                  @change="lockArrivalSelection"
                />{{
                  risk === 'unknown'
                    ? 'Land with unverified elevation'
                    : 'Accept future flood exposure'
                }}</label
              >
              <div class="arrival-actions">
                <button @click="openSurvey">Inspect surface ↗</button>
                <button
                  class="primary-action"
                  :disabled="transferring || (!acceptRisk && risk !== 'highland')"
                  @click="landHere"
                >
                  Land here
                </button>
              </div>
            </div>
            <p class="help">Arrival reserve: {{ Math.round(INITIAL_SHIP_PROPELLANT_FRACTION * 100) }}% · Refuel with methane + oxygen.</p>
            <p v-if="starship.error || transferError" class="notice" role="alert">
              {{ starship.error || transferError }}
            </p>
          </template>
        </section>
        <section v-if="!arrival" class="prototype-section" aria-label="Pioneer destination">
          <p class="help">{{ starship.status }} · Fuel {{ routePercent(starship.fuel) }}</p>
          <p v-if="landingTarget" ref="landingContact" class="landing-contact" data-testid="ship-target">
            ▴ Landing · {{ landingTargetLabel }} · X {{ landingTarget.x.toFixed(1) }} /
            Z {{ landingTarget.z.toFixed(1) }}
          </p>
          <p
            v-if="starship.routeCommandPending && (!starship.piloting || flightPlan.forecast.value !== 'pending-route')"
            role="status"
          >
            {{ starship.activeRoutePlan ? 'Redirecting…' : 'Planning flight…' }}
            X {{ starship.routeCommandPending.x.toFixed(1) }} /
            Z {{ starship.routeCommandPending.z.toFixed(1) }}
          </p>
          <template v-else-if="showDestinationFlight">
            <p v-if="rejectedSelection && routeBlocker !== starship.error" class="notice" role="status">
              Last attempt · {{ starship.error }}
            </p>
            <p v-if="previewingLanding" role="status">Surveying landing ground…</p>
            <p v-else-if="routeBlocker" class="notice" role="status">{{ routeBlocker }}</p>
            <template v-else-if="selectedRoute?.feasible && selectedDraft">
              <p class="coords">
                {{ alternateLanding ? 'Proposed' : '' }}
                {{ selectedDraft.landingTargetKind === 'pad' ? 'Landing pad' : 'Supported ground' }}
                <template v-if="alternateLanding">
                  · X {{ selectedDraft.landingTarget.x.toFixed(1) }} / Z {{ selectedDraft.landingTarget.z.toFixed(1) }}
                </template>
                · {{ selectedDraft.landingTargetSlope.toFixed(1) }}° slope
              </p>
              <p v-if="estimateAtSelection" class="help">Estimate at selection · Rechecked on command</p>
              <dl class="route-values">
                <div>
                  <dt>Time to approach</dt>
                  <dd>{{ routeDuration(selectedRoute.travelSeconds) }}</dd>
                </div>
                <div>
                  <dt>Burn fuel</dt>
                  <dd>{{ routePercent(selectedRoute.fuelRequired) }}</dd>
                </div>
                <div>
                  <dt>Landing reserve</dt>
                  <dd>{{ routePercent(selectedRoute.landingReserve) }}</dd>
                </div>
                <div>
                  <dt>Required with margin</dt>
                  <dd>{{ routePercent(flightQuote) }}</dd>
                </div>
              </dl>
            </template>
            <p class="risk" :class="risk" role="status">{{ riskText }}</p>
            <label v-if="risk !== 'highland'" class="toggle"
              ><input type="checkbox" v-model="acceptRisk" />
              {{
                risk === 'unknown'
                  ? 'Proceed with unverified elevation'
                  : 'Accept future flood exposure'
              }}</label
            >
            <button
              v-if="redirect"
              class="plan-redirect primary-action"
              :aria-label="navigation.pending.waypoint ? 'Saving…' : 'Set & redirect'"
              :aria-describedby="commandLandingQuote ? 'pioneer-command-quote' : undefined"
              :disabled="flightBlocked"
              @click="setWaypoint"
            >
              {{ navigation.pending.waypoint ? 'Saving…' : 'Set & redirect' }}
              <small v-if="commandLandingQuote" id="pioneer-command-quote" class="command-quote" data-testid="command-destination">{{ commandLandingQuote }}</small>
            </button>
            <button
              v-else
              class="transfer-action"
              :aria-label="transferring ? 'Engaging autopilot…' : 'Fly shuttle to destination'"
              :aria-describedby="commandLandingQuote ? 'pioneer-command-quote' : undefined"
              :disabled="flightBlocked"
              @click="transfer"
            >
              {{ transferring ? 'Engaging autopilot…' : 'Fly shuttle to destination' }}
              <small v-if="commandLandingQuote" id="pioneer-command-quote" class="command-quote" data-testid="command-destination">{{ commandLandingQuote }}</small>
            </button>
          </template>
          <p v-if="transferError || (!starship.piloting && starship.error)" class="notice" role="alert">
            {{ transferError || starship.error }}
          </p>
          <details
            v-if="!starship.routeCommandPending && showDestinationFlight && selectedRoute?.feasible && selectedRoute.burns.length"
            class="route-burns"
          >
            <summary>Planned burns ({{ selectedRoute.burns.length }})</summary>
            <p>After approach · {{ routePercent(Math.max(0, selectedRoute.fuelAfter)) }}</p>
            <ol>
              <li v-for="(burn, index) in selectedRoute.burns" :key="index">
                {{ flightRoutePhaseLabel(burn.phase, selectedRoute) }} · {{ routeDuration(burn.startSeconds) }}–{{
                  routeDuration(burn.endSeconds)
                }}
                · {{ routePercent(burn.fuelRequired) }}
              </li>
            </ol>
          </details>
          <p v-if="!starship.piloting && !starship.autonomousFlight && !starship.landingCheckpointPending" class="help">
            <template v-if="summonUnavailable">No safe summon route. Check fuel and clear ground.</template>
            <template v-else>Summon · {{ routePercent(summonQuote) }} fuel required</template>
          </p>
          <button
            v-if="!starship.piloting"
            class="summon-action"
            :disabled="starship.busy || !!starship.routeCommandPending || summonBlocked"
            @click="summonShip"
          >
            {{
              starship.landingCheckpointPending
                ? 'Retry landing save'
                : starship.autonomousFlight
                  ? 'Redirect ship to me'
                  : 'Summon ship to me'
            }}
          </button>
        </section>
        <section>
          <details class="water-settings">
            <summary>Planning water · {{ seaLevel }} / 512</summary>
            <label class="toggle" v-if="mode === 'planet'"
              ><input type="checkbox" v-model="relief" /> 3D elevation
              <small>exaggerated relief</small></label
            >
            <label class="toggle"
              ><input type="checkbox" v-model="water" /> Show potential inundation</label
            >
            <label class="water-label" for="future-water"
              >Planning level <strong>{{ seaLevel }} / 512</strong></label
            >
            <input
              id="future-water"
              type="range"
              min="0"
              max="512"
              step="1"
              :value="seaLevel"
              @input="previewWater"
              @change="commitWater"
              @pointercancel="cancelWater"
            />
            <small v-if="navigation.pending.water" role="status">Saving…</small>
            <small v-else-if="navigation.errors.water" role="alert">{{
              navigation.errors.water
            }}</small>
            <p class="help">Hypothetical sea level in terrain units.</p>
            <p v-if="!arrival && height !== null" class="help">
              Ground {{ height.toFixed(1) }} · Clearance {{ (height - seaLevel).toFixed(1) }} units
              ·
              {{ heightSource }}
            </p>
          </details>
        </section>
        <section v-if="!arrival">
          <div class="section-label">
            YOUR SURFACE NETWORK <span>{{ sites.length }}</span>
          </div>
          <label class="toggle"
            ><input type="checkbox" v-model="structures" /> Structures &amp; footprints</label
          >
          <label class="toggle"
            ><input type="checkbox" v-model="patches" /> Terraform patches</label
          >
          <label class="toggle"
            ><input type="checkbox" v-model="snap" /> Snap globe selection to structures</label
          >
          <div class="site-list" aria-label="Built structures">
            <button
              v-for="site in sites"
              :key="site.id"
              :aria-pressed="site.id === selectedSiteId"
              @click="chooseSite(site)"
            >
              <span>◇ {{ site.name }}</span
              ><small>{{
                site.estimated
                  ? 'ESTIMATED'
                  : `PATCH ${chunkAt(site.position).x}:${chunkAt(site.position).z}`
              }}</small>
            </button>
            <p v-if="!sites.length" class="help">
              Your saved structures will appear here. Select one to snap to its location.
            </p>
          </div>
          <div class="destination-actions" v-if="sites.length">
            <button @click="cycleSite(-1)">← Previous</button
            ><button @click="cycleSite(1)">Next structure →</button>
          </div>
        </section>
      </aside>
    </div>
    <footer v-if="!arrival && mode === 'planet'" class="atlas-footer">
      <span v-if="starship.piloting"
        ><i class="cyan"></i> Coast
        <template v-if="forecastLabel"><i class="amber"></i> {{ forecastLabel }}</template>
        <i class="white"></i> Ship · Ap / Pe
        <b v-if="landingTarget" class="landing-contact">▴ Landing · {{ landingTargetLabel }}</b></span
      >
      <span v-else
        ><i class="cyan"></i> Structures <i class="white"></i> Active body
        <i class="green"></i> Moss patches <i class="amber"></i> Destination
        <b v-if="landingTarget" class="landing-contact">▴ Landing · {{ landingTargetLabel }}</b></span
      ><span v-if="!starship.piloting" class="atlas-footer-help">Select a place, then inspect or fly</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import IconSelect, { type IconSelectValue } from './IconSelect.vue';
import { confirmArrivalLanding } from '@/services/ArrivalSequence';
import { shoreLandingCandidates, type LandingCandidate } from '@/models/navigation/LandingSites';
import { getLiveMapTileAdapter } from '@/models/navigation/LiveMapTileAdapter';
const props = withDefaults(defineProps<{ arrival?: boolean }>(), { arrival: false });
const arrival = computed(() => props.arrival);

import { useStarshipStore } from '@/stores/starshipStore';
import { useNotificationStore } from '@/stores/notificationStore';
import { getPersonalStarship, type LandingPreview } from '@/services/PersonalStarship';
import { flightQuoteIsCurrent, flightRouteBlocker, flightRoutePhaseLabel } from '@/models/starship/FlightRouteFeedback';
const starship = useStarshipStore();
async function summonShip(): Promise<void> {
  const ship = getPersonalStarship();
  if (!ship) {
    transferError.value = 'Shuttle is still preparing. Try again shortly.';
    return;
  }
  close();
  const success = await ship.summon();
  if (ship.current() && !success)
    useNotificationStore().notify(
      'info',
      'Shuttle unavailable',
      starship.error || 'Reopen the atlas to retry.'
    );
}

import { acceptsShortcut, gameplayCode } from '@/models/playerSelf/GameplayKeyboard';
import performanceService from '@/services/PerformanceService';
import { computed, toRaw, ref, shallowRef, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import PlanetRenderer, { type LandingCallout } from '@/models/navigation/PlanetRenderer';
import { latitudeScale, type AtlasView } from '@/models/navigation/AtlasViewScale';
import { AtlasZoomInput } from '@/models/navigation/AtlasZoomInput';
import {
  chunkAt,
  clampPoint,
  floodRisk,
  resolveStructurePosition,
  type MapPoint,
} from '@/models/navigation/AtlasCoordinates';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { period } from '@/models/biology/ForestGrid';
import { useTerrainStore } from '@/stores/terrainStore';
import { useAppStore } from '@/stores/appStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import type { PioneerWreck } from '@/models/starship/WreckInventory';
import { INITIAL_SHIP_PROPELLANT_FRACTION } from '@/models/starship/ShipState';
import { PIONEER_WRECKS_CHANGED, PIONEER_WRECKS_LOADED } from '@/models/starship/WreckEvents';
import { gameSaves, saveClientGeneration, SAVE_CLIENT_CHANGING } from '@/services/GameSaves';
import WorldManager from '@/models/terrain/WorldManager';
import SharedPlayerState from '@/models/playerOnline/SharedPlayerState';
import { localPositionToPlanet, planetVectorToAddress } from '@/models/starship/PlanetFlight';
import { entranceMarkers } from '@/models/navigation/EntranceMarkers';
import { mapStructureFootprint } from '@/models/navigation/MapStructureGeometry';
import { getMapRuntimeFrame } from '@/models/navigation/MapRuntimeFrame';
import SurfaceSurvey from './SurfaceSurvey.vue';
import AtlasLandmarks from './AtlasLandmarks.vue';
import type { MarsAnnotationFrame } from '@/models/navigation/MarsLandmarkProjection';
import { toGeographicDegrees } from '@/models/terrain/PlanetTopology';
import FlightPlan from './FlightPlan.vue';
import { usePioneerFlightPlan } from './usePioneerFlightPlan';
import { flightDuration as routeDuration, flightPercent as routePercent } from './flightFormat';

const app = useAppStore();
const buildings = useBuildingStore();
const terrain = useTerrainStore();
const production = useProductionStore();
const vegetation = computed(() =>
  Math.floor((production.data.biology?.forest?.time ?? -1) / period)
);
const navigation = useNavigationStore();
const guidance = useGuidanceStore();
const wrecks = ref<PioneerWreck[]>([]);
const wreckLoadError = ref('');
const wreckLoading = ref(false);
const wreckIndex = ref(0);
const wreckNumberDraft = ref('1');
const selectedWreck = computed(() => wrecks.value[wreckIndex.value]);
const visibleWrecks = computed(() => (selectedWreck.value ? [selectedWreck.value] : []));
const wreckMarkers = computed(() =>
  visibleWrecks.value.map((wreck) => ({ id: wreck.id, point: wreck.anchor }))
);
function updateWreckDraft(event: Event): void {
  wreckNumberDraft.value = (event.target as HTMLInputElement).value;
}
function setWreckIndex(event: Event): void {
  const value = Number((event.target as HTMLInputElement).value);
  wreckIndex.value = Math.max(
    0,
    Math.min(wrecks.value.length - 1, Number.isFinite(value) ? Math.floor(value) - 1 : 0)
  );
  wreckNumberDraft.value = String(wreckIndex.value + 1);
  (event.target as HTMLInputElement).value = wreckNumberDraft.value;
}
const origin = WorldManager.getGlobalPlayerPosition();
function currentPlayerPoint(): MapPoint {
  if (
    starship.piloting &&
    starship.flight &&
    starship.flightEnvironment &&
    starship.flightGeographicAnchor
  ) {
    return clampPoint(
      planetVectorToAddress(
        localPositionToPlanet(starship.flight.position, starship.flightEnvironment),
        starship.flightGeographicAnchor,
        starship.flightEnvironment.planet
      )
    );
  }
  return clampPoint(
    SharedPlayerState.getInstance().getVirtualPosition() ?? WorldManager.getGlobalPlayerPosition()
  );
}
const playerPoint = ref<MapPoint>(currentPlayerPoint());
const entrances = ref<{ id: string; point: MapPoint; label: string }[]>([]);
// A past flight leaves a retry destination behind. Only an actual boarding
// command takes priority over a newer saved pin.
const selected = ref<MapPoint>(
  clampPoint(
    (starship.boarding ? starship.pendingDestination : null) ??
      navigation.waypoint ?? starship.pendingDestination ?? playerPoint.value
  )
);
let playerUpdate: ReturnType<typeof setInterval> | null = null;
const surveyFocus = ref<MapPoint>({ ...selected.value });
const selectedSiteId = ref<string | null>(null);
const mode = ref<'planet' | 'surface'>('planet');
const surveyMounted = ref(false);
const rendererReady = ref(false);
const landingCallout = shallowRef<LandingCallout | null>(null);
const surfaceCovered = ref(false);
let backdropTimer: ReturnType<typeof setTimeout> | null = null;
const entrySpan = ref(768);
const preparingSurvey = ref(false);
const surveyReady = ref(false);
const surfaceSurvey = ref<InstanceType<typeof SurfaceSurvey>>();
const landmarkAnchors = computed(() => [
  selected.value,
  playerPoint.value,
  ...(guidance.waypointsVisible && navigation.waypoint ? [navigation.waypoint] : []),
  ...(landingTarget.value ? [landingTarget.value] : []),
  ...(structures.value ? sites.value.slice(0, 48).map((site) => site.position) : []),
  ...(structures.value ? entrances.value.slice(0, 24).map((door) => door.point) : []),
  ...visibleWrecks.value.map((wreck) => wreck.anchor),
]);
function landmarkFrame(): MarsAnnotationFrame | null {
  const opacity = transitioning.value || preparingSurvey.value ? 0 : 1;
  if (mode.value === 'surface' && (surfaceCovered.value || !rendererReady.value)) {
    const survey = surfaceSurvey.value;
    if (!survey) return null;
    const center = survey.getViewCenter();
    return {
      kind: 'surface',
      center,
      span: survey.getSpan(),
      latitudeScale: latitudeScale(center),
      opacity,
    };
  }
  if (!rendererReady.value) return null;
  const globe = renderer?.getAnnotationFrame?.();
  return globe ? { kind: 'globe', globe, opacity } : null;
}
const viewport = ref<HTMLElement>();
const zoomPointers = new Map<number, { x: number; y: number }>();
let pinching = false;
let pinchDistance = 0;
let pendingZoomReturn = false;
function currentZoomView(): AtlasView {
  if ((mode.value === 'surface' || preparingSurvey.value) && surfaceSurvey.value)
    return { point: surfaceSurvey.value.getViewCenter(), span: surfaceSurvey.value.getSpan() };
  return renderer?.getGroundView() ?? { point: selected.value, span: entrySpan.value };
}
function reconcileZoom(): void {
  if (!renderer || mode.value !== 'surface' || transitioning.value || zoomNavigationLocked.value)
    return;
  const view = currentZoomView();
  if (pendingZoomReturn && view.span >= 960) openPlanet(view.point, view.span, true);
}
function applyZoomSpan(span: number): void {
  const previous = currentZoomView().span;
  if (span > previous) pendingZoomReturn = span >= 960;
  else if (span < previous) pendingZoomReturn = false;
  renderer?.setZoomSpan(span);
  if (mode.value === 'surface' || preparingSurvey.value) surfaceSurvey.value?.setViewSpan(span);
  reconcileZoom();
}
const zoomInput = new AtlasZoomInput({
  readSpan: () => currentZoomView().span,
  applySpan: applyZoomSpan,
  limits: () => ({
    min: Math.max(16 * latitudeScale(currentZoomView().point), renderer?.getMinimumSpan() ?? 0),
    max: renderer?.getMaximumSpan() ?? 100000,
  }),
});
function zoomWheel(event: WheelEvent): void {
  zoomInput.wheel(event.deltaY, event.deltaMode, viewport.value?.clientHeight ?? 1);
}
function zoomFactor(factor: number): void {
  zoomInput.pinch(factor);
}
function zoomPointerDown(event: PointerEvent): void {
  if (event.pointerType !== 'touch') return;
  zoomPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (zoomPointers.size < 2) return;
  event.preventDefault();
  event.stopPropagation();
  zoomInput.cancel();
  renderer?.cancelOrbitGesture();
  surfaceSurvey.value?.cancelGesture();
  pinching = true;
  pinchDistance = zoomPointerDistance();
  for (const id of zoomPointers.keys()) viewport.value?.setPointerCapture(id);
}
function zoomPointerDistance(): number {
  const [a, b] = [...zoomPointers.values()];
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
}
function zoomPointerMove(event: PointerEvent): void {
  if (!zoomPointers.has(event.pointerId)) return;
  zoomPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (!pinching) return;
  event.preventDefault();
  event.stopPropagation();
  const distance = zoomPointerDistance();
  if (distance > 0 && pinchDistance > 0) zoomInput.pinch(pinchDistance / distance);
  pinchDistance = distance;
}
function zoomPointerEnd(event: PointerEvent): void {
  if (!zoomPointers.delete(event.pointerId)) return;
  if (pinching) {
    event.preventDefault();
    event.stopPropagation();
  }
  pinchDistance = zoomPointerDistance();
  if (!zoomPointers.size) pinching = false;
}
function zoomCaptureLost(event: PointerEvent): void {
  if (event.target === viewport.value) zoomPointerEnd(event);
}
const fadeMs = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ? 0 : 420;
const transitioning = ref(false);
let transitionTarget: 'planet' | 'surface' | null = null;
let transitionSerial = 0;
let transitionTimer: ReturnType<typeof setTimeout> | null = null;
let transitionFrame: number | null = null;
let preloadTimer: ReturnType<typeof setTimeout> | null = null;
let releasePreload: (() => void) | null = null;
const zoomNavigationLocked = ref(false);
let zoomLockTimer: ReturnType<typeof setTimeout> | null = null;
// Native range input previews continuously. Change commits once per gesture
// (or keyboard step). The store rolls back a rejected write.
const waterDraft = ref<number | null>(null);
const seaLevel = computed(() => waterDraft.value ?? navigation.planningWaterLevel);
function previewWater(event: Event) {
  waterDraft.value = (event.target as HTMLInputElement).valueAsNumber;
}
function commitWater() {
  const level = waterDraft.value;
  waterDraft.value = null;
  if (level !== null && level !== navigation.planningWaterLevel) void navigation.setWaterLevel(level);
}
function cancelWater(event: Event) {
  waterDraft.value = null;
  (event.target as HTMLInputElement).valueAsNumber = navigation.planningWaterLevel;
}
const water = ref(props.arrival);
const relief = ref(props.arrival);
const suggestions = ref<LandingCandidate[]>([]);
const suggestionChosen = ref(false);
const suggestedIndex = computed(() => {
  if (!suggestionChosen.value) return 'custom';
  const index = suggestions.value.findIndex((site) => matchesSelection(site.point));
  return index < 0 ? 'custom' : index;
});
const suggestionOptions = computed(() => [
  { value: 'custom', label: 'Custom coordinates', icon: 'pin' as const },
  ...suggestions.value.map((site, i) => ({
    value: i,
    label: site.name,
    description: `${site.margin.toFixed(0)} above planning water`,
    icon: 'pin' as const,
  })),
]);
const suggestionRequest = new AbortController();
let suggestionVersion = 0;
async function refreshSuggestions(): Promise<void> {
  if (!props.arrival) return;
  const version = ++suggestionVersion;
  try {
    const tile = await getLiveMapTileAdapter().overview(
      { width: 288, height: 144, paint: false },
      suggestionRequest.signal
    );
    if (disposed || version !== suggestionVersion) return;
    suggestions.value = shoreLandingCandidates(tile, seaLevel.value);
    if (suggestedIndex.value === 'custom' && suggestions.value.length && !selectionTouched)
      chooseSuggestion(0);
  } catch {
    /* Free map selection remains available if the overview is unavailable. */
  }
}
let selectionTouched = false;
function lockArrivalSelection(): void {
  selectionTouched = true;
}
function chooseSuggestion(value: IconSelectValue): void {
  const site = suggestions.value[Number(value)];
  if (value === 'custom' || !site) {
    suggestionChosen.value = false;
    lockArrivalSelection();
    return;
  }
  select(site.point, undefined, true);
  suggestionChosen.value = true;
  height.value = site.elevation;
  heightSource.value = 'orbital overview';
  renderer?.focus(site.point);
}
async function sampleSelectedHeight(): Promise<void> {
  const point = { ...selected.value };
  try {
    const tile = await getLiveMapTileAdapter().overview(
      { width: 288, height: 144, paint: false },
      suggestionRequest.signal
    );
    if (
      disposed ||
      selected.value.x !== point.x ||
      selected.value.z !== point.z ||
      height.value !== null
    )
      return;
    const col = Math.min(
      tile.width - 1,
      Math.floor((point.x / WorldManager.WORLD_WIDTH) * tile.width)
    );
    const row = Math.min(
      tile.height - 1,
      Math.floor((point.z / WorldManager.WORLD_HEIGHT) * tile.height)
    );
    const h = tile.heights[row * tile.width + col];
    if (Number.isFinite(h)) {
      height.value = h;
      heightSource.value = 'orbital overview';
    }
  } catch {
    /* Unknown elevation requires explicit acceptance. */
  }
}
function landHere(): void {
  if (transferring.value || (!acceptRisk.value && risk.value !== 'highland')) return;
  transferring.value = true;
  starship.pendingDestination = { ...selected.value };
  confirmArrivalLanding(selected.value);
}
const summonQuote = computed(() => {
  playerPoint.value;
  return getPersonalStarship()?.quote() ?? Infinity;
});
const summonUnavailable = computed(() => !Number.isFinite(summonQuote.value) || summonQuote.value === 2);
const summonBlocked = computed(() =>
  !starship.landingCheckpointPending && !starship.autonomousFlight &&
  (summonUnavailable.value || summonQuote.value > starship.fuel)
);
function matchesSelection(point: MapPoint) {
  return Math.abs(point.x - selected.value.x) < 0.0001 && Math.abs(point.z - selected.value.z) < 0.0001;
}
const previewingLanding = ref(false);
const draft = shallowRef<LandingPreview | null>(null);
const draftFailure = ref('');
const selectedDraft = computed(() =>
  draft.value && matchesSelection(draft.value.routePlan.requestedWaypoint) ? draft.value : null
);
const selectedRoute = computed(() => selectedDraft.value?.routePlan ?? null);
const flightPlan = usePioneerFlightPlan(selectedDraft);
const rejectedSelection = computed(() => {
  const rejected = flightPlan.rejectedWaypoint.value;
  return starship.piloting && rejected && navigation.waypoint &&
    matchesSelection(navigation.waypoint) && matchesSelection(rejected);
});
// Resume a rejected saved command at open or when its pending survey ends.
// A passive draft or a later maneuver selection cannot retrigger this watch.
watch(
  () => starship.routeCommandPending,
  (pending, previous) => {
    if (!pending && (!previous || matchesSelection(previous)) && rejectedSelection.value)
      flightPlan.selectDestination();
  },
  { immediate: true }
);
const estimateAtSelection = computed(() => {
  const preview = selectedDraft.value;
  const now = flightPlan.snapshot.value;
  return starship.piloting && preview && now &&
    !flightQuoteIsCurrent(preview.routePlan, preview.routeGeographicAnchor, now.state, now.anchor);
});
watch(flightPlan.trajectory, (data) => renderer?.setFlightTrajectory?.(data));
const forecastLabel = computed(() => {
  if (!flightPlan.trajectory.value?.planned?.length) return '';
  switch (flightPlan.forecast.value) {
    case 'waypoint': return estimateAtSelection.value ? 'Waypoint at selection' : 'Waypoint preview';
    case 'active-route': return 'Active route';
    case 'maneuver': return starship.maneuver ? 'Active maneuver' : 'Selected maneuver';
    default: return '';
  }
});
// A maneuver changes the amber forecast, not the saved ground contact.
// Only the committed survey for this exact pin can supply its green marker.
const savedLanding = computed(() => {
  const saved = navigation.waypoint;
  const request = starship.routePlan?.requestedWaypoint;
  return saved && request && saved.x === request.x && saved.z === request.z
    ? starship.landingTarget
    : null;
});
const landingTarget = computed(() =>
  starship.commandedLandingTarget ?? savedLanding.value ??
  (!starship.routeCommandPending && showDestinationFlight.value
    ? selectedDraft.value?.landingTarget ?? null
    : null)
);
const landingTargetLabel = computed(() =>
  starship.commandedLandingTarget ? 'Active target' : savedLanding.value ? 'Saved target' : 'Proposed target'
);
const landingContact = ref<HTMLElement>();
watch(
  () => {
    const target = starship.commandedLandingTarget;
    return target ? `${target.x.toFixed(1)}:${target.z.toFixed(1)}` : null;
  },
  (target) => {
    if (target && app.mapOpen) landingContact.value?.scrollIntoView?.({ block: 'nearest' });
  },
  { flush: 'post' }
);
const alternateLanding = computed(() =>
  !!starship.commandedLandingTarget || (!!savedLanding.value && !waypointSet.value)
);
const redirect = computed(() =>
  starship.piloting && !!flightPlan.activeRoute.value && !followingSelection.value &&
  (!waypointSet.value || (waypointTarget.value && navigation.pending.waypoint))
);
const followingSelection = computed(() =>
  starship.piloting && !!flightPlan.activeRoute.value && matchesSelection(flightPlan.activeRoute.value.requestedWaypoint)
);
// The maneuver picker owns the action until the pilot selects a destination.
// Live waypoint guidance can still quote an alternate redirect.
const showDestinationFlight = computed(() =>
  !followingSelection.value &&
  (!starship.piloting || flightPlan.forecast.value === 'waypoint' || !!flightPlan.activeRoute.value)
);
const flightQuote = computed(() =>
  selectedRoute.value
    ? selectedRoute.value.fuelRequired +
      selectedRoute.value.landingReserve +
      selectedRoute.value.options.fuelUncertainty
    : Infinity
);
const commandLandingQuote = computed(() => {
  const target = selectedDraft.value?.landingTarget;
  if (!selectedRoute.value?.feasible || !target) return '';
  return `${alternateLanding.value ? 'Proposed landing' : 'Landing'} · X ${target.x.toFixed(1)} / Z ${target.z.toFixed(1)} · ${routePercent(flightQuote.value)} required`;
});
const routeBlocker = computed(() => {
  if (previewingLanding.value) return '';
  const route = selectedRoute.value;
  if (route && !route.feasible) return flightRouteBlocker(route.abortReason);
  if (!route) return draftFailure.value || 'No safe route available. Choose another site.';
  if (flightQuote.value > starship.fuel)
    return `Need ${routePercent(flightQuote.value)} including reserve. Refuel or choose a closer site.`;
  return '';
});
const flightBlocked = computed(() =>
  !showDestinationFlight.value || !!coordinateError.value || starship.busy ||
  !!starship.routeCommandPending || transferring.value ||
  navigation.pending.waypoint || previewingLanding.value || !!routeBlocker.value ||
  (!starship.piloting && (!starship.nearby || !starship.landed)) ||
  (!acceptRisk.value && risk.value !== 'highland')
);
let draftSurvey: AbortController | undefined;
async function previewLanding(): Promise<void> {
  if (props.arrival || disposed) return;
  draftSurvey?.abort();
  draft.value = null;
  draftFailure.value = '';
  const service = getPersonalStarship();
  if (!service) {
    previewingLanding.value = false;
    return;
  }
  const request = new AbortController();
  draftSurvey = request;
  previewingLanding.value = true;
  try {
    const result = await service.previewLandingDraft({ ...selected.value }, request.signal);
    if (!request.signal.aborted && service.current()) draft.value = result;
  } catch (error) {
    if (!request.signal.aborted && service.current())
      draftFailure.value = error instanceof Error
        ? error.message
        : 'Landing survey interrupted. Choose a destination to retry.';
  } finally {
    if (request === draftSurvey) {
      draftSurvey = undefined;
      previewingLanding.value = false;
    }
  }
}
const patches = ref(true);
const structures = ref(true);
const snap = ref(true);
const height = ref<number | null>(null);
const heightSource = ref('unavailable');
const acceptRisk = ref(false);
const transferring = ref(false);
const transferError = ref('');
const renderError = ref('');
const planetCanvas = ref<HTMLCanvasElement>();
const closeButton = ref<HTMLButtonElement>();
let renderer: PlanetRenderer | null = null;
let disposed = false;
const previousFocus = document.activeElement as HTMLElement | null;
const sites = computed(() =>
  buildings.placedBuildings.map((building) => {
    const blueprint = buildings.availableBlueprints.find((bp) => bp.id === building.blueprintId);
    const q = building.rotation;
    return {
      id: building.id,
      name: blueprint?.name ?? building.blueprintId,
      position: clampPoint(resolveStructurePosition(building, origin)),
      radius: blueprint?.footprintRadius ?? 2.2,
      footprint: mapStructureFootprint(
        clampPoint(resolveStructurePosition(building, origin)),
        building.foundationFootprint ?? blueprint?.foundationFootprint,
        blueprint?.footprintRadius ?? 2.2,
        building.rotation,
        getMapRuntimeFrame().chart
      ),
      yaw: Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x)),
      estimated: !building.globalPosition,
    };
  })
);
const selectedSite = computed(() => sites.value.find((site) => site.id === selectedSiteId.value));
const destinationChunk = computed(() => chunkAt(selected.value));
const latitude = computed(() => {
  const lat = toGeographicDegrees(selected.value).latitude;
  return `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}`;
});
const longitude = computed(() => {
  const lon = toGeographicDegrees(selected.value).longitude;
  return `${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;
});
const waypointTarget = computed(
  () =>
    navigation.waypointTarget?.x === selected.value.x &&
    navigation.waypointTarget?.z === selected.value.z
);
const waypointSet = computed(
  () => navigation.waypoint?.x === selected.value.x && navigation.waypoint?.z === selected.value.z
);
const risk = computed(() => floodRisk(height.value, seaLevel.value));
// Consent applies to the risk the player actually acknowledged.
watch(
  risk,
  () => {
    acceptRisk.value = false;
  },
  { flush: 'sync' }
);
const riskText = computed(
  () =>
    ({
      unknown: 'Elevation unverified · inspect the surface before planning a base.',
      lowland: 'Below planning water level · future flood exposure.',
      shore: 'Near planning shoreline · choose higher ground for a lasting base.',
      highland: 'Above planning water level · assess slope and resources before landing.',
    })[risk.value]
);
function close(): void {
  if (props.arrival) {
    app.goToMainPage();
    return;
  }
  app.setMapOpen(false);
}
function select(point: MapPoint, siteId?: string, exact = false): void {
  if (!exact) resetCoordinates();
  selectionTouched = true;
  suggestionChosen.value = false;
  let chosen = siteId ? sites.value.find((site) => site.id === siteId) : undefined;
  if (!exact && !chosen && snap.value && structures.value && mode.value === 'planet') {
    // A quarter chunk is close enough to snap at planet scale; seam-aware distance.
    let best = 32;
    for (const site of sites.value) {
      const rawDx = Math.abs(site.position.x - point.x);
      const distance = Math.hypot(
        Math.min(rawDx, WorldManager.WORLD_WIDTH - rawDx),
        site.position.z - point.z
      );
      if (distance < best) {
        best = distance;
        chosen = site;
      }
    }
  }
  selected.value = clampPoint(chosen?.position ?? point);
  selectedSiteId.value = chosen?.id ?? null;
  height.value = null;
  acceptRisk.value = false;
  transferError.value = '';
  renderer?.setDestination(selected.value);
  if (props.arrival) void sampleSelectedHeight();
}
const axes = ['x', 'z'] as const;
type Axis = (typeof axes)[number];
const coordinateDraft = ref<Partial<Record<Axis, string>>>({});
const coordinateErrors = computed(() => {
  const errors: Partial<Record<Axis, string>> = {};
  for (const axis of axes) {
    const raw = coordinateDraft.value[axis];
    if (raw === undefined) continue;
    const limit = axis === 'x' ? WorldManager.WORLD_WIDTH : WorldManager.WORLD_HEIGHT;
    const n = Number(raw);
    if (!raw || !Number.isFinite(n) || n < 0 || n >= limit)
      errors[axis] = `Enter Map ${axis.toUpperCase()} from 0 to below ${limit}.`;
  }
  return errors;
});
const coordinateError = computed(() => coordinateErrors.value.x || coordinateErrors.value.z);
// The player pose and globe projection carry long floating-point tails.
// Keep the selected point intact and echo exact user input while editing.
const entered = ref<Partial<Record<Axis, string>>>({});
function resetCoordinates() {
  coordinateDraft.value = {};
  entered.value = {};
}
function displayCoordinate(axis: Axis): string {
  const value = selected.value[axis];
  // Longitude wrapping can leave a tiny binary remainder on saved waypoints.
  // Only format the readout. Never round the selected or stored coordinates.
  return entered.value[axis] ?? String(Number(value.toFixed(waypointSet.value ? 10 : 4)));
}
function draftCoordinate(axis: Axis, event: Event) {
  coordinateDraft.value[axis] = (event.target as HTMLInputElement).value;
}
function restoreCoordinate(axis: Axis, event: Event) {
  delete coordinateDraft.value[axis];
  const input = event.target as HTMLInputElement;
  input.value = displayCoordinate(axis);
  input.blur();
}
function finishCoordinate(event: KeyboardEvent) {
  (event.target as HTMLInputElement).blur();
}
function editCoordinate(axis: Axis) {
  const raw = coordinateDraft.value[axis];
  if (raw === undefined || coordinateErrors.value[axis]) return;
  delete coordinateDraft.value[axis];
  entered.value[axis] = raw;
  const point = clampPoint({ ...selected.value, [axis]: Number(raw) });
  if (point.x === selected.value.x && point.z === selected.value.z) return;
  select(point, undefined, true);
  renderer?.focus(selected.value);
  surveyFocus.value = { ...selected.value };
}
function chooseSite(site: (typeof sites.value)[number]): void {
  select(site.position, site.id);
  renderer?.focus(site.position);
  surveyFocus.value = { ...site.position };
}
function locateWreck(point: MapPoint): void {
  if (transitioning.value || preparingSurvey.value || transferring.value) return;
  selectionTouched = true;
  suggestionChosen.value = false;
  zoomInput.cancel();
  zoomPointers.clear();
  pinching = false;
  pinchDistance = 0;
  pendingZoomReturn = false;
  surfaceSurvey.value?.cancelGesture?.();
  renderer?.cancelOrbitGesture?.();
  // Wrecks are exact positions; nearby buildings must not snap the destination.
  selected.value = clampPoint(point);
  selectedSiteId.value = null;
  height.value = null;
  acceptRisk.value = false;
  transferError.value = '';
  renderer?.setDestination(selected.value);
  if (mode.value === 'surface')
    renderer?.setGroundView(selected.value, surfaceSurvey.value?.getSpan() ?? entrySpan.value);
  else renderer?.focus(selected.value);
  surveyFocus.value = { ...selected.value };
  if (props.arrival) void sampleSelectedHeight();
}
function cycleSite(direction: number): void {
  const count = sites.value.length;
  if (!count) return;
  const index = sites.value.findIndex((site) => site.id === selectedSiteId.value);
  chooseSite(sites.value[(index + direction + count) % count]);
}
function focusPlayer(): void {
  if (transitioning.value || preparingSurvey.value || transferring.value) return;
  const point = currentPlayerPoint();
  playerPoint.value = point;
  zoomInput.cancel();
  zoomPointers.clear();
  pinching = false;
  pinchDistance = 0;
  pendingZoomReturn = false;
  surfaceSurvey.value?.cancelGesture?.();
  renderer?.cancelOrbitGesture?.();
  // Locating the body bypasses destination snap; nearby buildings must not move the centre.
  resetCoordinates();
  selected.value = { ...point };
  selectedSiteId.value = null;
  height.value = null;
  acceptRisk.value = false;
  transferError.value = '';
  renderer?.setDestination(point);
  if (mode.value === 'surface')
    renderer?.setGroundView(point, surfaceSurvey.value?.getSpan() ?? entrySpan.value);
  else renderer?.focus(point);
  surveyFocus.value = { ...point };
  updateSites();
}
function frameTrajectory() {
  if (mode.value !== 'planet' || !flightPlan.trajectory.value) return;
  renderer?.cancelOrbitGesture?.();
  renderer?.frameFlightTrajectory?.(flightPlan.trajectory.value);
}
function cancelTransitionWork(): void {
  transitionTarget = null;
  releasePreload?.();
  if (backdropTimer !== null) clearTimeout(backdropTimer);
  backdropTimer = null;
  if (transitionTimer !== null) clearTimeout(transitionTimer);
  if (transitionFrame !== null) cancelAnimationFrame(transitionFrame);
  transitionTimer = null;
  transitionFrame = null;
  if (zoomLockTimer !== null) clearTimeout(zoomLockTimer);
  zoomLockTimer = null;
}
function setGlobeRendering(visible: boolean): void {
  renderer?.setVisible(visible);
  performanceService.setSurveyBackdrop(mode.value === 'surface' && visible && rendererReady.value);
}
function completeTransition(target: 'planet' | 'surface', serial: number): void {
  if (disposed || serial !== transitionSerial) return;
  mode.value = target;
  preparingSurvey.value = false;
  zoomNavigationLocked.value = true;
  zoomLockTimer = setTimeout(() => {
    zoomNavigationLocked.value = false;
    zoomLockTimer = null;
    reconcileZoom();
  }, 500);
  const finish = () => {
    if (disposed || serial !== transitionSerial) return;
    transitionTimer = null;
    transitioning.value = false;
    transitionTarget = null;
    setGlobeRendering(mode.value === 'planet' || !surfaceCovered.value);
    reconcileZoom();
  };
  if (fadeMs) transitionTimer = setTimeout(finish, fadeMs);
  else finish();
}
function projectedPick(xNorm: number, yNorm: number): { point: MapPoint; siteId?: string } | null {
  return renderer?.projectedPick(xNorm, yNorm) ?? null;
}
function surveyViewChanged(view: AtlasView & { covered: boolean }): void {
  if (transitionTarget === 'planet') return;
  if (mode.value !== 'surface' && !preparingSurvey.value) return;
  renderer?.setGroundView(view.point, view.span);
  surfaceCovered.value = view.covered;
  if (backdropTimer !== null) clearTimeout(backdropTimer);
  backdropTimer = null;
  if (!view.covered) setGlobeRendering(true);
  else if (mode.value === 'surface' && !transitioning.value) {
    const stop = () => {
      backdropTimer = null;
      if (!disposed && mode.value === 'surface' && surfaceCovered.value && !transitioning.value)
        setGlobeRendering(false);
    };
    if (fadeMs) backdropTimer = setTimeout(stop, fadeMs);
    else stop();
  }
}
function waitForFirstData(prepared: Promise<unknown>): Promise<void> {
  return new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (preloadTimer !== null) clearTimeout(preloadTimer);
      preloadTimer = null;
      if (releasePreload === finish) releasePreload = null;
      resolve();
    };
    releasePreload = finish;
    preloadTimer = setTimeout(finish, 180);
    void prepared.then(finish, finish);
  });
}
async function enterSurvey(point: MapPoint, span: number, automatic = false): Promise<void> {
  if (automatic && (mode.value !== 'planet' || transitioning.value || zoomNavigationLocked.value))
    return;
  if (!Number.isFinite(span) || span <= 0) return;
  renderer?.setGroundView(point, span);
  surfaceCovered.value = false;
  setGlobeRendering(true);
  entrySpan.value = span;
  const serial = ++transitionSerial;
  const firstDetail = !surveyMounted.value;
  cancelTransitionWork();
  transitionTarget = 'surface';
  transitioning.value = true;
  zoomNavigationLocked.value = true;
  preparingSurvey.value = true;
  surveyFocus.value = clampPoint(point);
  surveyMounted.value = true;
  for (const chunk of window.terrainManager?.loadedChunks.values() ?? [])
    void chunk.flushPendingSplatOverrides();
  await nextTick();
  if (disposed || serial !== transitionSerial) return;
  const prepared = Promise.resolve(
    surfaceSurvey.value?.prepareView(surveyFocus.value, renderer?.getGroundView().span ?? span)
  );
  if (firstDetail && fadeMs) await waitForFirstData(prepared);
  if (disposed || serial !== transitionSerial) return;
  if (!surveyReady.value) {
    transitioning.value = false;
    preparingSurvey.value = false;
    renderError.value = 'The surface survey could not draw on this device.';
    return;
  }
  renderError.value = '';
  // Establish the incoming layer's first painted layout before changing its opacity.
  planetCanvas.value?.getBoundingClientRect();
  if (fadeMs)
    transitionFrame = requestAnimationFrame(() => {
      transitionFrame = null;
      completeTransition('surface', serial);
    });
  else completeTransition('surface', serial);
}
function openSurvey(): void {
  void enterSurvey(selected.value, renderer?.getGroundView().span ?? entrySpan.value);
}
function zoomIntoSurface(view?: AtlasView): boolean {
  if (mode.value !== 'planet' || transitioning.value || zoomNavigationLocked.value) return false;
  const footprint = view ??
    renderer?.getGroundView() ?? { point: selected.value, span: entrySpan.value };
  void enterSurvey(footprint.point, footprint.span, true);
  return true;
}
function openPlanet(point?: MapPoint, span = entrySpan.value, automatic = false): void {
  if (automatic && (mode.value !== 'surface' || transitioning.value || zoomNavigationLocked.value))
    return;
  pendingZoomReturn = false;
  const center = clampPoint(point ?? surfaceSurvey.value?.getViewCenter() ?? surveyFocus.value);
  const serial = ++transitionSerial;
  cancelTransitionWork();
  transitionTarget = 'planet';
  transitioning.value = true;
  zoomNavigationLocked.value = true;
  preparingSurvey.value = false;
  renderer?.returnToGlobe(center, span);
  setGlobeRendering(true);
  if (fadeMs)
    transitionFrame = requestAnimationFrame(() => {
      transitionFrame = null;
      completeTransition('planet', serial);
    });
  else completeTransition('planet', serial);
}
function returnFromSurvey(point: MapPoint, span: number): void {
  openPlanet(point, span, true);
}
function setHeight(point: MapPoint, value: number | null, source: string): void {
  if (point.x !== selected.value.x || point.z !== selected.value.z) return;
  height.value = value;
  heightSource.value = source;
}
function setWaypoint(): void {
  if (starship.routeCommandPending || (redirect.value && flightBlocked.value)) return;
  if (!coordinateError.value && !waypointSet.value && !navigation.pending.waypoint)
    void navigation.setWaypoint(selected.value);
}
async function transfer(): Promise<void> {
  if (redirect.value || flightBlocked.value) return;
  if (!window.game || transferring.value) {
    transferError.value = 'Game is not ready for travel.';
    return;
  }
  const pilot = getPersonalStarship();
  if (!pilot || (!starship.piloting && (!starship.nearby || !starship.landed))) {
    transferError.value = 'Summon the ship and approach it before departure.';
    return;
  }
  transferring.value = true;
  transferError.value = '';
  try {
    const ship = getPersonalStarship();
    if (!ship) throw new Error('Shuttle is not ready');
    const destination = { ...selected.value };
    starship.pendingDestination = destination;
    let command: Promise<boolean>;
    if (starship.piloting) {
      const saved = await navigation.setWaypoint(destination);
      if (saved === false) throw Error(navigation.storageMessage || 'Waypoint could not be saved.');
      close();
      command = ship.setAutopilot(true, destination);
    } else {
      close();
      // Enter the real player command during this click; persistence belongs to it.
      command = ship.travel(destination);
    }
    const success = await command;
    if (!ship.current()) return;
    if (!success) {
      transferError.value =
        starship.error ||
        'Flight could not reach the destination. Reopen the atlas to retry.';
      useNotificationStore().notify('info', 'Flight interrupted', transferError.value);
    }
  } catch (error) {
    if (!pilot.current()) return;
    console.error('Atlas transfer failed:', error);
    transferError.value = 'Flight interrupted. Reopen the atlas to retry.';
    useNotificationStore().notify('info', 'Flight interrupted', transferError.value);
  } finally {
    transferring.value = false;
  }
}
function updateSites(): void {
  refreshEntrances();
  const moss = patches.value
    ? Object.values(terrain.chunks)
        .filter((chunk) => chunk.splatOverrides?.some((texel) => texel.r > 0))
        .map((chunk) => {
          const [x, z] = chunk.chunkId.split('_').map(Number);
          return { x: x * 128 + 64, z: z * 128 + 64 };
        })
    : [];
  const point = currentPlayerPoint();
  if (point.x !== playerPoint.value.x || point.z !== playerPoint.value.z) playerPoint.value = point;
  renderer?.setSites(
    structures.value ? sites.value : [],
    point,
    moss,
    guidance.waypointsVisible ? navigation.waypoint : null,
    landingTarget.value
  );
  renderer?.setEntrances?.(entrances.value);
  renderer?.setWrecks?.(wreckMarkers.value);
}
let entranceSignature = '';
function refreshEntrances(): boolean {
  const targets =
    guidance.entrancesVisible && window.scene
      ? entranceMarkers(window.scene)
          .targets()
          .map(({ id, point, label }) => ({ id, point, label }))
      : [];
  const signature = JSON.stringify(targets);
  if (signature === entranceSignature) return false;
  entranceSignature = signature;
  entrances.value = targets;
  return true;
}
function key(event: KeyboardEvent): void {
  if (event.target instanceof HTMLInputElement && event.target.type === 'number') return;
  const code = gameplayCode(event);
  if (code === 'Escape' && event.target instanceof HTMLInputElement && event.target.type === 'range' && waterDraft.value !== null) {
    event.preventDefault();
    event.stopPropagation();
    cancelWater(event);
    return;
  }
  if (code === 'Escape' || (code === 'KeyM' && !event.repeat && acceptsShortcut(event))) {
    event.preventDefault();
    event.stopPropagation();
    close();
  }
  if (event.key === 'Tab') {
    const root = closeButton.value?.closest('section');
    const focusable = root?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input, summary, [tabindex="0"]'
    );
    const visible = Array.from(focusable ?? []).filter(
      (e) =>
        e.getClientRects().length && (!e.closest('details:not([open])') || e.tagName === 'SUMMARY')
    );
    if (!visible.length) return;
    const first = visible[0];
    const last = visible[visible.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
watch(
  selected,
  (_, previous) => {
    if (previous && !props.arrival) flightPlan.selectDestination();
    void previewLanding();
  },
  { immediate: true, flush: 'sync' }
);
watch([sites, structures, patches], updateSites);
watch(wreckMarkers, (markers) => renderer?.setWrecks?.(markers));
watch(
  [
    () => navigation.waypoint,
    landingTarget,
    () => guidance.waypointsVisible,
    () => guidance.entrancesVisible,
  ],
  updateSites
);
watch(mode, (value) => {
  void renderer?.setRelief?.(value === 'planet' && relief.value);
  performanceService.setScope(value === 'planet' ? 'globe' : 'survey');
  performanceService.setSurveyBackdrop(
    value === 'surface' && rendererReady.value && (!surfaceCovered.value || transitioning.value)
  );
});
watch(vegetation, () => renderer?.setForest(toRaw(production.data.biology)));
watch([seaLevel, water], () => renderer?.setWaterLevel(seaLevel.value, water.value));
watch(relief, (value) => {
  void renderer?.setRelief?.(value && mode.value === 'planet');
});
watch(seaLevel, () => {
  if (props.arrival) void refreshSuggestions();
});
watch(() => terrain.lastUpdated, updateSites);
watch([selected, seaLevel], () => {
  acceptRisk.value = false;
});
let wreckRequest = 0;
async function refreshWreckMarkers(syncView = true): Promise<void> {
  const version = ++wreckRequest,
    owner = usePlayerStore().selfPlayerId;
  if (!owner) return;
  wreckLoading.value = true;
  wreckLoadError.value = '';
  try {
    const client = gameSaves();
    const generation = saveClientGeneration();
    const saved = await useInventoryStore().loadWrecks(owner);
    if (
      disposed ||
      version !== wreckRequest ||
      usePlayerStore().selfPlayerId !== owner ||
      gameSaves() !== client ||
      saveClientGeneration() !== generation
    )
      return;
    wrecks.value = saved.wrecks.filter((wreck) => wreck.items.length > 0).reverse();
    const previousIndex = wreckIndex.value;
    wreckIndex.value = Math.max(0, Math.min(previousIndex, wrecks.value.length - 1));
    if (wreckIndex.value !== previousIndex) wreckNumberDraft.value = String(wreckIndex.value + 1);
    if (syncView)
      window.dispatchEvent(
        new CustomEvent(PIONEER_WRECKS_LOADED, {
          detail: { owner, client, generation, records: saved },
        })
      );
  } catch {
    if (!disposed && version === wreckRequest && usePlayerStore().selfPlayerId === owner)
      wreckLoadError.value = 'Wreck locations could not be loaded.';
  } finally {
    if (!disposed && version === wreckRequest) wreckLoading.value = false;
  }
}
const wreckChanged = () => {
  void refreshWreckMarkers(false);
};
function clearPersonalWrecks(): void {
  wreckRequest++;
  wrecks.value = [];
  wreckIndex.value = 0;
  wreckNumberDraft.value = '1';
  wreckLoadError.value = '';
  wreckLoading.value = false;
}
const saveClientChanging = () => {
  clearPersonalWrecks();
  queueMicrotask(() => {
    if (!disposed) void refreshWreckMarkers();
  });
};
watch(
  () => usePlayerStore().selfPlayerId,
  () => {
    clearPersonalWrecks();
    if (!disposed) void refreshWreckMarkers();
  }
);
onMounted(async () => {
  performanceService.setScope('globe');
  closeButton.value?.focus();
  document.addEventListener('keydown', key, true);
  window.addEventListener(PIONEER_WRECKS_CHANGED, wreckChanged);
  window.addEventListener(SAVE_CLIENT_CHANGING, saveClientChanging);
  void refreshWreckMarkers();
  playerUpdate = setInterval(() => {
    const point = currentPlayerPoint();
    if (point.x !== playerPoint.value.x || point.z !== playerPoint.value.z) updateSites();
    else if (refreshEntrances()) renderer?.setEntrances?.(entrances.value);
  }, 250);
  try {
    if (!planetCanvas.value) return;
    renderer = new PlanetRenderer(planetCanvas.value, select, zoomIntoSurface, true, (contact) => {
      landingCallout.value = contact;
    });
    Object.defineProperty(planetCanvas.value, 'atlasView', {
      configurable: true,
      get: () => {
        const view = renderer?.getGroundView();
        return view ? { point: { ...view.point }, span: view.span } : null;
      },
    });
    Object.defineProperty(planetCanvas.value, 'liveMapDiagnostics', {
      configurable: true,
      get: () => renderer?.getLiveMapDiagnostics() ?? null,
    });
    const readiness = renderer.ready;
    if (readiness && (await readiness) === false) return;
    if (disposed) return;
    rendererReady.value = true;
    renderer.focus(selected.value);
    renderer.setDestination(selected.value);
    renderer.setWaterLevel(seaLevel.value, water.value);
    void renderer.setRelief?.(relief.value);
    renderer.setLandingOrbit?.(props.arrival);
    renderer.setFlightTrajectory?.(flightPlan.trajectory.value);
    if (starship.piloting) frameTrajectory();
    if (props.arrival) {
      void refreshSuggestions();
      void sampleSelectedHeight();
    }
    if (production.data.biology?.forest) renderer.setForest(toRaw(production.data.biology));
    updateSites();
  } catch {
    if (disposed) return;
    renderer?.dispose();
    renderer = null;
    rendererReady.value = false;
    renderError.value = 'The 3D globe could not start on this device.';
  }
  await terrain.loadAtlasPatches();
  if (!disposed) updateSites();
});
onBeforeUnmount(() => {
  wreckRequest++;
  window.removeEventListener(PIONEER_WRECKS_CHANGED, wreckChanged);
  window.removeEventListener(SAVE_CLIENT_CHANGING, saveClientChanging);
  suggestionRequest.abort();
  draftSurvey?.abort();
  draftSurvey = undefined;
  if (playerUpdate !== null) clearInterval(playerUpdate);
  zoomInput.dispose();
  zoomPointers.clear();
  performanceService.setScope('surface');
  performanceService.setSurveyBackdrop(false);
  disposed = true;
  transitionSerial++;
  cancelTransitionWork();
  document.removeEventListener('keydown', key, true);
  if (planetCanvas.value) {
    Reflect.deleteProperty(planetCanvas.value, 'atlasView');
    Reflect.deleteProperty(planetCanvas.value, 'liveMapDiagnostics');
  }
  renderer?.dispose();
  void nextTick(() => previousFocus?.isConnected && previousFocus.focus());
});
</script>

<style scoped>
.landing-callout {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  color: #73f5a1;
  font: 700 12px system-ui, sans-serif;
  pointer-events: none;
  filter: drop-shadow(0 1px 2px #031218);
}
.landing-contact {
  color: #73f5a1;
  font-weight: 500;
}
.route-values {
  margin: 8px 0;
  font-variant-numeric: tabular-nums;
}
.atlas-sidebar .prototype-section {
  padding: 10px 0;
}
.prototype-section p {
  margin: 6px 0;
}
.prototype-section .landing-contact,
.prototype-section .notice,
.prototype-section .help {
  font-size: 13px;
}
.prototype-section .risk {
  padding: 6px 8px;
}
.prototype-section .primary-action {
  width: auto;
}
.route-values div {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin: 5px 0;
}
.route-values dd {
  margin: 0;
  font-variant-numeric: tabular-nums;
}
.route-burns {
  font-size: 12px;
  margin: 10px 0;
}
.route-burns summary {
  min-height: 44px;
  display: flex;
  align-items: center;
  cursor: pointer;
}
.route-burns ol {
  padding-left: 20px;
}
.route-burns li {
  margin: 6px 0;
}
.coordinate-entry .coords {
  flex: 1;
}
.coordinate-entry summary {
  gap: 6px;
}
.coordinate-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-block: 8px;
}
.coordinate-fields label {
  display: grid;
  gap: 4px;
  font-size: 14px;
}
.coordinate-fields input {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  min-height: 44px;
  padding: 8px;
  border: 1px solid #496877;
  border-radius: 6px;
  background: #18394c;
  color: #e3f0f7;
  font: inherit;
  font-size: 16px;
}
.coordinate-entry summary:focus-visible,
.coordinate-fields input:focus-visible {
  outline: 2px solid #89e3e7;
  outline-offset: 2px;
}

.orbital-map {
  text-transform: none;
  letter-spacing: normal;
  font-weight: 400;
  position: fixed;
  inset: 0;
  height: 100dvh;
  z-index: 500;
  display: flex;
  flex-direction: column;
  background: #07101b;
  color: #e5edf2;
  font:
    14px/1.45 Arial,
    sans-serif;
}
.coordinate-entry summary,
.water-settings summary {
  cursor: pointer;
  min-height: 44px;
  display: flex;
  align-items: center;
  color: #bcd3dc;
}
.orbital-map * {
  box-sizing: border-box;
}
.atlas-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  padding: 18px 26px;
  border-bottom: 1px solid #263441;
  background: #0c1724;
}
.atlas-header-actions {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-shrink: 0;
}
.eyebrow,
.section-label {
  font: 10px/1.5 monospace;
  letter-spacing: 1.5px;
  color: #9cb1bf;
}
h1 {
  font-size: 25px;
  margin: 3px 0 0;
  font-weight: 600;
  letter-spacing: -0.6px;
}
h1 span {
  font-weight: 300;
  color: #c1cdd5;
}
button {
  cursor: pointer;
  min-height: 44px;
  min-width: 44px;
  box-sizing: border-box;
  border: 1px solid #354858;
  border-radius: 5px;
  padding: 9px 12px;
  font: inherit;
  background: #142331;
  color: #dceaf0;
}
button:hover {
  background: #243c4d;
}
button:focus-visible,
input:focus-visible {
  outline: 2px solid #a1e6ff;
  outline-offset: 3px;
}
button:disabled {
  opacity: 0.4;
  cursor: wait;
}

kbd {
  font: 10px monospace;
  color: #91aaba;
  margin-left: 12px;
}
.atlas-body {
  flex: 1;
  min-height: 0;
  display: flex;
}
.atlas-viewport {
  touch-action: none;
  position: relative;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  background: #02050d;
}
.atlas-map-layer {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  pointer-events: none;
  transform-origin: center center;
  transition:
    opacity var(--atlas-fade-ms, 420ms) cubic-bezier(0.22, 0.61, 0.36, 1),
    transform var(--atlas-fade-ms, 420ms) cubic-bezier(0.22, 0.61, 0.36, 1);
}
.atlas-map-layer.is-backdrop {
  opacity: 1;
  transition: none;
}
.atlas-map-layer.is-active {
  opacity: 1;
  pointer-events: auto;
}
.planet-canvas.atlas-map-layer {
  transform: none;
}
.surface-survey.atlas-map-layer {
  transform: none;
}
.atlas-map-layer.is-active {
  transform: none;
}
@media (prefers-reduced-motion: reduce) {
  .atlas-map-layer {
    transition: none;
  }
  .planet-canvas.atlas-map-layer,
  .surface-survey.atlas-map-layer {
    transform: none;
  }
}
.planet-canvas {
  display: block;
  width: 100%;
  height: 100%;
  outline: none;
  touch-action: none;
}
.planet-caption {
  position: absolute;
  bottom: 30px;
  left: 28px;
  pointer-events: none;
}
.planet-caption .eyebrow {
  display: block;
  margin-bottom: 6px;
}
.coordinate-entry summary::after,
.water-settings summary::after {
  content: '▾';
  margin-left: auto;
}
.coordinate-entry[open] summary::after,
.water-settings[open] summary::after {
  content: '▴';
}
.planet-caption p {
  font-size: 22px;
  margin: 7px 0;
}
.planet-caption small {
  color: #8fa9ba;
  line-height: 1.7;
}
.atlas-sidebar {
  width: 330px;
  flex-shrink: 0;
  overflow-y: auto;
  background: #101d2b;
  border-left: 1px solid #293b49;
  padding: 0 20px;
}
.atlas-sidebar section {
  padding: 20px 0;
  border-bottom: 1px solid #2b3a48;
}
.section-label {
  display: flex;
  justify-content: space-between;
  margin-bottom: 10px;
}
h2 {
  font-size: 18px;
  font-weight: 500;
  margin: 7px 0;
}
.coords {
  font: 11px/1.9 monospace;
  color: #a8c3ce;
}
.command-quote {
  display: block;
  margin-top: 5px;
  color: inherit;
  font: 12px/1.5 system-ui;
  letter-spacing: normal;
  text-transform: none;
  overflow-wrap: anywhere;
}
.destination-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 12px 0;
}
.destination-actions button {
  flex: none;
  font-size: 12px;
  padding: 9px 12px;
}
.atlas-sidebar .wreck-section {
  padding: 8px 0;
}
.wreck-controls {
  display: flex;
  gap: 6px;
  align-items: center;
}
.wreck-controls > button {
  min-height: 44px;
  min-width: 0;
  flex: 1;
  text-align: left;
}
.wreck-number {
  display: flex;
  align-items: center;
  gap: 4px;
}
.wreck-number input {
  width: 3.4em;
  min-height: 44px;
  box-sizing: border-box;
  padding: 4px;
  border: 1px solid #4c6b7c;
  border-radius: 6px;
  background: #18394c;
  color: #e3f0f7;
  font-size: 14px;
}
.wreck-number span {
  color: #bcd3dc;
  font-size: 12px;
}
.arrival-commit {
  position: sticky;
  bottom: 0;
  z-index: 2;
  background: #101d2b;
  padding: 4px 0 8px;
}
.arrival-actions {
  display: flex;
  gap: 6px;
}
.arrival-actions > button {
  flex: 1 1 0;
  min-width: 0;
  min-height: 44px;
}
@media (max-height: 500px) and (orientation: landscape) {
  .arrival-commit .risk {
    margin: 4px 0;
    padding: 5px 8px;
  }
  .arrival-commit .help {
    margin: 2px 0;
    line-height: 1.3;
  }
  .arrival-commit .toggle {
    margin: 2px 0;
  }
}
.destination-actions .primary-action {
  width: auto;
  min-height: 44px;
}
.primary-action {
  width: 100%;
  background: #9bd8e8;
  color: #102633;
  font-weight: bold;
  border-color: #c0f1ff;
}
.primary-action:hover {
  background: #c0f1ff;
}
.toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 9px 0;
  font-size: 12px;
}
input[type='checkbox'],
input[type='range'] {
  accent-color: #8cdceb;
}
input[type='range'] {
  width: 100%;
}
.water-label {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: #b3c7d1;
  margin: 14px 0 7px;
}
.help {
  color: #9fb4c0;
  font-size: 11px;
  line-height: 1.65;
  margin: 9px 0 0;
}
.risk {
  padding: 11px;
  border-left: 2px solid #8297a7;
  background: #192b3b;
  font-size: 12px;
}
.risk.lowland,
.risk.shore {
  border-color: #e6ad64;
  color: #f3ca90;
}
.risk.highland {
  border-color: #8bcdaa;
  color: #b5dfc8;
}
.notice {
  font-size: 11px;
  line-height: 1.6;
  color: #f6c887;
}
.site-list {
  max-height: 180px;
  overflow-y: auto;
  margin-top: 14px;
}
.site-list button {
  display: flex;
  justify-content: space-between;
  align-items: center;
  text-align: left;
  width: 100%;
  margin: 4px 0;
  font-size: 12px;
  gap: 8px;
}
.site-list button[aria-pressed='true'] {
  border-color: #9cdfed;
  background: #234251;
}
.site-list small {
  font: 8px monospace;
  color: #98b8c7;
  flex-shrink: 0;
}
.transfer-action {
  background: #24596b;
  border-color: #89e3e7;
}
.atlas-footer {
  padding: 10px 26px;
  font: 10px monospace;
  color: #9cb0bc;
  border-top: 1px solid #2b3b48;
  display: flex;
  justify-content: space-between;
  gap: 20px;
}
.atlas-footer i {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  margin: 0 5px 0 10px;
}
.cyan {
  background: #8ce8ff;
}
.white {
  background: #fff;
}
.green {
  background: #67dd9d;
}
.amber {
  background: #ffd48a;
}
.render-error {
  position: absolute;
  top: 20px;
  left: 20px;
  right: 20px;
  background: #263547;
  padding: 20px;
}
@media (max-width: 800px) {
  .atlas-header {
    gap: 12px;
    padding: 12px;
    flex-wrap: wrap;
  }
  h1 {
    font-size: 20px;
  }

  .atlas-sidebar {
    width: 270px;
    padding: 0 12px;
  }
  .planet-caption p {
    font-size: 16px;
  }
  .atlas-footer {
    padding: 8px;
  }
  .atlas-footer-help {
    display: none;
  }
}
@media (max-width: 540px) {
  .atlas-header {
    flex-wrap: wrap;
    gap: 8px;
    padding: 10px 12px;
  }
  .atlas-header h1 {
    font-size: 18px;
  }
  .atlas-header-actions {
    flex: 1;
    justify-content: flex-end;
  }
  .atlas-header-actions button {
    font-size: 12px;
    padding: 8px;
  }
  .atlas-body {
    flex-direction: column;
    overflow: hidden;
  }
  .atlas-viewport {
    flex: none;
    height: clamp(190px, 38dvh, 300px);
  }
  .atlas-sidebar {
    width: 100%;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .planet-caption {
    bottom: 12px;
    left: 12px;
  }
  .planet-caption p {
    display: none;
  }
  .atlas-header .eyebrow {
    font-size: 8px;
  }
  .close-atlas kbd {
    display: none;
  }
}
@media (pointer: coarse) {
  button {
    min-height: 44px;
    touch-action: manipulation;
  }
  input[type='range'] {
    height: 44px;
  }
  input[type='checkbox'] {
    width: 20px;
    height: 20px;
    flex-shrink: 0;
  }
  .toggle {
    min-height: 44px;
  }
  .atlas-header {
    padding-top: max(10px, env(safe-area-inset-top));
    padding-left: max(12px, env(safe-area-inset-left));
    padding-right: max(12px, env(safe-area-inset-right));
  }
  .atlas-sidebar {
    padding-bottom: env(safe-area-inset-bottom);
  }
  .atlas-footer {
    padding-bottom: max(8px, env(safe-area-inset-bottom));
    flex-shrink: 0;
  }
}
@media (orientation: landscape) and (max-height: 540px) {
  .atlas-header {
    padding-top: 6px;
    padding-bottom: 6px;
    gap: 8px;
    flex-wrap: nowrap;
  }
  .atlas-header .eyebrow {
    display: none;
  }
  .atlas-header h1 {
    font-size: 18px;
  }

  .close-atlas kbd {
    display: none;
  }
  .atlas-sidebar {
    width: 280px;
  }
  .planet-caption {
    bottom: 8px;
    left: 12px;
  }
  .planet-caption p {
    display: none;
  }
}
</style>

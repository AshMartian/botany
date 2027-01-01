<template>
  <aside v-if="visible" ref="field" class="field" data-testid="field-survey">
    <div class="deck-map" v-if="room" aria-label="Indoor map">
      <div class="map-grid">
        <i
          v-for="(c, i) in room.floor.split('')"
          :key="i"
          :class="[c === '.' ? 'void' : c, { here: i === room.index }]"
        >
          {{ c === 'C' ? '↕' : '' }}
          <template v-for="(exit, side) in room.exits" :key="side">
            <span
              v-if="i === exit"
              class="transit-exit"
              :style="{ transform: 'rotate(' + -90 * side + 'deg)' }"
              title="Transit exit"
            ></span>
          </template>
        </i>
      </div>
      <b>{{ room.level === -1 ? 'B1' : room.level + 1 }} · {{ room.name }}</b>
    </div>
    <div v-else-if="bore" class="deck-map bore" aria-label="Underground passage">
      <b>B1 · Transit</b>
      <span>{{ colony.data.names[bore.a] || 'Lift A' }} · {{ bore.left }} m</span>
      <div class="track"><i :style="{ left: 100 * bore.progress + '%' }"></i></div>
      <span>{{ colony.data.names[bore.b] || 'Lift B' }} · {{ bore.right }} m</span>
    </div>
    <div class="lift" :class="{ touch: app.isMobile && app.touchControls }" v-if="lift">
      <strong>Lift</strong>
      <button
        v-for="(stop, i) in lift.stops"
        :key="i"
        :disabled="i === lift.current"
        @pointerdown.stop
        @click.stop="ride(i)"
      >
        {{ stop.name }}
      </button>
      <small v-if="!app.isMobile">PgUp / PgDn</small>
    </div>
    <div v-if="readoutVisible" ref="readout" class="readout">
      <span
        v-if="colony.data.shortage.active"
        class="shortage-alert"
        role="alert"
        data-testid="essential-shortage-alert"
      >
        <strong
          >{{ colony.data.shortageReasons.join(' · ') || 'Essential services' }} unavailable</strong
        >
        <span>Evacuation in {{ shortageCountdown }} · Open Quests for recovery details</span>
      </span>
      <button
        v-else-if="quarryAlert && !buildings.isPlacing"
        class="sky-monitor"
        data-testid="quarry-alert"
        @pointerdown.stop
        @click.stop="machine.openMachine(quarryAlert.id, 'excavator_01')"
      >
        <strong>Terr-C · {{ quarryAlert.message }} ›</strong>
      </button>
      <span v-else-if="quests.next" class="next-objective"
        >Next: {{ quests.next.title }} ·
        {{ app.isMobile ? 'Build → Craft for guide' : 'Shift+B for guide' }}</span
      >
      <button
        v-if="outdoors"
        class="sky-monitor"
        data-testid="sky-monitor"
        :class="{ clear: outdoors.clear, breach: outdoors.breach }"
        @pointerdown.stop
        @click.stop="openClimate"
      >
        <strong>{{ outdoors.message }}</strong>
        <span>{{ outdoors.temperature }}°C · {{ outdoors.pressure }}&nbsp;kPa ›</span>
      </button>
      <span v-if="!buildings.isPlacementPending" class="keys">
        <span v-if="buildings.isPlacing"><kbd>B</kbd> Drone view</span>
        <template v-else>
          <span><kbd>T</kbd> Operations</span>
          <span v-if="inventory.loadout.hand?.id === 'scanner'"><kbd>R</kbd> Scan mode</span>
          <span><kbd>B</kbd> Build</span><span><kbd>N</kbd> Manage</span>
        </template>
      </span>
      <span
        v-if="polar.water.capacity || polar.co2.capacity"
        class="polar-biome"
        data-testid="polar-biome"
      >
        {{
          polar.kind === 'frozen_co2'
            ? 'CO₂ frost over water ice'
            : polar.water.left
              ? 'Water-ice terrain'
              : 'Exhausted surface ice'
        }}
      </span>
      <div v-if="scanning" class="details">
        <div v-if="polar.water.capacity || polar.co2.capacity" data-testid="polar-stock">
          <b>SURFACE ICE</b> · H₂O {{ polar.water.left }} / {{ polar.water.capacity }} kg · CO₂
          {{ polar.co2.left }} / {{ polar.co2.capacity }} kg
          <div class="polar-hint">
            <kbd>G</kbd> Harvest exposed ice<span class="craft-hint">
              · Craft meltwater or coolant</span
            >
          </div>
          <div class="polar-climate">{{ climate }}</div>
        </div>
        <b>BURIED ICE LENS {{ ice.key }}</b> · {{ ice.left.toFixed(1) }} / {{ ice.capacity }} L
        <div class="lens-location">
          {{ buildings.isPlacing ? 'Under placement preview' : 'Under your feet' }} · 12 m cells
        </div>
      </div>
      <div v-if="inventory.polarMessage" class="details" role="status" data-testid="polar-message">
        {{ inventory.polarMessage }}
      </div>
      <PlacementSurvey v-if="buildings.isPlacing" />
      <TravelWaypoint />
    </div>
    <div
      v-for="mark in markers"
      :key="mark.key"
      :data-survey-key="mark.key"
      class="mark"
      :class="{ dry: !mark.left }"
      :ref="(element) => setMarkerElement(mark.key, element)"
    >
      {{ mark.left ? mark.left.toFixed(1) + ' L' : 'DRY' }}
    </div>
  </aside>
</template>
<script setup lang="ts">
import { acceptsShortcut, gameplayCode } from '@/models/playerSelf/GameplayKeyboard';
import { computed, ref, shallowRef, watch, onMounted, onUnmounted } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import { Matrix, Vector3, Viewport } from '@babylonjs/core';
import type { AbstractMesh, Scene, Observer } from '@babylonjs/core';
import { basementAt, liftAt, roomAt, type Lift } from '@/services/StationLift';
import { SurveyMarkerCache } from '@/models/terrain/SurveyMarkerCache';
import { useSurveyToolStore } from '@/stores/surveyToolStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { AIR, airAt, canUnseal, EXCHANGE, OPEN_SKY_AWARD } from '@/models/scene/Climate';
import { worldPosition } from '@/models/machines/Spatial';
import { useMaterialStore } from '@/stores/materialStore';
import { requestMachineSection } from './hubNavigation';
import { useQuestStore } from '@/stores/questStore';
import { useAppStore } from '@/stores/appStore';
import { isGameplayInputBlocked } from '@/models/playerSelf/ControllerJoystick';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import TravelWaypoint from './TravelWaypoint.vue';
import PlacementSurvey from './PlacementSurvey.vue';
import { quarryReserve } from '@/models/machines/QuarrySurvey';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import WorldManager from '@/models/terrain/WorldManager';
import performanceService from '@/services/PerformanceService';
import { polarSurfaceAt, POLAR_CLIMATE } from '@/models/terrain/PolarBiome';
const production = useProductionStore();
const guidance = useGuidanceStore();
const quests = useQuestStore();
const colony = useColonyStore(),
  machine = useMachineStore(),
  buildings = useBuildingStore(),
  inventory = useInventoryStore(),
  player = usePlayerStore(),
  app = useAppStore();
const visible = computed(
  () =>
    !machine.isOpen &&
    !buildings.isBuildModeActive &&
    !inventory.isOpen &&
    !app.mapOpen &&
    !app.isWorldLoading &&
    !guidance.journalOpen
);
const field = ref<HTMLElement | null>(null);
const shortageCountdown = computed(() => {
  const seconds = Math.max(0, Math.ceil(colony.data.shortage.remaining));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
});
const foot = ref({ x: 0, z: 0 });
const globalFoot = ref(WorldManager.getGlobalPlayerPosition());
const quarryAlert = computed(() => {
  for (const order of production.data.quarries?.orders ?? []) {
    const id = order.sourceId;
    const site = buildings.placedBuildings.find((s) => s.id === id);
    if (!site || !machine.isMachineEnabled(id)) continue;
    if (order.hold) return { id, message: 'Check replacement plan' };
    if (!order.budget && order.candidate && quarryReserve(site, production.data)?.left === 0)
      return { id, message: 'Review replacement' };
  }
  return undefined;
});
const outdoors = computed(() => {
  const air = colony.data.atmosphere;
  if (!air || air.awards < OPEN_SKY_AWARD - 1 || buildings.isPlacing) return;
  const point = globalFoot.value;
  const local = airAt(air, point);
  const clear = canUnseal(air, point);
  const breach = air.awards >= OPEN_SKY_AWARD && !clear;
  const message = clear
    ? 'Open sky'
    : breach
      ? 'Suits resealed'
      : air.stableSeconds
        ? 'Open sky ' + air.stableSeconds + '/' + AIR.stableSeconds + ' s'
        : 'Helmets on';
  return {
    clear,
    breach,
    message,
    temperature: local.temperature.toFixed(breach ? 2 : 1),
    pressure: local.pressure.toFixed(1),
  };
});
function openClimate() {
  const origin = useMaterialStore().spatialOrigin();
  const player = globalFoot.value;
  let nearest = 'terr_a',
    distance = Infinity;
  for (const site of buildings.placedBuildings) {
    if (site.blueprintId !== EXCHANGE) continue;
    const p = worldPosition(site, origin);
    const d = Math.hypot(player.x - p.x, player.z - p.z);
    if (d < distance) {
      nearest = site.id;
      distance = d;
    }
  }
  requestMachineSection(nearest, 'climate-panel');
  machine.openMachine(nearest, nearest === 'terr_a' ? 'terr_a' : EXCHANGE);
}
const climate = POLAR_CLIMATE;
const polar = computed(() => {
  const aim = buildings.isPlacing && colony.aim;
  const point = aim ? WorldManager.toGlobal(new Vector3(aim.x, 0, aim.z)) : globalFoot.value;
  return polarSurfaceAt(point, inventory.polarSpent);
});
// Paid scans and saved signals are presented by SurveyField and SurveyJournal.
// Placement support previews do not reveal an unpaid water grid.
const scanning = computed(() => false);
const readoutVisible = computed(
  () =>
    colony.data.shortage.active ||
    !!quarryAlert.value ||
    !!outdoors.value ||
    !!inventory.polarMessage ||
    !!polar.value.water.capacity ||
    !!polar.value.co2.capacity ||
    buildings.isPlacing
);
const ice = computed(() => {
  // A transfer can change the global origin while the local avatar remains at zero.
  globalFoot.value;
  return colony.surveyWater(buildings.isPlacing && colony.aim ? colony.aim : foot.value);
});
const markers = shallowRef<{ key: string; left: number }[]>([]);
const lift = shallowRef<Lift>();
const room = shallowRef<ReturnType<typeof roomAt>>();
const bore = shallowRef<ReturnType<typeof basementAt>>();
function ride(index: number) {
  if (!avatar || !scene || !lift.value || !visible.value) return;
  const current = liftAt(scene, buildings.placedBuildings, avatar.position);
  const stop = current?.stops[index];
  if (!stop || current?.site !== lift.value.site || stop.name !== lift.value.stops[index]?.name)
    return;
  avatar.position.copyFrom(stop.position);
  document.getElementById('canvas')?.focus({ preventScroll: true });
  avatar.computeWorldMatrix(true);
  updateReadout();
}
function key(e: KeyboardEvent) {
  if (e.repeat || !acceptsShortcut(e) || isGameplayInputBlocked()) return;
  const code = gameplayCode(e);
  if (visible.value && lift.value && (code === 'PageUp' || code === 'PageDown')) {
    e.preventDefault();
    const { current, stops } = lift.value;
    ride((current + (code === 'PageUp' ? 1 : -1) + stops.length) % stops.length);
    return;
  }
  if (code === 'KeyN' && visible.value) {
    e.preventDefault();
    if (buildings.isPlacing) buildings.openConstruction();
    else buildings.enterWorldBuild();
  }
  if (buildings.isPlacing) return;
  if (code === 'KeyV') void useSurveyToolStore().equipScanner();
  if (code === 'KeyT') {
    document.exitPointerLock?.();
    machine.openWorkshop();
  }
}
// Stock labels/readouts need only a low-rate refresh. Screen positions follow the rendered
// camera, after Babylon has updated its view matrix, without a per-frame Vue render.
const cache = new SurveyMarkerCache();
const elements = new Map<string, { node: HTMLElement; transform: string; visibility: string }>();
const screen = Vector3.Zero(),
  world = Vector3.Zero();
const viewport = new Viewport(0, 0, 1, 1);
const viewportMatrix = Matrix.Identity(),
  screenMatrix = Matrix.Identity(),
  previousView = Matrix.Zero();
let projectionDirty = true,
  projectedRevision = -1,
  previousViewport = '';
let scene: Scene | null = null,
  avatar: AbstractMesh | null = null;
let observer: Observer<Scene> | null = null;
let timer: ReturnType<typeof setInterval>;
let resize: ResizeObserver | null = null;
let width = 0,
  height = 0;
function setMarkerElement(key: string, element: Element | ComponentPublicInstance | null) {
  if (element instanceof HTMLElement) {
    if (elements.get(key)?.node === element) return;
    elements.set(key, { node: element, transform: '', visibility: '' });
    projectionDirty = true;
  } else elements.delete(key);
}
function clearMarkers() {
  projectionDirty = true;
  cache.clear();
  if (markers.value.length) markers.value = [];
}
function projectMarkers() {
  if (
    document.hidden ||
    !scanning.value ||
    !scene?.activeCamera ||
    !avatar ||
    !window.terrainManager
  ) {
    if (cache.points.length) clearMarkers();
    return;
  }
  const start = performanceService.begin();
  try {
    const origin = WorldManager.getSpatialOrigin();
    const terrain = window.terrainManager;
    const changed = cache.refresh(
      avatar.position,
      colony.range,
      origin,
      performance.now(),
      (x, z) => terrain.sampleHeightAtEngine(x, z),
      colony.data.spent,
      colony.data.waterFrame ?? { version: 1, origin },
      colony.activeCore === 'Seismic'
    );
    if (changed) markers.value = cache.points.map(({ key, left }) => ({ key, left }));
    const camera = scene.activeCamera;
    viewport.x = camera.viewport.x * width;
    viewport.y = camera.viewport.y * height;
    viewport.width = camera.viewport.width * width;
    viewport.height = camera.viewport.height * height;
    const transform = scene.getTransformMatrix();
    const viewportKey = `${viewport.x}:${viewport.y}:${viewport.width}:${viewport.height}`;
    if (
      !projectionDirty &&
      projectedRevision === cache.revision &&
      previousViewport === viewportKey &&
      transform.equals(previousView)
    )
      return;
    previousView.copyFrom(transform);
    previousViewport = viewportKey;
    projectedRevision = cache.revision;
    projectionDirty = false;
    // The same world→screen transform serves every marker. Match Babylon ProjectToRef,
    // including WebGPU's half-depth range, with one matrix multiply for the whole grid.
    const halfZ = scene.getEngine().isNDCHalfZRange;
    Matrix.FromValuesToRef(
      viewport.width / 2,
      0,
      0,
      0,
      0,
      -viewport.height / 2,
      0,
      0,
      0,
      0,
      halfZ ? 1 : 0.5,
      0,
      viewport.x + viewport.width / 2,
      viewport.y + viewport.height / 2,
      halfZ ? 0 : 0.5,
      1,
      viewportMatrix
    );
    transform.multiplyToRef(viewportMatrix, screenMatrix);
    for (const point of cache.points) {
      const element = elements.get(point.key);
      if (!element) continue;
      if (point.y !== null) {
        world.set(point.x, point.y + 0.5, point.z);
        Vector3.TransformCoordinatesToRef(world, screenMatrix, screen);
      }
      const shown =
        point.y !== null &&
        screen.z >= 0 &&
        screen.z < 1 &&
        screen.x >= width * 0.04 &&
        screen.x <= width * 0.96 &&
        screen.y >= height * 0.05 &&
        screen.y <= height * 0.95;
      const visibility = shown ? 'visible' : 'hidden';
      if (element.visibility !== visibility) {
        element.node.style.visibility = visibility;
        element.visibility = visibility;
      }
      if (!shown) continue;
      const position = `translate3d(${screen.x.toFixed(2)}px, ${screen.y.toFixed(2)}px, 0) translate(-50%, -100%)`;
      if (element.transform !== position) {
        element.node.style.transform = position;
        element.transform = position;
      }
    }
  } finally {
    performanceService.end('fieldSurvey.project', start);
  }
}
function updateReadout() {
  const current = window.scene;
  if (current !== scene) {
    if (observer && scene) scene.onAfterRenderObservable.remove(observer);
    scene = current ?? null;
    observer = scene?.onAfterRenderObservable.add(projectMarkers) ?? null;
    avatar = null;
    clearMarkers();
  }
  if (document.hidden || !visible.value || !scene) return;
  if (!avatar || avatar.isDisposed() || avatar.id !== 'playerFoot_' + player.selfPlayerId)
    avatar = scene.getMeshById('playerFoot_' + player.selfPlayerId);
  if (!avatar) return;
  const inside = roomAt(buildings.placedBuildings, avatar.position, scene);
  if (
    inside?.index !== room.value?.index ||
    inside?.level !== room.value?.level ||
    inside?.floor !== room.value?.floor ||
    inside?.exits.some((exit, side) => exit !== room.value?.exits[side])
  )
    room.value = inside;
  bore.value = inside ? undefined : basementAt(scene, avatar.position);
  lift.value =
    !production.ready && production.busy
      ? undefined
      : liftAt(scene, buildings.placedBuildings, avatar.position);
  const global = WorldManager.toGlobal(avatar.position);
  if (
    Math.abs(global.x - globalFoot.value.x) > 0.2 ||
    Math.abs(global.z - globalFoot.value.z) > 0.2
  )
    globalFoot.value = global;
  if (scanning.value && (foot.value.x !== avatar.position.x || foot.value.z !== avatar.position.z))
    foot.value = { x: avatar.position.x, z: avatar.position.z };
}
watch(scanning, (active) => {
  if (!active) clearMarkers();
});
// The scanner legend shares the left column with variable-height field alerts.
const readout = ref<HTMLElement | null>(null);
watch(readout, (element, _, cleanup) => {
  const level = element?.closest<HTMLElement>('#level');
  if (!element || !level || !app.isMobile) return;
  const observer = new ResizeObserver(() => {
    const height = element.offsetHeight;
    level.style.setProperty('--field-clearance', (height ? height + 8 : 0) + 'px');
  });
  observer.observe(element);
  cleanup(() => {
    observer.disconnect();
    level.style.removeProperty('--field-clearance');
  });
});
watch(field, (element) => {
  resize?.disconnect();
  if (!element) return;
  width = element.clientWidth;
  height = element.clientHeight;
  resize = new ResizeObserver(([entry]) => {
    width = entry.contentRect.width;
    height = entry.contentRect.height;
  });
  resize.observe(element);
});
onMounted(() => {
  window.addEventListener('keydown', key);
  updateReadout();
  timer = setInterval(updateReadout, 100);
});
onUnmounted(() => {
  window.removeEventListener('keydown', key);
  clearInterval(timer);
  if (observer && scene) scene.onAfterRenderObservable.remove(observer);
  resize?.disconnect();
  elements.clear();
  cache.clear();
});
</script>
<style scoped>
.deck-map {
  position: fixed;
  top: 9px;
  right: 9px;
  width: 155px;
  height: 155px;
  padding: 7px;
  box-sizing: border-box;
  border: 1px solid #7b9da6;
  border-radius: 14px;
  background: #081b2a;
  display: grid;
  place-items: center;
  color: #e9f0eb;
  font: 12px system-ui;
  text-transform: none;
  letter-spacing: 0.04em;
}
.bore span {
  text-align: center;
  letter-spacing: normal;
  overflow-wrap: anywhere;
}
.track {
  height: 3px;
  width: 78%;
  position: relative;
  background: #43778b;
  border-inline: 5px solid #ffbf62;
}
.track i {
  position: absolute;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: #6af3ff;
  top: -3px;
  transform: translateX(-50%);
}
.map-grid {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  grid-template-rows: repeat(5, 1fr);
  width: 108px;
  aspect-ratio: 1;
  gap: 2px;
}
.map-grid i {
  display: grid;
  place-items: center;
  background: #537582;
  border-radius: 3px;
  position: relative;
  color: white;
  font: 14px/1 system-ui;
}
.map-grid .void {
  background: #102534;
}
.transit-exit {
  position: absolute;
  inset: 0;
}
.transit-exit::after {
  content: '';
  position: absolute;
  left: 20%;
  width: 60%;
  bottom: -1px;
  height: 3px;
  border-radius: 1px;
  background: #ffbf62;
  box-shadow: 0 0 0 1px #5c340a;
}
.map-grid .L {
  background: #936138;
}
.map-grid .G {
  background: #377653;
}
.map-grid .B {
  background: #675a95;
}
.map-grid .C {
  background: #96a7ab;
}
.map-grid .here::after {
  content: '';
  position: absolute;
  inset: 23%;
  border-radius: 50%;
  background: cyan;
  box-shadow: 0 0 0 2px #143245;
}
@media (max-width: 820px), (max-height: 520px) {
  .deck-map {
    transform-origin: top right;
    transform: scale(0.69);
  }
}

@media (min-width: 541px) and (max-width: 1260px) and (pointer: fine) {
  .lift ~ .readout {
    bottom: auto;
    top: 70px;
  }
}
.lift {
  font: 12px system-ui;
  letter-spacing: 0.025em;
  text-transform: none;
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  justify-content: center;
  position: fixed;
  bottom: 19%;
  left: 50%;
  transform: translateX(-50%);
  max-width: 92vw;
  width: max-content;
  border: 1px solid #5e8995;
  background: #0c2034ef;
  border-radius: 12px;
  padding: 7px 12px;
  pointer-events: auto;
  color: white;
}
.lift button {
  padding: 9px 12px;
  color: white;
  border: 1px solid #84dceb;
  background: #173d4f;
  border-radius: 8px;
  cursor: pointer;
}
/* Keep the lift above the movement pad and out of the right-hand action dock.
   A tower with many stops scrolls sideways instead of hiding the reticle. */
@media (orientation: portrait) {
  .lift.touch {
    left: max(12px, env(safe-area-inset-left));
    bottom: calc(220px + env(safe-area-inset-bottom));
    transform: none;
    box-sizing: border-box;
    max-width: calc(100vw - clamp(118px, 40vw, 220px) - 34px - env(safe-area-inset-left) - env(safe-area-inset-right));
    padding: 4px 6px;
    flex-wrap: nowrap;
    justify-content: flex-start;
    overflow-x: auto;
    overscroll-behavior-x: contain;
  }
  .lift.touch button {
    flex: none;
    min-width: 44px;
    min-height: 44px;
    padding: 4px 6px;
    white-space: nowrap;
  }
}
.lift button:disabled {
  color: #08202c;
  background: #84dceb;
}
.lift small {
  color: #b2c9d8;
}

/* The full-screen look gesture sits at 99. Only interactive children accept taps. */
.field:has(.lift.touch),
.field:has(.sky-monitor),
.field:has(.travel-waypoint) {
  z-index: 100;
}
.sky-monitor {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-evenly;
  column-gap: 8px;
  row-gap: 3px;
  width: 100%;
  pointer-events: auto;
  padding: 8px 6px;
  margin-top: 6px;
  background: #143545;
  color: #bfeaff;
  font: 600 12px/1.4 system-ui;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  border: 1px solid currentColor;
  border-radius: 6px;
}
.sky-monitor.clear {
  color: #91edcb;
}
.sky-monitor.breach {
  color: #ffd19b;
  background: #422921;
}
.sky-monitor:hover {
  background: #235065;
}
.next-objective {
  display: block;
  font-size: 11px;
  color: #c9dacf;
  margin-top: 5px;
  line-height: 1.4;
  letter-spacing: 0.02em;
  text-transform: none;
}
.keys {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 9px;
  margin-top: 7px;
  font-size: 12px;
  line-height: 1.5;
  letter-spacing: normal;
  text-transform: none;
}
.keys > span {
  white-space: nowrap;
}
.keys kbd {
  margin-left: 0;
}
.shortage-alert {
  display: grid;
  gap: 3px;
  margin-top: 5px;
  max-width: 260px;
  color: #ffe3c3;
  font-size: 12px;
  line-height: 1.4;
  letter-spacing: normal;
  text-transform: none;
  overflow-wrap: break-word;
}
.shortage-alert strong {
  color: #ffca92;
}
.field {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 8;
  color: #e8faff;
  font: 13px system-ui;
}
.readout,
.mark {
  position: absolute;
  background: #081928e8;
  border: 1px solid #467489;
  border-radius: 7px;
  padding: 9px 13px;
}
.readout {
  z-index: 1;
  top: calc(var(--guidance-bottom, 76px) + 8px);
  bottom: auto;
  left: 18px;
  border-left: 3px solid #8acfd7;
  max-width: min(360px, calc(100vw - 36px));
  box-sizing: border-box;
}
.readout:empty {
  display: none;
}
.details {
  margin-top: 8px;
  line-height: 1.6;
}
.polar-biome {
  display: block;
  margin-top: 6px;
  color: #bce5eb;
}
kbd {
  margin: 0 3px 0 10px;
  background: #254355;
  padding: 2px 5px;
  border-radius: 4px;
}
b,
.mark {
  color: #8cedfc;
}
.mark {
  left: 0;
  top: 0;
  visibility: hidden;
  will-change: transform;
  padding: 4px 8px;
  font-weight: 700;
  border-radius: 5px;
}
.mark:after {
  content: '';
  position: absolute;
  top: 100%;
  left: 50%;
  height: 16px;
  border-left: 2px solid currentColor;
}
.dry {
  color: #ffa97b;
}
@media (pointer: coarse), (max-width: 540px) {
  .readout {
    bottom: auto;
    top: calc(var(--guidance-bottom, 76px) + 8px);
    left: max(12px, env(safe-area-inset-left));
    max-width: min(62%, 285px);
    font-size: 11px;
    padding: 5px 9px;
    background: #091b29d9;
    border: 0;
    border-radius: 12px;
    letter-spacing: normal;
    text-transform: none;
  }
  .readout:has(> .keys:only-child),
  .keys,
  .readout:has(.details) .status {
    display: none;
  }
  .details {
    margin-top: 0;
    line-height: 1.4;
  }
}
@media (max-height: 440px) and (max-width: 900px) {
  .readout {
    font-size: 10px;
    padding: 4px 8px;
  }
  .polar-biome {
    margin-top: 0;
  }
  .craft-hint,
  .polar-climate,
  .lens-location {
    display: none;
  }
}
</style>

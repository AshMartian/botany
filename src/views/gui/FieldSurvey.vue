<template>
  <aside v-if="visible" ref="field" class="field" data-testid="field-survey">
    <div class="readout">
      <span class="status"><b>Terr-A</b> · {{ colony.data.xp }} XP</span>
      <span
        v-if="colony.data.shortage.active"
        class="shortage-alert"
        role="alert"
        data-testid="essential-shortage-alert"
      >
        <strong
          >{{ colony.data.shortageReasons.join(' · ') || 'Essential services' }} unavailable</strong
        >
        <span
          >Evacuation in {{ shortageCountdown }} ·
          {{ app.isMobile ? 'Build for guide' : 'B for guide' }}</span
        >
      </span>
      <span v-else-if="quests.next" class="next-objective"
        >Next: {{ quests.next.title }} ·
        {{ app.isMobile ? 'Build for guide' : 'B for guide' }}</span
      >
      <span class="keys"
        ><kbd>T</kbd> Operations <kbd>V</kbd> Ice survey · <kbd>N</kbd> Build in 3D</span
      >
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
      <div v-if="line" class="details">{{ line }}</div>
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
import { computed, ref, shallowRef, watch, onMounted, onUnmounted } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import { Matrix, Vector3, Viewport } from '@babylonjs/core';
import type { AbstractMesh, Scene, Observer } from '@babylonjs/core';
import { SurveyMarkerCache } from '@/models/terrain/SurveyMarkerCache';
import { useQuestStore } from '@/stores/questStore';
import { useAppStore } from '@/stores/appStore';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import WorldManager from '@/models/terrain/WorldManager';
import performanceService from '@/services/PerformanceService';
import { polarSurfaceAt, POLAR_CLIMATE } from '@/models/terrain/PolarBiome';
import { EXTRACTOR, TANK, PIPE, FARM, SEEDER, HOSE_RANGE } from '@/models/machines/Irrigation';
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
    !app.isWorldLoading
);
const field = ref<HTMLElement | null>(null);
const shortageCountdown = computed(() => {
  const seconds = Math.max(0, Math.ceil(colony.data.shortage.remaining));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
});
const foot = ref({ x: 0, z: 0 });
const globalFoot = ref(WorldManager.getGlobalPlayerPosition());
const climate = POLAR_CLIMATE;
const polar = computed(() => {
  const aim = buildings.isPlacing && colony.aim;
  const point = aim ? WorldManager.toGlobal(new Vector3(aim.x, 0, aim.z)) : globalFoot.value;
  return polarSurfaceAt(point, inventory.polarSpent);
});
const scanning = computed(
  () => visible.value && (colony.scan || buildings.selectedBlueprintId === EXTRACTOR)
);
const ice = computed(() => {
  // A transfer can change the global origin while the local avatar remains at zero.
  globalFoot.value;
  return colony.surveyWater(buildings.isPlacing && colony.aim ? colony.aim : foot.value);
});
const markers = shallowRef<{ key: string; left: number }[]>([]);
const line = computed(() => {
  const aim = colony.aim,
    type = buildings.selectedBlueprintId;
  if (
    !buildings.isPlacing ||
    !aim ||
    !type ||
    ![PIPE, EXTRACTOR, SEEDER, TANK, FARM].includes(type)
  )
    return '';
  const dist = Math.min(
    ...buildings.placedBuildings
      .filter(
        (b) =>
          !colony.data.disabled[b.id] &&
          [PIPE, TANK, ...(type === EXTRACTOR ? [] : [EXTRACTOR])].includes(b.blueprintId)
      )
      .map((b) => Math.hypot(aim.x - b.position.x, aim.z - b.position.z))
  );
  return isFinite(dist)
    ? 'Nearest connection · ' + dist.toFixed(1) + ' m horizontal / ' + HOSE_RANGE + ' m reach'
    : 'Build a pump or junction to start a line';
});
function key(e: KeyboardEvent) {
  if (
    e.repeat ||
    e.ctrlKey ||
    e.altKey ||
    e.metaKey ||
    inventory.isOpen ||
    buildings.isBuildModeActive ||
    machine.isOpen
  )
    return;
  if (
    e.code === 'KeyN' &&
    visible.value &&
    !app.menuOpen &&
    !buildings.isPlacing &&
    !(e.target as HTMLElement)?.closest?.('input,select,textarea,[contenteditable]')
  )
    buildings.enterWorldBuild();
  if (e.code === 'KeyV') colony.scan = !colony.scan;
  if (e.code === 'KeyT' && !buildings.isPlacing) {
    document.exitPointerLock?.();
    machine.openMachine('terr_a', 'terr_a');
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
    const origin = WorldManager.getGlobalPlayerPosition();
    const changed = cache.refresh(
      avatar.position,
      colony.range,
      origin,
      performance.now(),
      (x, z) => window.terrainManager!.sampleHeightAtEngine(x, z),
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
.next-objective {
  display: block;
  font-size: 11px;
  color: #c9dacf;
  margin-top: 5px;
  max-width: 260px;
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
  bottom: 16%;
  left: 18px;
  border-left: 3px solid #8acfd7;
  max-width: min(360px, calc(100vw - 36px));
  box-sizing: border-box;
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
    top: calc(66px + env(safe-area-inset-top));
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

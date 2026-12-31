<template>
  <div
    v-if="legend"
    class="water-legend"
    :class="{ field: !building, intake: building && placingExtractor }"
    data-testid="water-survey-legend"
  >
    <template v-if="placingExtractor">Intake outline</template>
    <template v-else-if="!readings.length">Scan nearby terrain to reveal deposits</template>
    <template v-else>
      <span v-if="best !== null" class="wet">Water · best {{ best.toFixed(1) }} L</span>
      <span v-if="iron" class="iron">Iron Ore</span>
      <span v-if="silica" class="silica">Silica Ore</span>
    </template>
  </div>
  <div v-if="tip" class="survey-tip" role="tooltip" data-testid="survey-tip" :style="tip.style">
    <div v-for="reading in tip.hits" :key="reading.id">
      <ResourceItemIcon :item="reading.item" decorative />
      <span
        >{{ getItemDisplayName(reading.item) }}<br /><b
          >{{ reading.item === 'water' ? reading.left.toFixed(1) + ' L' : reading.left }} left</b
        ></span
      >
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { Color3, Matrix, MeshBuilder, Vector3, type LinesMesh, type Scene } from '@babylonjs/core';
import {
  activeOreFrame,
  orePointInFrame,
  orePointToEngine,
  oreToEngine,
} from '@/models/terrain/OreCoordinates';
import { CELL, INTAKE_CELLS } from '@/models/machines/Irrigation';
import { resourceToLocal } from '@/models/machines/Spatial';
import {
  readingsAt,
  waterReading,
  veinReading,
  type SurveyReading,
} from '@/models/terrain/SurveyReadings';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import { surveyLayer } from '@/services/SurveyOverlay';
import { useBuildingStore } from '@/stores/buildingStore';
import { useBuildingInspectorStore } from '@/stores/buildingInspectorStore';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import ResourceItemIcon from './ResourceItemIcon.vue';

const buildings = useBuildingStore(),
  inspector = useBuildingInspectorStore(),
  machines = useMachineStore(),
  colony = useColonyStore(),
  production = useProductionStore(),
  inventory = useInventoryStore();
const best = ref<number | null>(null);
const waterBuilding = (id: string | null | undefined) =>
  id === 'water_tank_01' || id === 'water_extractor_01';
const placingExtractor = computed(
  () => buildings.isPlacing && buildings.selectedBlueprintId === 'water_extractor_01'
);
const scanner = computed(() => inventory.loadout.hand?.id === 'scanner');
const building = computed(() => !!buildings.worldBuild);
const inspectingWater = computed(
  () =>
    (machines.isOpen && waterBuilding(machines.activeBlueprintId)) ||
    waterBuilding(buildings.placedBuildings.find((s) => s.id === inspector.activeId)?.blueprintId)
);
const legend = computed(
  () =>
    placingExtractor.value ||
    (inspectingWater.value && !buildings.isPlacing) ||
    (scanner.value && !building.value)
);
const readings = shallowRef<SurveyReading[]>([]);
const iron = computed(() => readings.value.some((r) => r.item === 'iron_ore'));
const silica = computed(() => readings.value.some((r) => r.item === 'silica_ore'));
let scene: Scene | undefined,
  water: ReturnType<typeof surveyLayer> | undefined,
  ore: ReturnType<typeof surveyLayer> | undefined,
  outline: LinesMesh | undefined;

function clear() {
  water?.dispose();
  ore?.dispose();
  outline?.dispose();
  water = ore = outline = undefined;
  readings.value = [];
  best.value = null;
  dismiss();
}

function update() {
  const live = window.scene;
  if (!live || live.isDisposed || !window.terrainManager || !live.activeCamera) {
    clear();
    return;
  }
  if (scene !== live) {
    clear();
    scene = live;
  }
  const eye = live.activeCamera.globalPosition;
  outline?.dispose();
  outline = undefined;
  const aim = colony.aim ?? buildings.worldAim;
  if (placingExtractor.value && aim && !colony.data.waterFrameBroken) {
    const center = colony.surveyWater(aim),
      context = colony.waterContext();
    const half = CELL * (INTAKE_CELLS + 0.5),
      segments: Vector3[][] = [];
    const corners = [
      [-half, -half],
      [half, -half],
      [half, half],
      [-half, half],
      [-half, -half],
    ];
    for (let side = 0; side < 4; side++)
      for (let i = 0; i < 12; i++) {
        const point = (t: number) => {
          const { x, z } = resourceToLocal(
            {
              x: center.x + corners[side][0] + (corners[side + 1][0] - corners[side][0]) * t,
              z: center.z + corners[side][1] + (corners[side + 1][1] - corners[side][1]) * t,
            },
            context
          );
          const ground = window.terrainManager.sampleHeightAtEngine(x, z);
          return ground ? new Vector3(x, ground.y + 0.4, z) : undefined;
        };
        const a = point(i / 12),
          b = point((i + 1) / 12);
        if (a && b) segments.push([a, b]);
      }
    if (segments.length) {
      outline = MeshBuilder.CreateLineSystem('Extractor intake extent', { lines: segments }, live);
      outline.color = new Color3(0.2, 1, 1);
      outline.isPickable = false;
    }
  }

  const cells: SurveyReading[] = [],
    veins: SurveyReading[] = [];
  const spending = colony.data.spent;
  if (!colony.data.waterFrameBroken)
    for (const signal of Object.values(production.data.surveyEquipment?.waterSignals ?? {})) {
      if (signal.frame !== activeOreFrame()) continue;
      const center = orePointToEngine(
        orePointInFrame({ x: signal.x, y: 0, z: signal.z }, signal.frame)
      );
      if (Math.hypot(center.x - eye.x, center.z - eye.z) > 180) continue;
      const cell = waterReading(signal, center, spending);
      if (cell) cells.push(cell);
    }
  const state = production.data.ore;
  if (state && (building.value || scanner.value))
    for (const deposit of Object.values(state.deposits)) {
      const center = oreToEngine(deposit);
      if (!center || Math.hypot(center.x - eye.x, center.z - eye.z) > 180) continue;
      const vein = veinReading(state, deposit.id, center);
      if (vein) veins.push(vein);
    }
  best.value = cells.length ? Math.max(...cells.map((c) => c.left)) : null;
  // ConstructionIce already owns the extractor's toggleable map in 3D.
  if (building.value && placingExtractor.value) cells.length = 0;
  readings.value = [...veins, ...cells];
  if (cells.length) {
    water ??= surveyLayer(live, true);
    water.update(cells, scanner.value || inspectingWater.value || placingExtractor.value);
  } else {
    water?.dispose();
    water = undefined;
  }
  if (veins.length) {
    ore ??= surveyLayer(live, false);
    ore.update(veins, scanner.value);
  } else {
    ore?.dispose();
    ore = undefined;
  }
  if (pointer && !frame) locate();
}

// Observe existing ground gestures without intercepting camera, placement or selection inputs.
const tip = shallowRef<{ hits: SurveyReading[]; style: { left: string; top: string } }>();
let pointer: PointerEvent | undefined,
  touch: PointerEvent | undefined,
  frame = 0,
  timeout = 0;
function dismiss() {
  cancelAnimationFrame(frame);
  clearTimeout(timeout);
  frame = 0;
  pointer = undefined;
  tip.value = undefined;
}
const groundSelector = '.world[data-camera="drone"] .surface:not(.targeting)';
function locate() {
  frame = 0;
  if (!pointer || !scene?.activeCamera || !readings.value.length) return dismiss();
  const { clientX: x, clientY: y } = pointer;
  const target = document.elementFromPoint(x, y);
  if (!target?.matches(groundSelector)) return dismiss();
  const ray = scene.createPickingRay(x, y, Matrix.Identity(), scene.activeCamera);
  const hit = window.terrainManager?.raycastTerrainFast(ray, 240);
  const hits = hit && readingsAt(readings.value, hit.point);
  if (!hits?.length) return dismiss();
  // An SVG footprint ignores pointer events, so ground hit tests alone cannot protect its
  // ring, heading grip or caption. Keep the readout beside them during placement.
  const height = hits.length * 44 + 10;
  const width = 144;
  const center = Math.max(8, Math.min(x - width / 2, innerWidth - width - 8));
  const preview = Array.from(
    target.querySelectorAll('.footprint > polygon, .footprint > g'),
    (element) => element.getBoundingClientRect()
  );
  const positions = [];
  if (preview.length) {
    const top = Math.max(8, Math.min(y - height / 2, innerHeight - height - 8));
    positions.push(
      { left: Math.max(x, ...preview.map((p) => p.right)) + 12, top },
      { left: Math.min(x, ...preview.map((p) => p.left)) - width - 12, top }
    );
  }
  for (const top of [y - height - 12, y + 18])
    for (const left of [center, x - width - 12, x + 12]) positions.push({ left, top });
  const position = positions.find(
    ({ left, top }) =>
      !preview.some(
        (p) =>
          p.left < left + width + 4 &&
          p.right > left - 4 &&
          p.top < top + height + 4 &&
          p.bottom > top - 4
      ) &&
      [left, left + width].every((px) =>
        [top, top + height].every((py) => document.elementFromPoint(px, py) === target)
      )
  );
  if (!position) return dismiss();
  const { left, top } = position;
  tip.value = { hits, style: { left: left + 'px', top: top + 'px' } };
}
function observe(event: PointerEvent) {
  if (!readings.value.length) return;
  if (event.type === 'pointerdown') {
    touch =
      event.pointerType === 'touch' &&
      event.isPrimary &&
      event.target instanceof Element &&
      event.target.matches(groundSelector)
        ? event
        : undefined;
    return dismiss();
  }
  if (event.pointerType === 'touch') {
    if (!touch || touch.pointerId !== event.pointerId) return;
    if (Math.hypot(touch.clientX - event.clientX, touch.clientY - event.clientY) > 6)
      touch = undefined;
    if (!touch || event.type !== 'pointerup') return;
    touch = undefined;
    timeout = window.setTimeout(dismiss, 3500);
  } else if (event.buttons || event.type !== 'pointermove') return;
  pointer = event;
  if (!frame) frame = requestAnimationFrame(locate);
}
watch(
  [building, scanner, inspectingWater, placingExtractor],
  (_, __, cleanup) => {
    if (!building.value && !legend.value) return;
    update();
    const timer = window.setInterval(update, 1000);
    const events = new AbortController();
    if (building.value) {
      const options = { capture: true, passive: true, signal: events.signal };
      window.addEventListener('pointermove', observe, options);
      window.addEventListener('pointerdown', observe, options);
      window.addEventListener('pointerup', observe, options);
      window.addEventListener('pointercancel', dismiss, options);
      window.addEventListener('wheel', dismiss, options);
      window.addEventListener('blur', dismiss, options);
      // Lifting a finger ends hover immediately, but its tap reading stays briefly.
      document.documentElement.addEventListener(
        'pointerleave',
        (event) => {
          if (event.pointerType !== 'touch') dismiss();
        },
        options
      );
    }
    cleanup(() => {
      window.clearInterval(timer);
      events.abort();
      clear();
    });
  },
  { immediate: true }
);
</script>
<style scoped>
.water-legend {
  position: absolute;
  top: 70px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 7;
  padding: 6px 10px;
  border-radius: 5px;
  background: #102331e8;
  color: #e0f2f6;
  font: 12px system-ui;
  text-transform: none;
  letter-spacing: normal;
  pointer-events: none;
  text-align: center;
}
/* Keep the key on the visible map beside the building inspector. */
:global(.world.has-inspector ~ .water-legend) {
  left: calc(50% - 224px);
}
@media (max-width: 940px) {
  :global(.world.has-inspector ~ .water-legend) {
    top: 10px;
    max-width: calc(100vw - 470px);
  }
}
@media (orientation: portrait) and (max-width: 820px) {
  :global(.world.has-inspector:has(.building-inspector:not(.collapsed)) ~ .water-legend) {
    display: none;
  }
}

@media (pointer: coarse) and (min-width: 620px) {
  .water-legend.field {
    top: max(12px, env(safe-area-inset-top));
    width: max-content;
  }
}
@media (pointer: coarse) and (max-width: 619px) {
  .water-legend.field {
    top: calc(max(8px, env(safe-area-inset-top)) + 138px);
    width: max-content;
    max-width: calc(100vw - 40px);
  }
}
@media (orientation: landscape) and (max-width: 950px) {
  .water-legend.intake {
    left: 40%;
  }
}
@media (orientation: landscape) and (max-width: 760px),
  (orientation: portrait) and (max-width: 580px) {
  .water-legend.intake {
    top: calc(max(6px, env(safe-area-inset-top)) + 172px);
    left: max(8px, env(safe-area-inset-left));
    transform: none;
  }
}
.water-legend span + span {
  margin-left: 12px;
}
.iron,
.silica {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.iron::before,
.silica::before {
  content: '';
  width: 10px;
  height: 10px;
  border: 2px solid;
  border-radius: 50%;
}
.iron {
  color: #ffb754;
}
.silica {
  color: #dfaeff;
}
.silica::before {
  border-style: dashed;
}
.survey-tip {
  pointer-events: none;
  position: fixed;
  z-index: 144;
  padding: 4px 8px;
  width: 144px;
  box-sizing: border-box;
  background: #102331f5;
  color: #e3f0f7;
  font: 14px/1.25 system-ui;
  font-variant-numeric: tabular-nums;
  letter-spacing: normal;
  text-transform: none;
  border: 1px solid #9ed7dd;
  border-radius: 8px;
}
.survey-tip > div {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 44px;
}
.survey-tip b {
  color: #89e3e7;
}
.wet {
  color: #83efff;
}
</style>

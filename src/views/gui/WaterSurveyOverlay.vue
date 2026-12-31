<template>
  <div v-if="active && !(placingExtractor && buildings.worldBuild)" class="water-legend" data-testid="water-survey-legend">
    Surveyed buried water · <span class="dry">dry</span> → <span class="wet">more water</span>
    <small v-if="best !== null">Best nearby surveyed cell: {{ best.toFixed(1) }} L</small>
    <small v-else>Scan nearby ground to reveal water cells</small>
    <small v-if="placingExtractor">Only scanned cells are colored · the outline shows extractor reach</small>
    <small v-else>Only scanned cells are shown · brighter cyan means more water</small>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  Color3,
  Mesh,
  MeshBuilder,
  StandardMaterial,
  Vector3,
  VertexData,
  type LinesMesh,
  type Scene,
} from '@babylonjs/core';
import { activeOreFrame, orePointInFrame, orePointToEngine } from '@/models/terrain/OreCoordinates';
import { survey, CELL, INTAKE_CELLS } from '@/models/machines/Irrigation';
import { resourceToLocal } from '@/models/machines/Spatial';
import { useBuildingStore } from '@/stores/buildingStore';
import { useBuildingInspectorStore } from '@/stores/buildingInspectorStore';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
const buildings = useBuildingStore(),
  inspector = useBuildingInspectorStore(),
  machines = useMachineStore(),
  colony = useColonyStore(),
  production = useProductionStore(),
  inventory = useInventoryStore();
const best = ref<number | null>(null);
const waterBuilding = (id: string | null | undefined) =>
  id === 'water_tank_01' || id === 'water_extractor_01';
const placingExtractor = computed(() => buildings.isPlacing && buildings.selectedBlueprintId === 'water_extractor_01');
const active = computed(
  () =>
    placingExtractor.value ||
    inventory.loadout.hand?.id === 'scanner' ||
    (machines.isOpen && waterBuilding(machines.activeBlueprintId)) ||
    waterBuilding(buildings.placedBuildings.find((s) => s.id === inspector.activeId)?.blueprintId)
);
let scene: Scene | undefined,
  mesh: Mesh | undefined,
  outline: LinesMesh | undefined,
  material: StandardMaterial | undefined,
  timer: ReturnType<typeof setInterval> | undefined;
function clear() {
  mesh?.dispose();
  outline?.dispose();
  material?.dispose();
  mesh = undefined;
  outline = undefined;
  material = undefined;
  best.value = null;
}
function update() {
  const live = window.scene;
  if (!active.value || !live || live.isDisposed || !window.terrainManager) {
    clear();
    return;
  }
  if (scene !== live) {
    clear();
    scene = live;
  }
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const camera = live.activeCamera;
  if (!camera) return;
  const eye = camera.globalPosition;
  outline?.dispose();
  outline = undefined;
  const aim = colony.aim ?? buildings.worldAim;
  if (placingExtractor.value && aim) {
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
          const { x, z } = resourceToLocal({
            x: center.x + corners[side][0] + (corners[side + 1][0] - corners[side][0]) * t,
            z: center.z + corners[side][1] + (corners[side + 1][1] - corners[side][1]) * t,
          }, context);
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
  let highest: number | null = null;
  for (const signal of Object.values(production.data.surveyEquipment?.waterSignals ?? {})) {
    if (signal.frame !== activeOreFrame()) continue;
    const center = orePointToEngine(
      orePointInFrame({ x: signal.x, y: 0, z: signal.z }, signal.frame)
    );
    if (Math.hypot(center.x - eye.x, center.z - eye.z) > 180) continue;
    const [col, row] = signal.key.split(',').map(Number);
    if (!Number.isFinite(col) || !Number.isFinite(row)) continue;
    const left = survey({ x: col * CELL, z: row * CELL }, colony.data.spent).left;
    highest = Math.max(highest ?? 0, left);
    const strength = Math.min(1, left / 48);
    const start = positions.length / 3;
    const points: number[] = [],
      valid: boolean[] = [];
    // Small triangles follow the loaded terrain instead of floating as flat tiles.
    for (let z = 0; z <= 3; z++)
      for (let x = 0; x <= 3; x++) {
        const px = center.x + (x / 3 - 0.5) * CELL,
          pz = center.z + (z / 3 - 0.5) * CELL;
        const ground = window.terrainManager.sampleHeightAtEngine(px, pz);
        valid.push(!!ground);
        points.push(px, ground ? ground.y + 0.25 : 0, pz);
      }
    if (!valid.some(Boolean)) continue;
    positions.push(...points);
    for (let i = 0; i < 16; i++)
      colors.push(0.8 - strength * 0.65, 0.24 + strength * 0.65, 0.15 + strength * 0.85, 1);
    for (let z = 0; z < 3; z++)
      for (let x = 0; x < 3; x++) {
        const a = start + z * 4 + x;
        const local = z * 4 + x;
        if (valid[local] && valid[local + 4] && valid[local + 1]) indices.push(a, a + 4, a + 1);
        if (valid[local + 1] && valid[local + 4] && valid[local + 5])
          indices.push(a + 1, a + 4, a + 5);
      }
  }
  best.value = highest;
  mesh?.dispose();
  mesh = undefined;
  if (!indices.length) return;
  material ??= new StandardMaterial('Surveyed water overlay', live);
  material.disableLighting = true;
  material.alpha = 0.65;
  material.backFaceCulling = false;
  mesh = new Mesh('Surveyed water cells', live);
  mesh.isPickable = false;
  mesh.material = material;
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.colors = colors;
  data.applyToMesh(mesh);
}
onMounted(() => {
  update();
  timer = setInterval(update, 1000);
});
onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
  clear();
});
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
.water-legend small {
  display: block;
  color: #b8d1df;
}
.dry {
  color: #ff9e7e;
}
.wet {
  color: #83efff;
}
</style>

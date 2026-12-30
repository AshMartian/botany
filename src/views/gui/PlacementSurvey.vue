<script setup lang="ts">
import { computed } from 'vue';
import { Vector3 } from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import { polarSurfaceAt } from '@/models/terrain/PolarBiome';
import {
  EXTRACTOR,
  TANK,
  PIPE,
  FARM,
  SEEDER,
  HOSE_RANGE,
  CELL,
  INTAKE_CELLS,
  survey,
  separation,
} from '@/models/machines/Irrigation';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { overlappingPipes } from '@/models/building/UtilityJunction';
import { activeOreFrame } from '@/models/terrain/OreCoordinates';
import { activePlacement } from '@/services/BuildingPlacementService';
import { DOME, soilAt } from '@/models/biology/Biosphere';
import { maxDomeSpacing } from '@/models/biology/DomeSpacing';
import { graftRoute, graftReach } from '@/models/biology/Grafts';

const buildings = useBuildingStore();
const colony = useColonyStore();
const inventory = useInventoryStore();
const production = useProductionStore();

// FieldSurvey already shows its scanner while walking. In the drone view query
// only the resource used by the selected machine, at the snapped preview.
const stock = computed(() => {
  const aim = colony.aim ?? buildings.worldAim;
  if (!buildings.isPlacing || !aim) return '';
  if (buildings.selectedBlueprintId === EXTRACTOR) {
    if (colony.data.waterFrameBroken)
      return 'Water survey unavailable · restore the water coordinates.';
    const ice = colony.surveyWater(aim);
    const known = production.data.surveyEquipment?.waterSignals ?? {};
    const cells = [];
    for (let z = -INTAKE_CELLS; z <= INTAKE_CELLS; z++)
      for (let x = -INTAKE_CELLS; x <= INTAKE_CELLS; x++) {
        const cell = survey({ x: ice.x + x * CELL, z: ice.z + z * CELL }, colony.data.spent);
        if (known[activeOreFrame() + '/' + cell.key]) cells.push(cell);
      }
    if (!cells.length) return 'No surveyed cells in reach · Scan nearby ground first.';
    const total = cells.reduce((sum, cell) => sum + cell.left, 0);
    const richest = cells.reduce((best, cell) => (cell.left > best.left ? cell : best));
    return (
      'Surveyed in reach: ' +
      total.toFixed(1) +
      ' L across ' +
      cells.length +
      ' / 9 cells · Best ' +
      richest.left.toFixed(1) +
      ' L' +
      (cells.length < 9 ? ' · Scan remaining cells' : '')
    );
  }
  if (buildings.selectedBlueprintId === 'polar_harvester_01') {
    const point = WorldManager.toGlobal(new Vector3(aim.x, 0, aim.z));
    const polar = polarSurfaceAt(point, inventory.polarSpent);
    if (polar.kind === 'frozen_co2') return 'Exposed CO₂ frost · ' + polar.co2.left + ' kg';
    if (polar.kind === 'water_ice') return 'Exposed water ice · ' + polar.water.left + ' kg';
    return 'No exposed polar ice at this location.';
  }
  return '';
});
const line = computed(() => {
  const aim = colony.aim,
    type = buildings.selectedBlueprintId;
  if (buildings.isPlacing && aim && type === DOME) {
    const bio = production.data.biology;
    const { quality } = soilAt(bio, WorldManager.toGlobal(new Vector3(aim.x, 0, aim.z)));
    const label = 'Soil ' + Math.round(quality * 100) + '%';
    const ghost = activePlacement()?.getGhostMesh();
    if (!ghost?.rotationQuaternion || !buildings.canPlace) return label;
    const preview = {
      id: 'dome-preview',
      blueprintId: DOME,
      placedByPlayerId: '',
      position: { ...aim, y: ghost.position.y },
      rotation: ghost.rotationQuaternion,
    };
    let nearby = false;
    for (const other of buildings.placedBuildings) {
      if (other.blueprintId !== DOME || bio?.beds[other.id]?.health === 0) continue;
      const d = Math.hypot(aim.x - other.position.x, aim.z - other.position.z);
      if (d > graftReach) continue;
      if (d <= maxDomeSpacing)
        return label + ' · Shared roof as domes grow (' + d.toFixed(1) + ' m)';
      nearby = true;
      if (graftRoute(preview, other, buildings.placedBuildings, production.data.lines ?? []))
        return label + ' · Can join neighbour at maturity (' + d.toFixed(1) + ' m)';
    }
    return (
      label +
      (nearby
        ? ' · Align side walls and clear the route'
        : ' · Overlap at 12–16.6 m or link at 26–34 m')
    );
  }
  if (
    !buildings.isPlacing ||
    !aim ||
    !type ||
    ![PIPE, EXTRACTOR, SEEDER, TANK, FARM].includes(type)
  )
    return '';
  if (type === PIPE) {
    const cuts = overlappingPipes(aim, buildings.placedBuildings, production.data.lines ?? []);
    if (cuts.length)
      return buildings.worldBuild
        ? ''
        : 'Connects ' + cuts.length + (cuts.length === 1 ? ' pipe' : ' pipes');
  }
  // Match the three-dimensional hose distance used when routing water on slopes.
  const ghost = activePlacement()?.getGhostMesh();
  if (!ghost) return '';
  const position = { ...aim, y: ghost.position.y };
  let closest = Infinity;
  for (const site of buildings.placedBuildings) {
    if (colony.data.disabled[site.id]) continue;
    if (
      site.blueprintId === PIPE ||
      site.blueprintId === TANK ||
      (site.blueprintId === EXTRACTOR && type !== EXTRACTOR)
    )
      closest = Math.min(closest, separation(position, site.position));
  }
  if (!Number.isFinite(closest))
    return type === EXTRACTOR
      ? 'Add a tank or pipe junction within ' + HOSE_RANGE + ' m.'
      : 'Build a pump or junction to start a line.';
  return 'Nearest connection ' + closest.toFixed(1) + ' m · ' + HOSE_RANGE + ' m hose reach';
});
</script>
<template>
  <div
    v-if="stock || line"
    class="details"
    :class="{ survey: buildings.worldBuild }"
    data-testid="placement-survey"
  >
    <b v-if="stock">{{ stock }}</b>
    <span v-if="line">{{ line }}</span>
  </div>
</template>
<style scoped>
.survey {
  display: grid;
  gap: 2px;
  margin: 8px 16px;
  padding-left: 9px;
  border-left: 2px solid #82e2f7;
  color: #c1d7e3;
  overflow-wrap: anywhere;
  font: 13px/1.4 system-ui;
}
.survey b {
  color: #a4efff;
  font-weight: 600;
}
@media (pointer: coarse), (max-width: 820px) {
  .survey {
    margin: 6px 12px;
    font-size: 12px;
  }
}
</style>

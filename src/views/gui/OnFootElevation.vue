<script setup lang="ts">
import { computed } from 'vue';
import { useBuildHeightStore } from '@/stores/buildHeightStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { activePlacement } from '@/services/BuildingPlacementService';
import { useBuildHeightReferences } from './useBuildHeightReferences';
import BuildHeightControl from './BuildHeightControl.vue';
import ElevationHandle from './ElevationHandle.vue';
const height = useBuildHeightStore(),
  buildings = useBuildingStore();
useBuildHeightReferences();
const anchor = computed(() =>
  height.enabled && !height.fixed ? activePlacement()?.heightControl() : undefined
);
let before = { mode: height.mode, level: height.level, reference: height.reference };
function editing(active: boolean) {
  if (active) before = { mode: height.mode, level: height.level, reference: height.reference };
}
function closeDetails(event: KeyboardEvent) {
  const details = event.currentTarget as HTMLDetailsElement;
  if (event.key === 'Escape' && details.open) {
    details.open = false;
    event.preventDefault();
    event.stopPropagation();
  }
}
function cancel() {
  if (!buildings.isPlacing) return;
  height.$patch(before);
  height.quoting = true;
}
</script>
<template>
  <details v-if="height.enabled" class="on-foot-height" @keydown="closeDetails">
    <summary>Offset {{ (height.target - height.ground).toFixed(2) }} m</summary>
    <BuildHeightControl :disabled="buildings.isPlacementPending" />
  </details>
  <Teleport to="body"
    ><ElevationHandle
      :anchor="anchor"
      overlay
      :value="height.target"
      label="building"
      :disabled="buildings.isPlacementPending"
      @change="height.setBase"
      @editing="editing"
      @cancel="cancel"
  /></Teleport>
</template>
<style scoped>
.on-foot-height {
  padding: 0 8px;
  color: #d5f5fc;
  background: #0a202bf2;
  border: 1px solid #477482;
  border-radius: 8px;
  font: 13px system-ui;
  letter-spacing: normal;
  text-transform: none;
  box-sizing: border-box;
  min-width: 0;
}
summary {
  min-height: 44px;
  display: list-item;
  line-height: 44px;
  list-style-type: disclosure-closed;
  cursor: pointer;
  white-space: nowrap;
  letter-spacing: normal;
  text-transform: none;
}
details[open] > summary {
  list-style-type: disclosure-open;
}
</style>

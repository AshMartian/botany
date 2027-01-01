<script setup lang="ts">
import { computed } from 'vue';
import { useBuildHeightStore } from '@/stores/buildHeightStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { activePlacement } from '@/services/BuildingPlacementService';
import { useBuildHeightReferences } from './useBuildHeightReferences';
import BuildHeightControl from './BuildHeightControl.vue';
import ElevationHandle from './ElevationHandle.vue';
const height = useBuildHeightStore(), buildings = useBuildingStore();
useBuildHeightReferences();
const anchor = computed(() => height.enabled && !height.fixed ? activePlacement()?.heightControl() : undefined);
let before = { mode: height.mode, level: height.level, reference: height.reference };
function editing(active: boolean) { if (active) before = { mode: height.mode, level: height.level, reference: height.reference }; }
function cancel() { height.$patch(before); height.quoting = true; }
</script>
<template>
  <details v-if="height.enabled" class="on-foot-height">
    <summary>Height {{ (height.target-height.ground).toFixed(2) }} m</summary>
    <BuildHeightControl :disabled="buildings.isPlacementPending" />
  </details>
  <Teleport to="body"><ElevationHandle :anchor="anchor" :value="height.target" label="building"
    :disabled="buildings.isPlacementPending" @change="height.setBase" @editing="editing" @cancel="cancel" /></Teleport>
</template>
<style scoped>
.on-foot-height { padding:0 8px; color:#d5f5fc; background:#0a202bf2; border:1px solid #477482; border-radius:8px; font:13px system-ui; }
summary { min-height:44px; display:flex; align-items:center; cursor:pointer; }
</style>

<script setup lang="ts">
import { computed } from 'vue';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
import { quarryArea } from '@/models/terrain/QuarryPlan';
import WorldBuildIcon from './WorldBuildIcon.vue';
import MineManage from './MineManage.vue';
const props = defineProps<{ site: PlacedBuildingData }>();
const buildings = useBuildingStore(),
  production = useProductionStore(),
  machines = useMachineStore();
const unit = computed(() => production.data.units[props.site.id]);
const locked = computed(
  () =>
    !production.ready ||
    buildings.isPlacementPending ||
    buildings.isPlacing ||
    !!buildings.worldBuild?.moving ||
    !!(unit.value?.borer || unit.value?.drill?.item || unit.value?.goalDrill)
);
function open() {
  if (locked.value) return;
  const returnToWorld = !!buildings.worldBuild;
  buildings.enterWorldBuild(props.site.id);
  if (buildings.worldBuild) {
    buildings.worldBuild.focusId = props.site.id;
    buildings.worldBuild.quarryReturn = returnToWorld;
    buildings.worldBuild.quarryId = props.site.id;
    machines.closeMachine();
  }
}
</script>
<template>
  <div class="quarry-management" data-testid="quarry-management">
    <button type="button" data-testid="quarry-boundary" :disabled="locked" @click="open">
      <WorldBuildIcon name="terrain" />Dig boundary
    </button>
    <p v-if="unit?.quarryPlan">
      {{ quarryArea(unit.quarryPlan).toFixed(0) }} m² surface opening · digs away from base
    </p>
    <p v-else>Plan a sloped quarry and estimate its yield.</p>
    <MineManage :id="site.id" />
  </div>
</template>
<style scoped>
.quarry-management {
  display: grid;
  gap: 6px;
  justify-items: start;
}
button {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 8px 12px;
  color: #e3f0f7;
  background: #18394c;
  border: 1px solid #688e9f;
  border-radius: 5px;
}
p {
  margin: 0;
  color: #c0d5de;
  font-size: 13px;
}
</style>

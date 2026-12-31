<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
import { useTerrCControlStore } from '@/stores/terrCControlStore';
import { useMineStore } from '@/stores/mineStore';
import { oreApproachIssue } from '@/models/machines/OreDrill';
import { terrCWorkSite } from '@/models/machines/TerrCLocal';
import { bufferCapacity, stockSize } from '@/models/machines/Production';
import { sceneGroundNavigation } from '@/services/RoverService';
import type { BuildingInspectorTab } from '@/stores/buildingInspectorStore';
const props = defineProps<{ id: string }>();
const emit = defineEmits<{ navigate: [tab: BuildingInspectorTab] }>();
const buildings = useBuildingStore(),
  production = useProductionStore(),
  machines = useMachineStore();
const revision = ref(0);
let timer: ReturnType<typeof setInterval>;
onMounted(() => {
  timer = setInterval(() => revision.value++, 500);
});
onBeforeUnmount(() => clearInterval(timer));
const feedback = computed(() => {
  revision.value;
  const unit = production.data.units[props.id],
    home = buildings.placedBuildings.find((s) => s.id === props.id);
  if (!production.ready || !home) return { text: 'Loading Terr-C…' };
  const mines = useMineStore();
  if (mines.siteId === props.id && mines.error) return { text: mines.message, dismiss: true };
  if (!machines.isMachineEnabled(props.id))
    return { text: 'Terr-C is paused. Resume it below to work.' };
  if (!machines.isMachinePowered(props.id, 'excavator_01'))
    return {
      text: 'No power · restore the home dock’s supply.',
      action: 'Check power',
      tab: 'connections' as const,
    };
  if (unit?.condition === 0)
    return { text: 'Terr-C needs repair.', action: 'Service Terr-C', tab: 'manage' as const };
  if (unit?.mine?.lift?.blocked)
    return {
      text: unit.mine.lift.status || 'Check the mine lift',
      action: 'Inspect lift',
      tab: 'manage' as const,
    };
  if (unit && stockSize(unit.stock) >= bufferCapacity('excavator_01'))
    return {
      text: 'Home storage full · unload it to keep digging.',
      action: 'Open inventory',
      tab: 'inventory' as const,
    };
  if (unit?.terrC && unit.terrC.phase !== 'working')
    return { text: unit.status || 'Returning home' };
  if (unit?.oreDepositId && !unit.borer && window.scene) {
    const nav = sceneGroundNavigation(window.scene, true);
    const site = terrCWorkSite(home, unit, nav.engineOrigin);
    const issue = oreApproachIssue(
      site,
      production.data,
      unit,
      nav,
      new Map(buildings.placedBuildings.map((s) => [s.id, s]))
    );
    if (issue) return { text: issue, drive: !unit.drill?.travel && !unit.drill?.item };
  }
  return { text: unit?.status || 'Home ready · select a collection target' };
});
</script>
<template>
  <div class="terr-c-status" data-testid="terr-c-status">
    <p role="status">{{ feedback.text }}</p>
    <button v-if="feedback.dismiss" type="button" @click="useMineStore().error = false">
      Dismiss message
    </button>
    <button v-if="feedback.tab" type="button" @click="emit('navigate', feedback.tab)">
      {{ feedback.action }}
    </button>
    <button
      v-else-if="feedback.drive"
      type="button"
      @click="useTerrCControlStore().open(id, 'tracks')"
    >
      Choose work position
    </button>
  </div>
</template>
<style scoped>
.terr-c-status {
  flex-shrink: 0;
  border-bottom: 1px solid #426575;
  padding: 8px 12px;
  background: #112a37;
  color: #e8c997;
  font-size: 14px;
}
p {
  margin: 0;
  line-height: 1.4;
}
button {
  margin-top: 6px;
  min-height: 44px;
  padding: 8px 12px;
  border: 1px solid #6892a5;
  border-radius: 7px;
  background: #214b60;
  color: #eff9ff;
  font: inherit;
  cursor: pointer;
}
</style>

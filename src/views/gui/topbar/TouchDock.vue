<template>
  <nav v-show="!blocked" class="touch-dock" aria-label="Touch shortcuts">
    <button aria-label="Open mission menu" @click="app.setMenuOpen(true)">
      <WorldBuildIcon name="menu" />
      Menu
    </button>
    <button aria-label="Open orbital atlas" @click="app.setMapOpen(true)">
      <WorldBuildIcon name="orbit" />
      Atlas
    </button>
    <button
      aria-label="Open performance panel"
      :class="{ recording: performance.recording }"
      @click="performance.panelOpen = true"
    >
      <WorldBuildIcon name="performance" />
      {{ performance.recording ? 'REC' : 'Perf' }}
    </button>
    <button aria-label="Inventory" @click="inventory.toggleInventory()">
      <WorldBuildIcon name="pack" />
      Pack
    </button>
    <button @click="buildings.openConstruction()">
      <WorldBuildIcon name="structures" />
      {{ buildings.isPlacing ? 'Drone' : 'Build' }}
    </button>
    <button @click="machine.openWorkshop()">
      <WorldBuildIcon name="robot" />
      Terr-A
    </button>
    <button aria-label="Equip scanner" :aria-pressed="inventory.loadout.hand?.id === 'scanner'" @click="survey.equipScanner()">
      <WorldBuildIcon name="ice" />
      Scan
    </button>
  </nav>
</template>
<script setup lang="ts">
import WorldBuildIcon from '../WorldBuildIcon.vue';
import { computed } from 'vue';
import { isGameplayInputBlocked } from '@/models/playerSelf/ControllerJoystick';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import {useSurveyToolStore} from '@/stores/surveyToolStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useAppStore } from '@/stores/appStore';
import { usePerformanceStore } from '@/stores/performanceStore';

const app = useAppStore(),
  performance = usePerformanceStore(),
  inventory = useInventoryStore(),
  buildings = useBuildingStore(),
  machine = useMachineStore(),
  colony = useColonyStore(), survey=useSurveyToolStore();
const blocked = computed(isGameplayInputBlocked);
</script>
<style scoped>
.touch-dock {
  display: grid;
  grid-template-columns: repeat(7, minmax(44px, 1fr));
  width: min(100%, 420px);
  background: #091b29e8;
  border: 1px solid #aedffb50;
  box-sizing: border-box;
  box-shadow: 0 3px 14px #06101c38;
  border-radius: 16px;
}
button {
  border: 0;
  padding: 0;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 2px;
  height: 50px;
  font:
    500 11px/1.2 system-ui,
    sans-serif;
  color: #e5f6ff;
  background: transparent;
  border-radius: 14px;
  letter-spacing: normal;
  position: relative;
}
button:nth-child(4)::before {
  content: '';
  position: absolute;
  left: 0;
  top: 20%;
  height: 60%;
  border-left: 1px solid #aedffb42;
}
button:focus-visible {
  outline: 2px solid #a3f5ff;
  outline-offset: -2px;
}
button:active,
button[aria-pressed='true'] {
  color: #071e29;
  background: #95edff;
}
svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
  color: #9de8f8;
}
button:active svg,
button[aria-pressed='true'] svg {
  color: inherit;
}
.recording {
  color: #ffb4a3;
}
.recording svg {
  color: inherit;
}
</style>

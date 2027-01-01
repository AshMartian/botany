<template>
  <div v-show="!blocked" class="touch-dock no_focus_game" @keydown.esc.stop="closeNavigation">
    <div
      class="touch-hud-handle"
      :class="{ expanded: buildings.isPlacing || !app.touchNavigationOpen }"
      aria-label="Construction, map and navigation"
    >
      <button
        v-if="buildings.isPlacing"
        aria-label="Switch to drone view"
        :disabled="buildings.isPlacementPending"
        @click="activate(() => buildings.openConstruction())"
      >
        <WorldBuildIcon name="drone" />Drone
      </button>
      <button
        v-else-if="!app.touchNavigationOpen"
        aria-label="Open construction"
        @click="activate(() => buildings.openConstruction())"
      >
        <WorldBuildIcon name="structures" />Build
      </button>
      <button
        :aria-label="app.miniMapExpanded ? 'Hide local map' : 'Show local map'"
        :aria-pressed="app.miniMapExpanded"
        @click="toggleMap"
      >
        <WorldBuildIcon name="plan" />
        Map
      </button>
      <button
        ref="navigationButton"
        aria-label="Open navigation"
        aria-controls="touch-navigation"
        :aria-expanded="app.touchNavigationOpen"
        @click="app.touchNavigationOpen = !app.touchNavigationOpen"
      >
        <WorldBuildIcon :name="app.touchNavigationOpen ? 'cancel' : 'menu'" />
        {{ app.touchNavigationOpen ? 'Close' : 'Menu' }}
      </button>
    </div>
    <button
      v-if="app.miniMapExpanded && !app.touchNavigationOpen"
      class="local-map-button"
      aria-label="Local map · Open navigation"
      @click="app.touchNavigationOpen = true"
    >
      <span class="map-caption">Navigate ›</span>
    </button>
    <nav
      v-if="app.touchNavigationOpen"
      id="touch-navigation"
      class="touch-navigation"
      aria-label="Touch shortcuts"
    >
      <button
        :aria-label="`Player camera, View: ${camera.label}`"
        :aria-pressed="camera.mode === 'first-person'"
        :disabled="
          camera.saving || ship.piloting || ship.boarding || ship.disembarking || ship.watching
        "
        @click="activate(() => camera.toggleMode())"
      >
        <WorldBuildIcon :name="camera.mode === 'first-person' ? 'helmet' : 'portrait'" />
        View: {{ camera.mode === 'first-person' ? 'First' : 'Third' }}
      </button>
      <button aria-label="Open orbital atlas" @click="activate(() => app.setMapOpen(true))">
        <WorldBuildIcon name="orbit" />Atlas
      </button>
      <button
        aria-label="Open quest journal"
        @click="activate(() => guidance.openJournal(undefined, 'list'))"
      >
        <WorldBuildIcon name="plan" />Quests
      </button>
      <button aria-label="Inventory" @click="activate(() => inventory.toggleInventory())">
        <WorldBuildIcon name="pack" />Pack
      </button>
      <button
        v-if="!buildings.isPlacing"
        aria-label="Open construction"
        @click="activate(() => buildings.openConstruction())"
      >
        <WorldBuildIcon name="structures" />Build
      </button>
      <button
        v-if="!buildings.isPlacing"
        aria-label="Open Terr-A workshop"
        @click="activate(() => machine.openWorkshop())"
      >
        <WorldBuildIcon name="robot" />Terr-A
      </button>
      <button
        v-if="!buildings.isPlacing"
        aria-label="Equip scanner"
        :aria-pressed="inventory.loadout.hand?.id === 'scanner'"
        @click="activate(() => survey.equipScanner())"
      >
        <WorldBuildIcon name="ice" />Scan
      </button>
      <button
        aria-label="Open performance panel"
        :class="{ recording: performance.recording }"
        @click="activate(() => (performance.panelOpen = true))"
      >
        <WorldBuildIcon name="performance" />{{ performance.recording ? 'REC' : 'Perf' }}
      </button>
      <button aria-label="Open mission menu" @click="activate(() => app.setMenuOpen(true))">
        <WorldBuildIcon name="menu" />Mission
      </button>
    </nav>
    <p v-if="camera.storageMessage" class="camera-error" role="alert">
      {{ camera.storageMessage }}
      <button :disabled="camera.saving" @click="activate(() => camera.toggleMode())">
        {{ camera.saving ? 'Saving…' : 'Retry' }}
      </button>
    </p>
  </div>
</template>
<script setup lang="ts">
import WorldBuildIcon from '../WorldBuildIcon.vue';
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { isGameplayInputBlocked } from '@/models/playerSelf/ControllerJoystick';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useSurveyToolStore } from '@/stores/surveyToolStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { useAppStore } from '@/stores/appStore';
import { usePerformanceStore } from '@/stores/performanceStore';
import { usePlayerCameraStore } from '@/stores/playerCameraStore';
import { useStarshipStore } from '@/stores/starshipStore';

const app = useAppStore(),
  camera = usePlayerCameraStore(),
  ship = useStarshipStore(),
  guidance = useGuidanceStore(),
  performance = usePerformanceStore(),
  inventory = useInventoryStore(),
  buildings = useBuildingStore(),
  machine = useMachineStore(),
  survey = useSurveyToolStore();
const blocked = computed(isGameplayInputBlocked);
const navigationButton = ref<HTMLButtonElement>();
function closeNavigation() {
  app.touchNavigationOpen = false;
  navigationButton.value?.focus({ preventScroll: true });
}
function escapeNavigation(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !app.touchNavigationOpen) return;
  event.preventDefault();
  event.stopPropagation();
  closeNavigation();
}
onMounted(() => window.addEventListener('keydown', escapeNavigation, true));
onBeforeUnmount(() => window.removeEventListener('keydown', escapeNavigation, true));
function toggleMap() {
  app.miniMapExpanded = !app.miniMapExpanded;
  app.touchNavigationOpen = false;
}
function activate(action: () => unknown) {
  app.touchNavigationOpen = false;
  action();
}
watch(blocked, (value) => {
  if (value) app.touchNavigationOpen = false;
});
</script>
<style scoped>
.touch-dock {
  display: flex;
  align-items: flex-end;
  flex-direction: column;
  gap: 8px;
  pointer-events: none;
}
.touch-hud-handle,
.touch-navigation {
  background: #091b29ed;
  border: 1px solid #aedffb50;
  box-sizing: border-box;
  box-shadow: 0 3px 14px #06101c38;
  border-radius: 14px;
}
.touch-hud-handle {
  display: flex;
  width: 108px;
  overflow: hidden;
}
button {
  border: 0;
  padding: 4px;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 2px;
  min-width: 44px;
  min-height: 44px;
  font:
    500 11px/1.2 system-ui,
    sans-serif;
  color: #e5f6ff;
  background: transparent;
  border-radius: 12px;
  letter-spacing: normal;
  pointer-events: auto;
  touch-action: manipulation;
}
.touch-hud-handle button {
  flex: 1;
}
.touch-hud-handle button + button {
  border-left: 1px solid #aedffb32;
}
.touch-navigation {
  width: clamp(156px, 40vw, 220px);
  padding: 4px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  animation: reveal-navigation 140ms ease-out;
}
.touch-navigation button {
  min-height: 48px;
}
.camera-error {
  max-width: 220px;
  margin: 0;
  padding: 8px;
  color: #ffd1be;
  background: #091b29ed;
  border: 1px solid #aedffb50;
  border-radius: 8px;
  font:
    12px/1.4 system-ui,
    sans-serif;
  pointer-events: auto;
}
.camera-error button {
  display: inline-grid;
  padding: 4px 12px;
}
.camera-error button:disabled {
  opacity: 0.55;
}
.touch-hud-handle.expanded {
  width: 156px;
}
.touch-hud-handle button:disabled {
  opacity: 0.55;
}
.local-map-button {
  width: 72px;
  height: 72px;
  padding: 0;
  position: relative;
  background: transparent;
  justify-content: stretch;
  align-content: end;
  border-radius: 12px;
}
.map-caption {
  width: 100%;
  box-sizing: border-box;
  background: #091b29d9;
  color: #e5f6ff;
  font-size: 10px;
  padding: 3px 2px;
  border-radius: 0 0 11px 11px;
}
button:focus-visible {
  outline: 2px solid #a3f5ff;
  outline-offset: -2px;
}
button:active,
button[aria-pressed='true'],
button[aria-expanded='true'] {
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
button[aria-pressed='true'] svg,
button[aria-expanded='true'] svg {
  color: inherit;
}
.recording {
  color: #ffb4a3;
}
.recording svg {
  color: inherit;
}
@media (orientation: landscape) and (max-height: 540px) {
  .touch-navigation {
    width: min(420px, 48vw);
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
@keyframes reveal-navigation {
  from {
    opacity: 0;
    transform: translateX(8px);
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
}
@media (prefers-reduced-motion: reduce) {
  .touch-navigation {
    animation: none;
  }
}
</style>

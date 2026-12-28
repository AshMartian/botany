<template>
  <div id="top_bar" class="no_focus_game" :class="{ touch: app.isMobile }">
    <TouchDock v-if="app.isMobile" />
    <template v-else>
      <button
        class="mission-menu-button"
        aria-label="Open mission menu"
        @click="app.setMenuOpen(true)"
      >
        <WorldBuildIcon name="menu" />
        <span>Menu</span>
      </button>
      <MapButton />
      <button
        class="mission-menu-button"
        aria-label="Open quest journal"
        @click="guidance.openJournal()"
      >
        Quests <kbd>J</kbd>
      </button>
      <button
        class="mission-menu-button"
        aria-label="Open performance panel"
        @click="performance.panelOpen = true"
      >
        <WorldBuildIcon name="performance" />
        {{ performance.recording ? '● REC' : 'Perf' }}
      </button>
    </template>
    <span id="fps_counter" v-show="showFps"></span>
  </div>
</template>
<script setup lang="ts">
import WorldBuildIcon from '../WorldBuildIcon.vue';
import { usePerformanceStore } from '@/stores/performanceStore';
import { ref } from 'vue';
import { Settings } from '@/models/storage/Settings';
import { useAppStore } from '@/stores/appStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
import TouchDock from './TouchDock.vue';
import MapButton from './MapButton.vue';
const app = useAppStore();
const guidance = useGuidanceStore();
const performance = usePerformanceStore();
const showFps = ref(Settings.getValueByName('show_fps'));
</script>
<style scoped>
#top_bar {
  margin: 0;
  height: auto;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: calc(12px + env(safe-area-inset-top)) max(12px, env(safe-area-inset-right)) 0
    max(12px, env(safe-area-inset-left));
  z-index: 115;
  pointer-events: none;
}
#top_bar :deep(button) {
  pointer-events: auto;
  min-height: 44px;
  touch-action: manipulation;
}
.mission-menu-button {
  background: #112535de;
  color: #d6eff8;
  border: 1px solid #6b96a7;
  border-radius: 5px;
  padding: 9px 12px;
  font:
    12px Arial,
    sans-serif;
  cursor: pointer;
}
#fps_counter {
  margin-left: auto;
  font: 11px monospace;
  color: #b4d3e1;
  padding: 6px;
  background: #102433ba;
}
#top_bar.touch {
  padding: calc(8px + env(safe-area-inset-top))
    max(clamp(5px, 50vw - 155px, 12px), env(safe-area-inset-right)) 0
    max(clamp(5px, 50vw - 155px, 12px), env(safe-area-inset-left));
  justify-content: flex-end;
}
.touch #fps_counter {
  position: absolute;
  top: calc(8px + env(safe-area-inset-top));
  right: calc(120px + max(12px, env(safe-area-inset-right)));
  border-radius: 10px;
}
</style>

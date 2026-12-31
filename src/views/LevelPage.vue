<template>
  <div>
    <div id="level">
      <canvas
        @touchmove.capture.prevent
        @mousedown.prevent
        @contextmenu.prevent
        id="canvas"
      ></canvas>
      <div :inert="cinematic || watching || undefined" v-show="!cinematic && !watching" class="game-hud">
        <div v-if="!isMobile && !isLoading && !worldBuilding && !boring" class="drag-hint">
          Drag any mouse button to look · Left click to use the crosshair
        </div>
        <BorerCab v-if="boring && !terrCDriving" />
        <TerrCControl v-if="terrCDriving" />
        <TerrCOreOverlay v-if="terrCDriving && !isLoading" />
        <QuarryEditor v-if="quarryEditing && !isLoading" />
        <WorldBuild v-else-if="worldBuilding && !isLoading" />
        <TopBar v-show="!inspecting && !journalOpen" />
        <GuidanceHud v-if="!isLoading && !worldBuilding && !boring" />
        <RewardFlare v-if="!isLoading && !placing" />
        <FieldSurvey v-if="!isLoading && !worldBuilding && !boring" />
        <WaterSurveyOverlay v-if="!isLoading && !boring" />
        <QuestJournal />
        <GameNotifications v-if="!isLoading" :defer="boring || placing || terrCDriving" />
        <MenuLevel />
        <PerformancePanel />
        <OrbitalMap v-if="mapOpen && !selectingLanding && !piloting" />
        <Settings />

        <div id="loading_overlay" v-if="isLoading">
          <div id="loading_overlay_text">{{ loadingStatus || $t('message.loading') }}...</div>
        </div>

        <MobileJoystick v-if="isMobile && !isLoading && !worldBuilding && !boring"></MobileJoystick>

        <!-- Add our new components -->
        <Hotbar v-show="!inspecting && !inventoryOpen && !journalOpen" :inInventory="false" />
        <Inventory />
        <GameplayActionDock v-if="!isLoading && !inspecting && !journalOpen" />
        <Crosshair v-show="!inspecting && !journalOpen" />
        <ReleaseNotice v-if="gameInstance" :save-position="savePosition" />
      </div>
      <ArrivalOverlay v-if="cinematic && !selectingLanding && !piloting" />
      <OrbitalMap v-if="selectingLanding" arrival />
      <OrbitalMap v-else-if="piloting && mapOpen" />
      <FlightHud v-if="piloting" />
      <ShipPanel v-if="!cinematic && !mapOpen" />
    </div>
  </div>
</template>

<style src="./gui/WorldBuildMobile.css"></style>

<style scoped>
#canvas {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
  outline: none;
}

.game-hud {
  display: contents;
}

.drag-hint {
  display: none;
  pointer-events: none;
  position: absolute;
  inset: auto 12px 22% 12px;
  z-index: 4;
  margin-inline: auto;
  width: fit-content;
  max-width: calc(100% - 48px);
  background: #14202bea;
  color: #f9fbff;
  padding: 8px 12px;
  border-radius: 6px;
  text-align: center;
  font: 500 13px/1.45 system-ui;
}
#canvas[data-look-mode='drag'] + .drag-hint {
  display: block;
  animation: fade-hint 6s both;
}
@keyframes fade-hint {
  0%,
  80% {
    opacity: 1;
  }
  100% {
    opacity: 0;
    visibility: hidden;
  }
}

#level {
  position: relative;
  width: 100vw;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
}

/* The touch belt and XP target share the bottom edge between the thumb controls. */
@media (pointer: coarse) {
  #level {
    --belt-edge: max(8px, env(safe-area-inset-left), env(safe-area-inset-right));
    --belt-bottom: calc(14px + env(safe-area-inset-bottom));
  }
}
@media (pointer: coarse) and (orientation: landscape) and (max-height: 540px) {
  #level {
    --belt-edge: calc(130px + max(12px, env(safe-area-inset-left), env(safe-area-inset-right)));
  }
  #level:has(.water-legend.field) {
    /* Reserve the middle of the top row for scanner readings above its controls. */
    --survey-right: calc(164px + max(12px, env(safe-area-inset-right)));
    --survey-room: calc(100vw - var(--survey-right) - max(12px, env(safe-area-inset-left)) - 8px);
    --survey-quest-width: clamp(128px, var(--survey-room) - 290px, 310px);
  }
}

#loading_overlay {
  background: -webkit-gradient(linear, left top, left bottom, from(#035161), to(#010024));
  background: -webkit-linear-gradient(top, #035161 0, #010024 100%);
  background: -o-linear-gradient(top, #035161 0, #010024 100%);
  background: linear-gradient(180deg, #035161 0, #010024 100%);
  width: 100%;
  height: 100%;
  position: absolute;
  z-index: 1000;
  top: 0;
  left: 0;
}

#loading_overlay_text {
  position: absolute;
  top: 50%;
  left: 0;
  width: 100%;
  margin-top: -20px;
  text-align: center;
  color: #3dc2ff;
  font-size: 20px;
}
</style>

<script lang="ts">
import { defineComponent, markRaw } from 'vue';
import Game from '@/models/Game';
import ArrivalOverlay from '@/views/gui/ArrivalOverlay.vue';
import FlightHud from '@/views/gui/FlightHud.vue';
import ShipPanel from '@/views/gui/ShipPanel.vue';
import { useStarshipStore } from '@/stores/starshipStore';
import FieldSurvey from '@/views/gui/FieldSurvey.vue';
import WaterSurveyOverlay from '@/views/gui/WaterSurveyOverlay.vue';
import GameplayActionDock from '@/views/gui/GameplayActionDock.vue';
import TopBar from '@/views/gui/topbar/TopBar.vue';
import GuidanceHud from '@/views/gui/GuidanceHud.vue';
import RewardFlare from '@/views/gui/RewardFlare.vue';
import GameNotifications from '@/views/gui/GameNotifications.vue';
import QuestJournal from '@/views/gui/QuestJournal.vue';
import { useGuidanceStore } from '@/stores/guidanceStore';
import BorerCab from '@/views/gui/BorerCab.vue';
import TerrCControl from '@/views/gui/TerrCControl.vue';
import TerrCOreOverlay from '@/views/gui/TerrCOreOverlay.vue';
import { useTerrCControlStore } from '@/stores/terrCControlStore';
import { useBorerStore } from '@/stores/borerStore';
import WorldBuild from '@/views/gui/WorldBuild.vue';
import QuarryEditor from '@/views/gui/QuarryEditor.vue';
import { useBuildingStore } from '@/stores/buildingStore';
import PerformancePanel from '@/views/gui/PerformancePanel.vue';
import MenuLevel from '@/views/gui/MenuLevel.vue';
import OrbitalMap from '@/views/gui/OrbitalMap.vue';
import Settings from '@/views/gui/Settings.vue';
import MobileJoystick from '@/views/gui/MobileJoystick.vue';
import Hotbar from '@/views/gui/Hotbar.vue';
import Inventory from '@/views/gui/Inventory.vue';
import Crosshair from '@/views/gui/Crosshair.vue';
import ReleaseNotice from '@/views/gui/ReleaseNotice.vue';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { useAppStore } from '@/stores/appStore';

export default defineComponent({
  name: 'game-level',
  methods: {
    savePosition() {
      this.gameInstance?.saveForUpdate();
    },
  },
  // --- Add data property to store the game instance ---
  data() {
    return {
      gameInstance: null as Game | null, // Store the instance here
    };
  },
  // --- End data property ---
  mounted(): void {
    this.$nextTick(() => {
      // --- Safety check for existing global game ---
      if (window.game) {
        console.warn('[LevelPage] Found existing window.game on mount. Attempting cleanup.');
        window.game.cleanup?.(); // Use optional chaining
      }
      // --- End safety check ---

      console.log('[LevelPage] Mounting and initializing game...');
      // --- Create and store the instance ---
      // Keep Babylon nodes, GPU buffers and hierarchy traversals outside Vue proxies.
      this.gameInstance = markRaw(new Game());
      this.gameInstance.init();
      // --- End instance creation/storage ---
    });
  },
  // --- Add unmounted hook for cleanup ---
  unmounted(): void {
    console.log('[LevelPage] Unmounting, ensuring game cleanup...');
    // Call cleanup on the specific instance created by this component instance
    this.gameInstance?.cleanup();
    this.gameInstance = null; // Clear the reference

    // Also try cleaning up the global reference if it somehow still exists
    if (window.game) {
      console.warn('[LevelPage] window.game still exists on unmount. Forcing cleanup.');
      window.game.cleanup?.();
    }
  },
  // --- End unmounted hook ---
  computed: {
    watching() {
      return useStarshipStore().watching;
    },
    piloting() {
      return useStarshipStore().piloting;
    },
    selectingLanding() {
      return useStarshipStore().selectingLanding;
    },
    cinematic() {
      return useStarshipStore().cinematic || useStarshipStore().piloting;
    },
    journalOpen() {
      return useGuidanceStore().journalOpen;
    },
    inventoryOpen() {
      return useInventoryStore().isOpen;
    },
    quarryEditing() { return !!useBuildingStore().worldBuild?.quarryId; },
    worldBuilding() {
      return !!useBuildingStore().worldBuild;
    },
    placing() {
      return this.worldBuilding || this.placementActive;
    },
    placementActive() {
      return useBuildingStore().isPlacing;
    },
    terrCDriving() { return !!useTerrCControlStore().activeId; },
    boring() {
      return !!useBorerStore().activeId;
    },
    inspecting() {
      return this.boring || this.worldBuilding || !!useMachineStore().workshop;
    },
    mapOpen() {
      return useAppStore().mapOpen;
    },
    isMobile() {
      const appStore = useAppStore();
      return appStore.isMobile;
    },
    isLoading() {
      const appStore = useAppStore();
      return appStore.isWorldLoading;
    },
    loadingStatus() {
      const appStore = useAppStore();
      return appStore.loadingStatus;
    },
    // Removed 'finish' computed property as it wasn't defined in data/props
  },
  watch: {
    // Removed 'finish' watcher as 'finish' computed property was removed
  },
  components: {
    FlightHud,
    ShipPanel,
    ArrivalOverlay,
    ReleaseNotice,
    BorerCab,
    TerrCControl,
    TerrCOreOverlay,
    WorldBuild,
    QuarryEditor,
    MobileJoystick,
    TopBar,
    GuidanceHud,
    RewardFlare,
    QuestJournal,
    GameNotifications,
    FieldSurvey,
    WaterSurveyOverlay,
    GameplayActionDock,
    MenuLevel,
    PerformancePanel,
    OrbitalMap,
    Settings,
    Hotbar,
    Inventory,
    Crosshair,
  },
});
</script>

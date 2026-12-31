<template>
  <section
    v-if="visible"
    class="ship-panel no_focus_game"
    aria-label="Pioneer shuttle"
    @pointerdown.stop
    @click.stop
    @wheel.stop
  >
    <div class="ship-reading">
      <strong>PIONEER</strong
      ><span>{{ state.busy ? state.status : `Propellant ${Math.floor(state.fuel * 100)}%` }}</span>
    </div>
    <div v-if="!state.busy && state.landed" class="ship-actions">
      <button @click="service()?.pilot()">Board ship</button>
      <button
        :disabled="state.fuel >= 1"
        title="1 Methane + 4 Oxygen adds up to 10% propellant"
        @click="service()?.refuel()"
      >
        Refuel +{{ gain }}%<small>1 Methane · 4 Oxygen</small>
      </button>
    </div>
    <div v-else-if="state.busy && state.landingTarget" class="ship-actions">
      <button class="watch" :aria-pressed="state.watching" @click="service()?.watch()">
        {{ state.watching ? 'Return to robot' : 'Watch ship' }}
      </button>
      <button v-if="state.watching && state.cameraAvailable" @click="service()?.cycleCamera()">
        Camera: {{ state.cameraMode }}
      </button>
    </div>
    <p v-if="state.error" role="alert">{{ state.error }}</p>
  </section>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { useStarshipStore } from '@/stores/starshipStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { useAppStore } from '@/stores/appStore';
import { getPersonalStarship } from '@/services/PersonalStarship';
const state = useStarshipStore(),
  app = useAppStore();
const service = () => getPersonalStarship();
const gain = computed(() => Math.min(10, Math.round((1 - state.fuel) * 1000) / 10));
const visible = computed(
  () =>
    !app.mapOpen &&
    !app.menuOpen &&
    !useBuildingStore().isPlacing &&
    !useBuildingStore().worldBuild &&
    !useBuildingStore().isBuildModeActive &&
    !useMachineStore().isOpen &&
    !useInventoryStore().isOpen &&
    !useGuidanceStore().journalOpen &&
    !state.cinematic &&
    !state.piloting &&
    !app.isWorldLoading &&
    (state.nearby || state.busy)
);
</script>
<style scoped>
.ship-panel {
  text-transform: none;
  letter-spacing: normal;
  font-weight: 400;
  position: fixed;
  right: max(12px, env(safe-area-inset-right));
  top: auto;
  bottom: calc(112px + env(safe-area-inset-bottom));
  z-index: 130;
  max-width: min(340px, calc(100vw - 24px));
  padding: 10px;
  background: #102331ed;
  color: #e3f0f7;
  border: 1px solid #547b8b;
  border-radius: 8px;
  pointer-events: auto;
  font: 14px/1.3 system-ui;
}
.ship-reading {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-bottom: 8px;
}
.ship-reading strong {
  font-size: 12px;
  letter-spacing: 0.1em;
}
.ship-reading span {
  margin-left: auto;
  color: #bcd3dc;
  font-size: 13px;
}
.ship-actions {
  display: flex;
  gap: 8px;
}
button {
  min-height: 44px;
  padding: 6px 12px;
  border: 1px solid #527d8f;
  border-radius: 5px;
  background: #18394c;
  color: inherit;
  font: inherit;
  cursor: pointer;
  text-transform: none;
  letter-spacing: normal;
}
button:focus-visible {
  outline: 2px solid #89e3e7;
  outline-offset: 2px;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
small {
  display: block;
  color: #bcd3dc;
  font-size: 11px;
}
p {
  margin: 8px 0 0;
  max-width: 32ch;
  color: #ffd09d;
}
.watch {
  width: 100%;
}
@media (pointer: coarse), (max-width: 600px) {
  .ship-panel {
    --ship-top: calc(
      var(--guidance-bottom, 54px) + var(--field-clearance, 0px) +
        var(--ship-survey-clearance, 0px) + 8px
    );
    top: var(--ship-top);
    bottom: auto;
    left: max(12px, env(safe-area-inset-left));
    right: auto;
    box-sizing: border-box;
    max-height: min(180px, max(44px, calc(100dvh - var(--ship-top) - 148px)));
    overflow: auto;
    overscroll-behavior: contain;
    overflow-wrap: anywhere;
  }
  .ship-reading {
    gap: 10px;
  }
  :global(body:has(.water-legend.field) .ship-panel) {
    --ship-survey-clearance: 44px;
  }
}
</style>

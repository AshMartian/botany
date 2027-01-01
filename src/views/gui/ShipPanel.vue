<template>
  <section
    v-if="visible"
    class="ship-panel no_focus_game"
    :class="{ transferring: state.boarding || state.disembarking }"
    aria-label="Pioneer shuttle"
    @pointerdown.stop
    @click.stop
    @wheel.stop
  >
    <div class="ship-reading">
      <strong v-if="!state.boarding && !state.disembarking">PIONEER</strong
      ><span>{{
        state.landingCheckpointPending
          ? 'Landed · save pending'
          : state.busy || state.autonomousFlight
          ? state.status
          : `Propellant ${Math.floor(state.fuel * 100)}%`
      }}</span>
    </div>
    <div v-if="state.boarding && !state.watching" class="ship-actions">
      <button @click="service()?.cancelBoarding()">Cancel boarding</button>
    </div>
    <div v-else-if="state.landingCheckpointPending" class="ship-actions">
      <button :disabled="state.busy" @click="service()?.summon()">Retry landing save</button>
      <button v-if="state.watching" @click="service()?.watch(false)">Return to robot</button>
    </div>
    <div v-else-if="canWatch" class="ship-actions">
      <button class="watch" :aria-pressed="state.watching" @click="service()?.watch(!state.watching)">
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
// A failed survey may clear the draft while the current flight and camera continue.
const canWatch = computed(() =>
  state.watching ||
  ((state.busy || state.autonomousFlight) && !state.disembarking &&
    !!(state.commandedLandingTarget ?? state.landingTarget))
);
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
    (canWatch.value ||
      state.landingCheckpointPending ||
      (state.busy && (state.boarding || state.disembarking)))
);
</script>
<style scoped>
.ship-panel {
  text-transform: none;
  letter-spacing: normal;
  font-weight: 400;
  position: static;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
  padding: 10px;
  background: #102331ed;
  color: #e3f0f7;
  border: 1px solid #547b8b;
  border-radius: 8px;
  pointer-events: auto;
  font: 14px/1.3 system-ui;
}
.ship-panel.transferring {
  width: fit-content;
  align-self: flex-end;
}
.transferring .ship-actions > button {
  flex: 0 1 auto;
}
.ship-reading {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  margin-bottom: 8px;
}
.ship-reading strong {
  font-size: 12px;
  letter-spacing: 0.1em;
}
.ship-reading span {
  min-width: 0;
  overflow-wrap: anywhere;
  color: #bcd3dc;
  font-size: 13px;
}
.ship-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.ship-actions > button {
  flex: 1 1 100px;
}
button {
  min-width: 44px;
  min-height: 44px;
  max-width: 100%;
  box-sizing: border-box;
  overflow-wrap: anywhere;
  padding: 6px 8px;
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
  max-width: 100%;
  overflow-wrap: anywhere;
  color: #ffd09d;
}
.watch {
  width: 100%;
}
</style>

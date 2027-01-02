<template>
  <section
    ref="root"
    class="arrival no_focus_game"
    :class="{ preparing: app.isWorldLoading, 'camera-enabled': ship.cameraAvailable }"
    :aria-busy="app.isWorldLoading"
    role="dialog"
    aria-modal="true"
    aria-label="Pioneer flight"
    tabindex="-1"
    @keydown="trap"
    @keydown.esc.stop.prevent="skipArrivalSequence"
    @pointerdown.stop
    @click.stop
  >
    <header>
      <span v-if="!ship.cameraAvailable">
        {{ replacementLaunch ? 'Replacement launch' : 'TERRA / PIONEER PROGRAM' }}
      </span>
      <button v-if="ship.cameraAvailable" @click="getPersonalStarship()?.cycleCamera()">
        Camera: {{ ship.cameraMode }}<kbd v-if="!app.isMobile">C</kbd>
      </button>
      <button @click="skipArrivalSequence">
        {{ arrivalSegment === 'launch' ? 'Choose landing site' : 'Skip to landing' }}
        <kbd v-if="!app.isMobile">Esc</kbd>
      </button>
    </header>
    <div class="caption">
      <h1 aria-live="polite">{{ replacementIntro ? 'Shuttle lost' : ship.title }}</h1>
      <p>{{ replacementIntro ? 'Choose a landing site for the new shuttle.' : ship.detail }}</p>
    </div>
  </section>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import { useStarshipStore } from '@/stores/starshipStore';
import { useAppStore } from '@/stores/appStore';
import { arrivalSegment, skipArrivalSequence } from '@/services/ArrivalSequence';
import { getPersonalStarship } from '@/services/PersonalStarship';
import { useDialogFocus } from './useDialogFocus';
const ship = useStarshipStore();
const app = useAppStore();
const replacementLaunch = computed(() => ship.replacementPending && arrivalSegment.value === 'launch');
// Replace both 1986 title cards while preserving later flight-stage captions.
const replacementIntro = computed(() => replacementLaunch.value && ship.title.includes('1986'));
const root = ref<HTMLElement | null>(null);
const trap = useDialogFocus(
  computed(() => ship.cinematic),
  root
);
</script>
<style scoped>
.arrival {
  position: absolute;
  inset: 0;
  z-index: 2000;
  color: #edf3ed;
  background: linear-gradient(#03080dce, transparent 20%, transparent 68%, #03080de8);
  font-family: inherit;
}
.arrival.camera-enabled {
  pointer-events: none;
}
.arrival.camera-enabled button {
  pointer-events: auto;
}
.arrival.preparing {
  background: #07101b;
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: max(16px, env(safe-area-inset-top)) max(20px, env(safe-area-inset-right));
}
header > span {
  font: 12px monospace;
  letter-spacing: 0.15em;
  color: #bdd3db;
}
button {
  min-height: 44px;
  padding: 8px 14px;
  border: 1px solid #547786;
  border-radius: 5px;
  background: #102331dd;
  color: #e3f0f7;
  font-family: inherit;
  font-size: 14px;
  cursor: pointer;
}
button:focus-visible {
  outline: 2px solid #89e3e7;
  outline-offset: 3px;
}
kbd {
  margin-left: 8px;
  font: 11px monospace;
  color: #bcd3dc;
}
.caption {
  position: absolute;
  left: max(24px, env(safe-area-inset-left));
  bottom: max(36px, env(safe-area-inset-bottom));
  right: 24px;
  max-width: 760px;
  text-shadow: 0 1px 6px #03080d;
  pointer-events: none;
}
h1 {
  font-size: clamp(20px, 3vw, 36px);
  line-height: 1.15;
  letter-spacing: 0.025em;
  font-weight: 500;
  margin: 0 0 10px;
}
p {
  font-size: clamp(14px, 2vw, 17px);
  color: #d6e7eb;
  font-family: system-ui, sans-serif;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  letter-spacing: normal;
  text-transform: none;
  line-height: 1.4;
  margin: 0;
  max-width: 62ch;
}
@media (max-width: 540px) {
  header > span {
    font-size: 10px;
    max-width: 120px;
    line-height: 1.5;
  }
  header {
    padding-inline: 12px;
  }
  .caption {
    left: 18px;
    bottom: 24px;
  }
  kbd {
    display: none;
  }
}
@media (max-height: 500px) {
  header {
    padding-block: max(6px, env(safe-area-inset-top));
  }
  .caption {
    bottom: max(10px, env(safe-area-inset-bottom));
  }
  h1 {
    margin-bottom: 2px;
    font-size: 20px;
  }
}
</style>

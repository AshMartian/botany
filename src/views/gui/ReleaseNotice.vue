<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { isGameplayInputBlocked } from '@/models/playerSelf/ControllerJoystick';
import { useAppStore } from '@/stores/appStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { usePerformanceStore } from '@/stores/performanceStore';

const props = defineProps<{ savePosition: () => void }>();
const running = import.meta.env.VUE_APP_RELEASE;
const app = useAppStore();
const buildings = useBuildingStore();
const performance = usePerformanceStore();
const offer = ref('');
const message = ref('');
const updating = ref(false);
const available = computed(
  () =>
    app.isPlayerSpawned &&
    !isGameplayInputBlocked() &&
    !buildings.isPlacing &&
    !buildings.isPlacementPending &&
    !performance.recording
);
let dismissed = '';
let timer = 0;
let active: AbortController | undefined;

async function check(apply = false) {
  if (document.hidden || updating.value || (active && !apply)) return;
  active?.abort();
  const request = new AbortController();
  active = request;
  const timeout = window.setTimeout(() => request.abort(), 8000);
  updating.value = apply;
  try {
    const response = await fetch('./build-info.json', {
      cache: 'no-store',
      signal: request.signal,
    });
    if (!response.ok) throw new Error();
    const { revision } = await response.json();
    if (typeof revision !== 'string' || !revision) throw new Error();
    if (request.signal.aborted) return;
    offer.value = revision !== running && revision !== dismissed ? revision : '';
    message.value = '';
    if (!apply || !offer.value || !available.value || document.hidden) return;
    // The player explicitly chose to reload. Never navigate on a timer or focus event.
    try {
      props.savePosition();
      if (!useColonyStore().savePatch({})) throw new Error();
    } catch {
      message.value = 'Save failed';
      return;
    }
    const next = new URL(location.href);
    next.searchParams.set('play', '1');
    location.replace(next.href);
  } catch {
    if (apply) message.value = 'Check connection';
  } finally {
    clearTimeout(timeout);
    if (active === request) {
      active = undefined;
      updating.value = false;
    }
  }
}
function poll() {
  void check();
}
function dismiss() {
  active?.abort();
  dismissed = offer.value;
  offer.value = '';
  message.value = '';
  document.getElementById('canvas')?.focus({ preventScroll: true });
}
onMounted(() => {
  if (!running || !/^https?:$/.test(location.protocol) || location.hostname === 'tauri.localhost')
    return;
  poll();
  timer = window.setInterval(poll, 60000);
  window.addEventListener('online', poll);
  window.addEventListener('focus', poll);
  document.addEventListener('visibilitychange', poll);
});
onBeforeUnmount(() => {
  clearInterval(timer);
  active?.abort();
  window.removeEventListener('online', poll);
  window.removeEventListener('focus', poll);
  document.removeEventListener('visibilitychange', poll);
});
</script>

<template>
  <div v-if="offer && available" class="release-notice" aria-label="Game update" role="group">
    <span role="status" :class="{ error: message }">{{ message || 'Update ready' }}</span>
    <button class="apply" type="button" :disabled="updating" @click="check(true)">Update</button>
    <button class="dismiss" type="button" aria-label="Dismiss update" @click="dismiss">
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="m3 3 10 10M13 3 3 13"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
        />
      </svg>
    </button>
  </div>
</template>

<style scoped>
.release-notice {
  position: absolute;
  z-index: 103;
  left: max(12px, env(safe-area-inset-left));
  bottom: calc(10px + env(safe-area-inset-bottom));
  display: flex;
  align-items: center;
  pointer-events: none;
  background: #071d2cbd;
  color: #effaff;
  border: 1px solid #c2eaf83d;
  box-shadow: 0 4px 16px #05131e38;
  border-radius: 14px;
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
  font:
    500 13px/1.3 system-ui,
    sans-serif;
  text-transform: none;
  letter-spacing: normal;
}
span {
  padding: 0 12px;
}
span::before {
  content: '';
  display: inline-block;
  width: 7px;
  height: 7px;
  margin-right: 8px;
  background: #89f2da;
  border-radius: 50%;
}
.error::before {
  background: #ffb98b;
}
button {
  pointer-events: auto;
  touch-action: manipulation;
  display: grid;
  place-items: center;
  height: 44px;
  min-width: 44px;
  padding: 0;
  border: 0;
  background: transparent;
  color: #cae5f0;
  cursor: pointer;
  border-radius: 10px;
  font: 600 13px system-ui;
  text-transform: none;
  letter-spacing: normal;
}
.apply {
  color: #a1f5e3;
  padding: 0 12px;
  background: #8cf5e319;
}
button:hover,
button:focus-visible {
  background: #b3f8ef33;
}
</style>

<style>
@media (max-width: 1040px) {
  #level .hotbar-container:has(.inventory-item) ~ .release-notice span:not(.error) {
    display: none;
  }
}
@media (max-width: 800px) {
  #level .hotbar-container:has(.inventory-item) ~ .release-notice {
    bottom: calc(222px + env(safe-area-inset-bottom));
  }
}
@media (max-width: 1040px) and (pointer: fine) {
  #level .release-notice {
    bottom: 106px;
  }
}
</style>

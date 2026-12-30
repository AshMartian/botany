<template>
  <div
    v-if="navigation.waypoint && !app.mapOpen"
    class="travel-waypoint no_focus_game"
    aria-live="polite"
  >
    <button @click="app.setMapOpen(true)">
      ◇ WAYPOINT <strong>{{ distance }} units</strong>
      <small>PATCH {{ chunk?.x }}:{{ chunk?.z }} · Open atlas</small>
    </button>
    <button
      class="clear-waypoint"
      aria-label="Clear waypoint"
      @click="navigation.setWaypoint(null)"
    >
      ×
    </button>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount } from 'vue';
import { useNavigationStore } from '@/stores/navigationStore';
import { useAppStore } from '@/stores/appStore';
import { chunkAt } from '@/models/navigation/AtlasCoordinates';
import SharedPlayerState from '@/models/playerOnline/SharedPlayerState';
const navigation = useNavigationStore();
const app = useAppStore();
const distance = ref('—');
const chunk = computed(() => (navigation.waypoint ? chunkAt(navigation.waypoint) : null));
let timer: ReturnType<typeof setInterval>;
function update(): void {
  const target = navigation.waypoint;
  if (!target) return;
  const player = SharedPlayerState.getInstance().getVirtualPosition();
  distance.value = player
    ? Math.round(Math.hypot(target.x - player.x, target.z - player.z)).toLocaleString()
    : '—';
}
onMounted(() => {
  update();
  timer = setInterval(update, 500);
});
onBeforeUnmount(() => clearInterval(timer));
</script>
<style scoped>
.travel-waypoint {
  position: fixed;
  pointer-events: auto;
  left: 50%;
  top: 18px;
  transform: translateX(-50%);
  z-index: 110;
  display: flex;
  background: #0f2333e8;
  border: 1px solid #547b8b;
  border-radius: 5px;
  color: #bddfeb;
}
button {
  color: inherit;
  background: transparent;
  border: none;
  padding: 9px 12px;
  font: 10px monospace;
  cursor: pointer;
}
strong {
  color: #f7d59b;
  margin-left: 12px;
}
small {
  display: block;
  margin-top: 4px;
  font-size: 9px;
  color: #95b3c3;
}
.clear-waypoint {
  border-left: 1px solid #547b8b;
  font-size: 18px;
}
button:focus-visible {
  outline: 2px solid #b2edff;
}
@media (max-width: 900px) {
  .travel-waypoint {
    top: calc(66px + env(safe-area-inset-top));
  }
}
@media (pointer: coarse), (max-width: 540px) {
  /* Follow the actual height of the field status, including long objectives. */
  .travel-waypoint {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    transform: none;
    width: max-content;
    max-width: calc(100vw - 104px);
    min-height: 44px;
    border-radius: 10px;
  }
  .travel-waypoint button {
    min-width: 44px;
    white-space: normal;
    overflow-wrap: anywhere;
  }
}
</style>

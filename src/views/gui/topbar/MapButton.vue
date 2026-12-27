<template>
  <button class="map-button" aria-label="Open orbital atlas" @click="open">
    <WorldBuildIcon name="orbit" />
    <span>Orbital atlas</span> <kbd>M</kbd>
  </button>
</template>
<script setup lang="ts">
import WorldBuildIcon from '../WorldBuildIcon.vue';
import { useAppStore } from '@/stores/appStore';
function open(): void {
  const app = useAppStore();
  app.setMapOpen(!app.mapOpen);
}
</script>
<style scoped>
.map-button {
  border: 1px solid #6b96a7;
  border-radius: 5px;
  background: #112535de;
  color: #d6eff8;
  font:
    12px Arial,
    sans-serif;
  padding: 9px 12px;
  cursor: pointer;
}
kbd {
  margin-left: 14px;
  opacity: 0.6;
  font: 10px monospace;
}
.map-button:focus-visible {
  outline: 2px solid #a0e9ff;
}
@media (max-width: 540px) {
  kbd {
    display: none;
  }
}
</style>

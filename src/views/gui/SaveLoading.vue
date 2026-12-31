<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';
defineProps<{ failed: boolean; status?: string }>();
const slow = ref(false);
const timer = setTimeout(() => {
  slow.value = true;
}, 2000);
onBeforeUnmount(() => clearTimeout(timer));
function reload() {
  window.location.reload();
}
</script>

<template>
  <div id="loading_overlay" role="status">
    <div id="loading_overlay_text">
      <template v-if="failed">Could not load your save. Check device storage and reload.</template>
      <template v-else-if="slow && !status"
        >Still loading your save. If another game tab is open, close it and reload.</template
      >
      <template v-else>{{ status || 'Loading your save' }}…</template>
      <div v-if="failed || (slow && !status)">
        <button class="button" type="button" @click="reload">Reload</button>
      </div>
    </div>
  </div>
</template>
<style scoped>
#loading_overlay {
  background: linear-gradient(to bottom, #035161, #010024);
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: grid;
  place-items: center;
}
#loading_overlay_text {
  max-width: 30em;
  padding: 16px;
  text-align: center;
  color: #e3f0f7;
  font-size: 20px;
  text-transform: none;
}
button {
  min-height: 44px;
  margin-top: 12px;
}
</style>

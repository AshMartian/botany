<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';
import { sharedActive, leaveSharedColony, colonyLoadFailure } from '@/services/shared/WorldScope';
defineProps<{ failed: boolean; status?: string; roomFailure?: string }>();
const room = sharedActive();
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
      <template v-if="failed && (roomFailure || room)">{{
        roomFailure || colonyLoadFailure(undefined)
      }}</template>
      <template v-else-if="failed"
        >Could not load your save. Check device storage and reload.</template
      >
      <template v-else-if="room && slow && !status"
        >Still loading the colony. Check your connection and close any other game tabs.</template
      >
      <template v-else-if="slow && !status"
        >Still loading your save. If another game tab is open, close it and reload.</template
      >
      <template v-else
        >{{ status || (room ? 'Loading the colony' : 'Loading your save') }}…</template
      >
      <div v-if="failed || (slow && !status)">
        <template v-if="roomFailure || room">
          <button type="button" @click="reload">Retry</button>
          <button type="button" @click="leaveSharedColony">Main menu</button>
        </template>
        <button v-else type="button" @click="reload">Reload</button>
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
  background: #18394c;
  color: #e4f6ff;
  padding: 8px 18px;
  border: 1px solid #7195a6;
  border-radius: 5px;
  font: inherit;
  cursor: pointer;
}
button + button {
  margin-left: 10px;
}
button:focus-visible {
  outline: 2px solid #9ae8ff;
  outline-offset: 3px;
}
</style>

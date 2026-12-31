<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue';
import { sharedStatus } from '@/services/shared/SharedClient';
import { sharedActive } from '@/services/shared/WorldScope';
import { useDialogFocus } from './useDialogFocus';
const visible = ref(false);
const dialog = ref<HTMLElement | null>(null);
const trap = useDialogFocus(visible, dialog);
let timer: ReturnType<typeof setTimeout> | undefined;
watch(
  () => sharedStatus.connection,
  (state) => {
    clearTimeout(timer);
    if (!sharedActive() || ['connected', 'saving', 'connecting'].includes(state))
      visible.value = false;
    else {
      window.dispatchEvent(new Event('blur'));
      if (document.pointerLockElement) document.exitPointerLock?.();
      timer = setTimeout(
        () => {
          visible.value = true;
        },
        state === 'offline' ? 0 : 1500
      );
    }
  },
  { immediate: true }
);
onBeforeUnmount(() => clearTimeout(timer));
function retry() {
  location.reload();
}
function leave() {
  const url = new URL(location.href);
  for (const name of ['colony', 'crew', 'play']) url.searchParams.delete(name);
  location.assign(url.href);
}
</script>
<template>
  <div
    v-if="visible"
    ref="dialog"
    tabindex="-1"
    class="shared-recovery no_focus_game"
    role="alertdialog"
    aria-modal="true"
    aria-label="Colony connection interrupted"
    @keydown.stop="trap"
    @pointerdown.stop
  >
    <div>
      <h2>Colony connection interrupted</h2>
      <p>
        {{
          sharedStatus.connection === 'offline'
            ? sharedStatus.error
            : 'Changes are paused until you reconnect.'
        }}
      </p>
      <nav><button @click="retry">Reconnect</button><button @click="leave">Main menu</button></nav>
    </div>
  </div>
</template>
<style scoped>
.shared-recovery {
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: grid;
  place-items: center;
  background: #06141bd9;
  color: #e3f0f7;
  padding: 16px;
  text-transform: none;
  letter-spacing: normal;
  font-family: Arial, sans-serif;
}
.shared-recovery > div {
  width: min(100%, 380px);
  padding: 16px;
  box-sizing: border-box;
  border: 1px solid #496877;
  border-radius: 8px;
  background: #102331;
}
h2 {
  font-size: 18px;
  margin: 0 0 12px;
}
p {
  font-size: 14px;
  margin: 8px 0;
}
.reason {
  color: #bcd3dc;
}
nav {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 16px;
}
button {
  min-height: 46px;
  padding: 10px 12px;
  color: inherit;
  background: #18394c;
  border: 1px solid #496877;
  border-radius: 7px;
  font: inherit;
  cursor: pointer;
}
button:first-child {
  background: #24596b;
  border-color: #89e3e7;
}
</style>

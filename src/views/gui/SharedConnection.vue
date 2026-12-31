<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue';
import { sharedStatus } from '@/services/shared/SharedClient';
import { sharedActive, leaveSharedColony } from '@/services/shared/WorldScope';
import { useDialogFocus } from './useDialogFocus';
const visible = ref(false);
const dialog = ref<HTMLDialogElement | null>(null);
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
// Mount before the game controls. A modal blocks hit-testing outside its
// panel, but window capture handlers would still receive game shortcuts.
function isolate(event: KeyboardEvent) {
  if (!visible.value) return;
  event.stopImmediatePropagation();
  if (event.type === 'keydown') trap(event);
  if (!['Tab', 'Enter'].includes(event.key)) event.preventDefault();
}
window.addEventListener('keydown', isolate, true);
window.addEventListener('keyup', isolate, true);
watch(dialog, (panel) => panel?.showModal(), { flush: 'post' });
onBeforeUnmount(() => {
  clearTimeout(timer);
  window.removeEventListener('keydown', isolate, true);
  window.removeEventListener('keyup', isolate, true);
});
function retry() {
  location.reload();
}
</script>
<template>
  <Teleport to="body">
    <dialog
      v-if="visible"
      ref="dialog"
      tabindex="-1"
      class="shared-recovery no_focus_game"
      role="alertdialog"
      aria-modal="true"
      aria-label="Colony connection interrupted"
      @cancel.prevent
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
        <nav>
          <button @click="retry">Reconnect</button>
          <button @click="leaveSharedColony">Main menu</button>
        </nav>
      </div>
    </dialog>
  </Teleport>
</template>
<style scoped>
.shared-recovery {
  position: fixed;
  inset: 0;
  margin: 0;
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  box-sizing: border-box;
  border: none;
  display: grid;
  place-items: center;
  background: #06141bd9;
  color: #e3f0f7;
  padding: 16px;
  text-transform: none;
  letter-spacing: normal;
  font-family: Arial, sans-serif;
}
.shared-recovery::backdrop {
  background: transparent;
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

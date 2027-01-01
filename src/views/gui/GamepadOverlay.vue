<script setup lang="ts">
import { ref, computed } from 'vue';
import { useAppStore } from '@/stores/appStore';
import { gamepadUI as pad, finishGamepadText } from '@/services/GamepadInput';
import { useMachineStore } from '@/stores/machineStore';
import { useMachineControlsStore } from '@/stores/machineControlsStore';
const consoleButton = computed(() => useMachineControlsStore().bindings.pad.F);
const consoleOpen = computed(() => useMachineStore().isOpen);
const app = useAppStore();
const showHints = computed(
  () =>
    app.currentPage !== 'LevelPage' ||
    app.menuOpen ||
    app.mapOpen ||
    consoleOpen.value ||
    !!pad.editing
);
import { useDialogFocus } from './useDialogFocus';
const keyboard = ref<HTMLElement | null>(null);
const trap = useDialogFocus(
  computed(() => !!pad.editing),
  keyboard
);
const upper = ref(false);
const letters = '1234567890abcdefghijklmnopqrstuvwxyz.,-_/:@!?';
function append(letter: string) {
  pad.draft += upper.value ? letter.toUpperCase() : letter;
}
</script>
<template>
  <span v-if="pad.active" class="gamepad-focus-mode" hidden aria-hidden="true" />
  <div v-if="pad.active && showHints" class="gamepad-hint" aria-label="Controller shortcuts">
    <template v-if="consoleOpen && !pad.editing"
      >{{ consoleButton === 'A' ? 'RT' : 'A' }} Select · {{ consoleButton || 'B' }} Close console ·
      D-pad Browse · B Back</template
    >
    <template v-else-if="pad.pointer"
      >L stick Pointer · A Select · LT Drag · R stick Scroll · B Back</template
    >
    <template v-else
      >A Select / Jump · B Back · RT Action / Close · View Pack · Menu Mission · R3
      Pointer</template
    >
  </div>
  <div
    v-if="pad.active && pad.pointer"
    class="gamepad-pointer"
    :style="{ left: pad.x + 'px', top: pad.y + 'px' }"
    aria-hidden="true"
  />
  <div
    v-if="pad.editing"
    ref="keyboard"
    class="gamepad-keyboard"
    role="dialog"
    aria-modal="true"
    aria-label="Controller text entry"
    @keydown="trap"
    @keydown.esc.stop.prevent="finishGamepadText(false)"
  >
    <output>{{ pad.draft || 'Enter text' }}</output>
    <div class="letters">
      <button v-for="letter in letters" :key="letter" @click="append(letter)">
        {{ upper ? letter.toUpperCase() : letter }}
      </button>
    </div>
    <div class="keyboard-actions">
      <button :aria-pressed="upper" @click="upper = !upper">Shift</button>
      <button @click="pad.draft += ' '">Space</button>
      <button @click="pad.draft = pad.draft.slice(0, -1)">Delete</button>
      <button @click="finishGamepadText(false)">Cancel</button>
      <button @click="finishGamepadText(true)">Done</button>
    </div>
  </div>
</template>
<style>
html:has(.gamepad-focus-mode) :focus {
  outline: 3px solid #a2e9ff !important;
  outline-offset: 2px;
}
.gamepad-hint {
  position: fixed;
  bottom: 2px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 1800;
  max-width: calc(100vw - 24px);
  width: max-content;
  padding: 3px 8px;
  border-radius: 5px;
  background: #102331ed;
  color: #e3f0f7;
  font: 11px/1.4 system-ui;
  pointer-events: none;
}
.gamepad-pointer {
  position: fixed;
  z-index: 2147483647;
  width: 16px;
  height: 16px;
  border: 2px solid white;
  border-radius: 50%;
  box-shadow: 0 0 0 2px #102331;
  transform: translate(-50%, -50%);
  pointer-events: none;
}
.gamepad-keyboard {
  position: fixed;
  z-index: 2147483646;
  bottom: 20px;
  left: 50%;
  transform: translateX(-50%);
  background: #102331;
  color: #e3f0f7;
  border: 1px solid #89e3e7;
  border-radius: 10px;
  padding: 12px;
  width: min(560px, calc(100vw - 32px));
  box-sizing: border-box;
  font: 14px/1.4 system-ui;
  max-height: calc(100dvh - 48px);
  overflow-y: auto;
}
.gamepad-keyboard output {
  display: block;
  overflow-wrap: anywhere;
  max-height: 80px;
  overflow: auto;
  margin-bottom: 8px;
}
.gamepad-keyboard .letters {
  display: grid;
  grid-template-columns: repeat(10, minmax(0, 1fr));
  gap: 4px;
}
.gamepad-keyboard button {
  min-width: 0;
  min-height: 44px;
  padding: 4px;
  background: #18394c;
  border: 1px solid #537187;
  border-radius: 5px;
  color: inherit;
  font: inherit;
}
.gamepad-keyboard .keyboard-actions {
  display: flex;
  gap: 6px;
  margin-top: 8px;
}
.gamepad-keyboard .keyboard-actions button {
  flex: 1;
}
@media (max-width: 480px) {
  .gamepad-keyboard .letters {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}
</style>

<style scoped>
@media (max-width: 359px) {
  .gamepad-keyboard .letters {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }
}
</style>

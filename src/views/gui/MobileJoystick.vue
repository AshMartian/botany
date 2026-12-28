<template>
  <div
    v-show="!blocked"
    id="controller"
    @touchmove.capture.prevent
    @contextmenu.prevent
    class="touch-controls no_focus_game"
    :class="{ inspecting: machine.workshop }"
    aria-label="Gameplay touch controls"
  >
    <div
      id="controller_look"
      ref="lookArea"
      class="touch-look"
      @pointerdown.once="looked = true"
      aria-label="Drag to look around"
    >
      <span v-if="app.touchControls && !looked && !player.interactions.length"
        >Tap to walk · Drag to look</span
      >
    </div>
    <span v-if="navigation?.state.status" class="tap-walk-status" role="status">{{
      navigation.state.status
    }}</span>
    <div v-show="app.touchControls" class="touch-movement">
      <div id="controller_box_move" ref="moveArea" aria-label="Movement joystick"></div>
      <span v-if="!moved">Push farther to run</span>
    </div>
    <div v-show="app.touchControls" ref="actionsArea" class="touch-actions">
      <button v-if="navigation?.state.active" class="touch-stop" @click="navigation?.cancel()">
        Stop walking
      </button>
      <button
        class="touch-jump"
        aria-label="Jump"
        @pointerdown.prevent="jumpStart"
        @pointerup.prevent="controller?.jump(false)"
        @pointercancel="controller?.jump(false)"
        @lostpointercapture="controller?.jump(false)"
      >
        <svg
          width="26"
          height="26"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="m5 11 7-7 7 7M12 4v13M6 21h12" />
        </svg>
      </button>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, shallowRef, onMounted, onBeforeUnmount, watch } from 'vue';
import nipplejs, { type JoystickManager } from 'nipplejs';
import ControllerJoystick, { isMovementBlocked } from '@/models/playerSelf/ControllerJoystick';
import { useAppStore } from '@/stores/appStore';
import { usePlayerStore } from '@/stores/playerStore';
import { tapNavigation, type TapNavigation } from '@/services/TapNavigation';
import { useMachineStore } from '@/stores/machineStore';
const app = useAppStore();
const player = usePlayerStore();
const machine = useMachineStore();
const blocked = computed(isMovementBlocked);
const moved = ref(false),
  looked = ref(false);
const moveArea = ref<HTMLElement | null>(null),
  lookArea = ref<HTMLElement | null>(null),
  actionsArea = ref<HTMLElement | null>(null);
let actionsResize: ResizeObserver | undefined;
function alignActionDock(): void {
  const bounds = actionsArea.value?.getBoundingClientRect();
  if (!bounds?.height || blocked.value || !app.touchControls) {
    document.body.style.removeProperty('--touch-actions-clearance');
    return;
  }
  document.body.style.setProperty('--touch-actions-clearance', `${innerHeight - bounds.top + 8}px`);
}
let controller: ControllerJoystick | null = null;
const navigation = shallowRef<TapNavigation | null>(null);
let joystick: JoystickManager | null = null;
function createStick(): void {
  joystick?.destroy();
  joystick = null;
  if (!moveArea.value || blocked.value || !controller) return;
  joystick = nipplejs.create(controller.getOptionsMove(moveArea.value));
  joystick.on('move', (_event, data) => {
    if (!moved.value && data.distance > 40) moved.value = true;
    controller?.setForward(data);
  });
  joystick.on('end', () => controller?.moveEnd());
}
function jumpStart(event: PointerEvent): void {
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  controller?.jump(true);
}
function resize(): void {
  controller?.reset();
  createStick();
  alignActionDock();
}
watch(
  blocked,
  () => {
    controller?.reset();
    createStick();
    alignActionDock();
  },
  { flush: 'post' }
);
watch(() => [app.touchControls, navigation.value?.state.active], alignActionDock, {
  flush: 'post',
});
onMounted(() => {
  if (window.scene) navigation.value = tapNavigation(window.scene);
  controller = new ControllerJoystick(
    lookArea.value,
    undefined,
    (x, y) => navigation.value?.tap(x, y),
    () => navigation.value?.cancel()
  );
  createStick();
  if (typeof ResizeObserver !== 'undefined') actionsResize = new ResizeObserver(alignActionDock);
  if (actionsArea.value) actionsResize?.observe(actionsArea.value);
  alignActionDock();
  window.visualViewport?.addEventListener('resize', alignActionDock);
  window.addEventListener('resize', resize);
});
onBeforeUnmount(() => {
  window.removeEventListener('resize', resize);
  window.visualViewport?.removeEventListener('resize', alignActionDock);
  actionsResize?.disconnect();
  document.body.style.removeProperty('--touch-actions-clearance');
  joystick?.destroy();
  controller?.dispose();
});
</script>
<style scoped>
.touch-controls {
  position: absolute;
  inset: 0;
  z-index: 99;
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
  color: #d6edf7;
  font:
    12px Arial,
    sans-serif;
  text-transform: none;
  letter-spacing: normal;
  font-weight: 400;
}
.touch-look {
  position: absolute;
  inset: 0;
  touch-action: none;
  pointer-events: auto;
}
.touch-look > span {
  position: absolute;
  top: 50%;
  right: 18px;
  font-size: 10px;
  text-shadow: 0 1px 3px #000;
  pointer-events: none;
}
button {
  pointer-events: auto;
  touch-action: none;
  color: #d6edf7;
  background: #112735e8;
  border: 1px solid #638c9f;
  border-radius: 8px;
  min-width: 44px;
  min-height: 44px;
  padding: 8px 12px;
  font: inherit;
}
button:active {
  background: #366175;
}
button:disabled {
  opacity: 0.5;
}
.touch-movement {
  position: absolute;
  bottom: calc(72px + env(safe-area-inset-bottom));
  left: max(12px, env(safe-area-inset-left));
  width: 140px;
  height: 140px;
}
#controller_box_move {
  width: 140px;
  height: 130px;
  touch-action: none;
  pointer-events: auto;
}
.touch-movement > span {
  display: block;
  font-size: 10px;
  text-align: center;
  color: #ecfaff;
  text-shadow: 0 1px 3px #000;
}
.touch-actions {
  position: absolute;
  bottom: calc(72px + env(safe-area-inset-bottom));
  right: max(12px, env(safe-area-inset-right));
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 7px;
  max-width: 45%;
}
.touch-jump {
  border-radius: 50%;
  display: grid;
  place-items: center;
  color: #b6f4ff;
  border: 1px solid #b6f4ff99;
  background: #091b29b8;
  width: 64px;
  height: 64px;
}
@media (orientation: landscape) and (max-height: 540px) {
  .touch-movement {
    bottom: calc(12px + env(safe-area-inset-bottom));
    width: 124px;
    height: 124px;
  }
  #controller_box_move {
    width: 124px;
    height: 115px;
  }
  .touch-actions {
    bottom: calc(12px + env(safe-area-inset-bottom));
    max-width: 130px;
    align-items: flex-end;
  }
}
@media (min-width: 641px), (orientation: landscape) {
  .inspecting .touch-movement {
    left: calc(min(42vw, 500px) + 18px);
    bottom: 8px;
  }
}
.tap-walk-status {
  position: absolute;
  left: 50%;
  bottom: 130px;
  transform: translateX(-50%);
  max-width: 65%;
  padding: 5px 9px;
  background: #102c3bd9;
  border-radius: 7px;
  font-size: 12px;
  pointer-events: none;
  text-align: center;
}
</style>

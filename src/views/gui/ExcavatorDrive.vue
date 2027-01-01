<script setup lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { driveLock, enterExcavator, type CabReading } from '@/services/ExcavatorCab';
import { useDialogFocus } from './useDialogFocus';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{ id: string; embedded?: boolean }>();
const emit = defineEmits<{ deployed: []; feedback: [value: string]; exit: [] }>();
const buildings = useBuildingStore(),
  production = useProductionStore();
const site = computed(() => buildings.placedBuildings.find((s) => s.id === props.id));
const lock = computed(() => driveLock(site.value));
const unit = computed(() => production.data.units[props.id]);
const busy = ref(false),
  message = ref(''),
  survey = ref(false);
const cabElement = ref<HTMLElement | null>(null);
const reading = shallowRef<CabReading | null>(null);
const active = computed(() => !!reading.value);
const trapFocus = useDialogFocus(active, cabElement);
const controls = [
  { code: 'KeyA', alias: 'ArrowLeft', label: 'Turn left', angle: 0 },
  { code: 'KeyD', alias: 'ArrowRight', label: 'Turn right', angle: 180 },
  { code: 'KeyW', alias: 'ArrowUp', label: 'Forward', angle: 90 },
  { code: 'KeyS', alias: 'ArrowDown', label: 'Reverse', angle: -90 },
];
const keys = new Set<string>(),
  touches = new Map<number, string>();
const held = ref(new Set<string>());
const input = { throttle: 0, turn: 0, brake: false };
let cab: ReturnType<typeof enterExcavator> | undefined;
function sync() {
  const codes = new Set([...keys, ...touches.values()]);
  held.value = codes;
  input.throttle = Number(codes.has('KeyW')) - Number(codes.has('KeyS'));
  input.turn = Number(codes.has('KeyD')) - Number(codes.has('KeyA'));
  input.brake = codes.has('Space');
  if (codes.size) message.value = '';
}
function stop() {
  keys.clear();
  touches.clear();
  sync();
  input.brake = true;
}
function press(e: PointerEvent, code: string) {
  if (e.button !== 0 || busy.value) return;
  captureControlPointer(e);
  touches.set(e.pointerId, code);
  sync();
}
function release(e: PointerEvent) {
  if (touches.delete(e.pointerId)) sync();
}
function focusControl(code: string, down: boolean) {
  if (down && busy.value) return;
  if (down) keys.add(code);
  else keys.delete(code);
  sync();
}
function key(e: KeyboardEvent) {
  // Focused controls own Space on both press and release (including gamepad A).
  if (e.code === 'Space' && e.target instanceof Element && e.target.closest('button')) return;
  if (
    e.type === 'keydown' &&
    e.target instanceof Element &&
    (e.target.closest('input,select,textarea') ||
      (e.target.closest('[role=tablist]') &&
        ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Space', 'Enter'].includes(e.code)) ||
      (e.code === 'Space' && e.target.closest('button')))
  )
    return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.code === 'Tab') return;
  e.stopImmediatePropagation();
  const control = controls.find((c) => c.code === e.code || c.alias === e.code);
  if (control || e.code === 'Space') {
    e.preventDefault();
    if (e.type === 'keydown') keys.add(control?.code ?? e.code);
    else keys.delete(control?.code ?? e.code);
    sync();
  } else if (!e.repeat && !busy.value && e.type === 'keydown') {
    if (e.code === 'Escape') props.embedded ? emit('exit') : leave();
    if (e.code === 'KeyE' && !props.embedded) void deploy();
    if (e.code === 'KeyV') changeView();
  }
}
function changeView() {
  if (cab) survey.value = cab.toggleView();
}
function enter() {
  if (cab || !site.value || busy.value) return;
  survey.value = false;
  message.value = '';
  stop();
  try {
    cab = enterExcavator(window.scene, site.value, input, (value) => {
      reading.value = value;
      if (props.embedded)
        emit('feedback', message.value || value.warning || (value.speed ? '' : value.issue));
    });
    window.miniMap?.hide();
    window.addEventListener('keydown', key, true);
    window.addEventListener('keyup', key, true);
    window.addEventListener('blur', stop);
    document.addEventListener('visibilitychange', stop);
  } catch (error) {
    message.value = error instanceof Error ? error.message : 'Could not start Terr-C.';
    emit('feedback', message.value);
  }
}
function leave() {
  if (cab && !buildings.worldBuild && !props.embedded) window.miniMap?.show();
  window.removeEventListener('keydown', key, true);
  window.removeEventListener('keyup', key, true);
  window.removeEventListener('blur', stop);
  document.removeEventListener('visibilitychange', stop);
  cab?.close();
  cab = undefined;
  reading.value = null;
  message.value = '';
}
onBeforeUnmount(leave);
onMounted(() => {
  if (props.embedded) enter();
});

async function deploy() {
  if (!cab || busy.value || !reading.value) return false;
  stop();
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  if (reading.value.issue && reading.value.speed === 0) {
    emit('feedback', reading.value.issue);
    return false;
  }
  busy.value = true;
  const travelled = reading.value.distance;
  try {
    await cab.deploy();
    leave();
    message.value = 'Deployed · ' + travelled.toFixed(1) + ' m from the previous site.';
    emit('deployed');
    return true;
  } catch (error) {
    message.value = error instanceof Error ? error.message : 'Could not save. Retry or cancel.';
    emit('feedback', message.value);
    return false;
  } finally {
    busy.value = false;
  }
}
async function park() {
  if (!reading.value || !cab?.changed()) {
    leave();
    return true;
  }
  return deploy();
}
defineExpose({
  park,
  resume: enter,
  cancel: leave,
  moved: () => (reading.value?.distance ?? 0) > 0.01,
});
async function releaseOrder() {
  busy.value = true;
  try {
    const cleared =
      (!unit.value?.oreDepositId || (await production.assignOre(props.id, null))) &&
      (await production.configureExcavation(props.id, { mode: 'quarry', yaw: 0, pitch: 0 }));
    message.value = cleared ? '' : production.message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section v-if="!embedded" class="drive-entry" data-testid="excavator-drive">
    <button type="button" :disabled="!!lock || busy" @click="enter" data-testid="drive-terr-c">
      <WorldBuildIcon name="road" /> Drive Terr-C
    </button>
    <span role="status">{{ message || lock || 'Move the rig and deploy on clear ground.' }}</span>
    <button
      v-if="unit?.oreDepositId || unit?.excavationPlan?.mode === 'tunnel'"
      type="button"
      :disabled="busy"
      @click="releaseOrder"
    >
      Switch to local quarry
    </button>
  </section>
  <Teleport to="body" :disabled="embedded">
    <section
      v-if="reading"
      ref="cabElement"
      :role="embedded ? undefined : 'dialog'"
      :aria-modal="embedded ? undefined : true"
      aria-label="Drive Terr-C"
      class="crawler-cab"
      :class="{ embedded }"
      data-testid="excavator-cab"
      @keydown="!embedded && trapFocus($event)"
      @contextmenu.prevent
    >
      <header v-if="!embedded">
        <div class="readout">
          <strong>Terr-C</strong>
          <b>{{ reading.speed.toFixed(1) }} m/s</b>
          <span>{{ reading.heading }}°</span>
          <span data-testid="drive-distance">{{ reading.distance.toFixed(1) }} m</span>
          <span>{{ reading.regolith }} regolith</span>
        </div>
        <span v-if="reading.waypoint" class="waypoint">
          <WorldBuildIcon
            name="back"
            :style="{ transform: 'rotate(' + (reading.waypoint.angle + Math.PI / 2) + 'rad)' }"
          />
          Waypoint · {{ reading.waypoint.distance.toFixed(1) }} m
        </span>
        <button type="button" @click="changeView" :aria-pressed="survey" title="Switch camera (V)">
          <WorldBuildIcon :name="survey ? 'road' : 'drone'" />{{ survey ? 'Chase' : 'High view' }}
        </button>
        <button type="button" @click="leave" :disabled="busy" title="Return to previous site (Esc)">
          <WorldBuildIcon name="undo" />Cancel
        </button>
      </header>
      <div class="drive-pad">
        <button
          type="button"
          v-for="c in controls"
          :key="c.code"
          :aria-label="c.label"
          :class="c.code"
          :aria-pressed="held.has(c.code)"
          :disabled="busy"
          @pointerdown.prevent="press($event, c.code)"
          data-gamepad-hold
          @keydown.space.stop.prevent="focusControl(c.code, true)"
          @keyup.space.stop.prevent="focusControl(c.code, false)"
          @blur="focusControl(c.code, false)"
          @lostpointercapture="release"
          @pointerup="release"
          @pointercancel="release"
        >
          <WorldBuildIcon name="back" :style="{ transform: 'rotate(' + c.angle + 'deg)' }" />
          <kbd>{{ c.code.slice(-1) }}</kbd>
        </button>
      </div>
      <footer>
        <div
          v-if="!embedded"
          class="feedback"
          :class="{ warn: message || reading.warning || (!reading.speed && reading.issue) }"
          role="status"
        >
          {{ message || reading.warning || reading.issue || 'Ground clear' }}
        </div>
        <div class="commands">
          <span v-if="embedded"
            >{{ reading.speed.toFixed(1) }} m/s · {{ reading.homeDistance.toFixed(1) }} m from
            home</span
          >
          <button v-if="embedded" type="button" @click="changeView">
            {{ survey ? 'Chase' : 'High view' }}
          </button>
          <button
            type="button"
            @pointerdown.prevent="press($event, 'Space')"
            data-gamepad-hold
          @keydown.space.stop.prevent="focusControl('Space', true)"
            @keyup.space.stop.prevent="focusControl('Space', false)"
            @blur="focusControl('Space', false)"
            @pointerup="release"
            @pointercancel="release"
            @lostpointercapture="release"
            :aria-pressed="held.has('Space')"
          >
            <WorldBuildIcon name="pause" /> Brake <kbd>Space</kbd>
          </button>
          <button
            v-if="!embedded"
            type="button"
            class="deploy"
            :disabled="!!reading.issue || busy"
            @click="deploy"
            data-testid="drive-deploy"
          >
            <WorldBuildIcon name="pin" />{{ busy ? 'Saving…' : 'Deploy' }} <kbd>E</kbd>
          </button>
        </div>
      </footer>
    </section>
  </Teleport>
</template>

<style scoped>
.crawler-cab.embedded {
  position: absolute;
  z-index: 0;
  justify-content: flex-end;
  padding-top: 0;
}

:global(body:has(.crawler-cab) #app) {
  visibility: hidden;
}
:global(body:has(.crawler-cab) #canvas) {
  visibility: visible;
}
.waypoint,
.drive-entry,
.crawler-cab header,
.commands,
.readout,
.drive-entry button,
.crawler-cab button {
  display: flex;
  align-items: center;
  gap: 8px;
}
.drive-entry {
  flex-wrap: wrap;
  padding: 10px;
  color: #c4dce4;
  background: #10242d;
  border: 1px solid #294859;
  font:
    500 13px/1.4 system-ui,
    sans-serif;
  border-radius: 10px;
  grid-column: 1/-1;
}
.drive-entry span {
  flex: 1 1 145px;
}
.drive-entry button,
.crawler-cab button {
  justify-content: center;
  min-height: 44px;
  padding: 9px 14px;
  border: 1px solid #578295;
  border-radius: 9px;
  background: #10262ff2;
  color: #effaff;
  font:
    650 14px/1.15 system-ui,
    sans-serif;
  cursor: pointer;
  touch-action: none;
}
.drive-entry button:first-child,
.crawler-cab button.deploy {
  background: #80eed7;
  color: #071e22;
}
.drive-entry button:disabled,
.crawler-cab button:disabled {
  color: #a7b8c0;
  background: #142732ed;
  cursor: default;
}
.drive-entry button:enabled:hover,
.crawler-cab button:enabled:hover {
  border-color: white;
}
.crawler-cab {
  --edge: clamp(12px, 3vmin, 32px);
  position: fixed;
  inset: 0;
  z-index: 100000;
  padding: max(var(--edge), env(safe-area-inset-top)) max(var(--edge), env(safe-area-inset-right))
    max(var(--edge), env(safe-area-inset-bottom)) max(var(--edge), env(safe-area-inset-left));
  font:
    550 14px/1.4 system-ui,
    sans-serif;
  font-variant-numeric: tabular-nums;
  color: white;
  background: linear-gradient(#07191f52, transparent 17%, transparent 78%, #07191f66);
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}
.crawler-cab header {
  flex-wrap: wrap;
}
.readout,
.feedback,
.waypoint {
  background: #081b22e8;
  border: 1px solid #74929d91;
  padding: 10px 15px;
  border-radius: 10px;
}
.readout {
  margin-right: auto;
  gap: 16px;
}
.waypoint {
  color: #ffcf8e;
}
.readout strong {
  color: #80eed7;
  font-size: 16px;
}
.readout b {
  min-width: 64px;
}
.crawler-cab kbd {
  font:
    600 12px ui-monospace,
    monospace;
  opacity: 0.8;
}
.drive-pad {
  display: contents;
}
.drive-pad button {
  position: absolute;
  bottom: max(var(--edge), env(safe-area-inset-bottom));
  min-width: clamp(64px, 7vw, 92px);
  min-height: clamp(60px, 8vw, 88px);
  flex-direction: column;
  border-radius: 15px;
  font-size: 22px;
}
.drive-pad .build-icon {
  width: 28px;
  height: 28px;
}
.KeyA,
.KeyD {
  left: max(var(--edge), env(safe-area-inset-left));
}
.KeyD {
  transform: translateX(calc(100% + 8px));
}
.KeyW,
.KeyS {
  right: max(var(--edge), env(safe-area-inset-right));
}
.KeyW {
  transform: translateY(calc(-100% - 8px));
}
.crawler-cab button[aria-pressed='true'] {
  color: #05242d;
  background: #80eed7;
}
.crawler-cab footer {
  display: grid;
  justify-items: center;
  gap: 10px;
  align-self: center;
  text-align: center;
  max-width: 45vw;
}
.feedback {
  color: #80eed7;
}
.feedback.warn {
  color: #ffcb88;
}
.commands button {
  min-width: 120px;
}
@media (max-width: 720px) {
  .crawler-cab header {
    justify-content: space-between;
  }
  .readout {
    width: 100%;
    justify-content: space-between;
    font-size: 12px;
    gap: 4px;
    padding: 8px;
  }
  .waypoint {
    order: 1;
    margin: auto;
    padding: 6px 8px;
    font-size: 12px;
  }
  .readout strong {
    font-size: 14px;
  }
  .readout b {
    min-width: auto;
  }
  .crawler-cab kbd {
    display: none;
  }
  .commands button {
    min-width: 0;
    padding: 9px;
  }
  .crawler-cab footer {
    max-width: 100%;
    margin-bottom: 154px;
  }
  .feedback {
    font-size: 12px;
    padding: 6px 8px;
    max-width: 85vw;
  }
}
@media (max-width: 720px) and (orientation: landscape) {
  .crawler-cab footer {
    max-width: 40vw;
    margin-bottom: 0;
  }
  .readout {
    width: auto;
  }
  .readout span:last-child {
    display: none;
  }
  .drive-pad button {
    min-width: 48px;
  }
}
</style>

<script setup lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import { computed, onMounted, onBeforeUnmount, reactive, ref } from 'vue';
import { useBorerStore } from '@/stores/borerStore';
import { useProductionStore } from '@/stores/productionStore';
import { usePlayerStore } from '@/stores/playerStore';
import {
  atlasBearing,
  bearingDelta,
  BORE_HOLD,
  BORE_TRAINING,
  BORE_RANGE,
  boreLoad,
  veinAim,
} from '@/models/machines/Borer';
import { borerTrailLength } from '@/models/machines/BoreFreight';
import { gameplayCode } from '@/models/playerSelf/GameplayKeyboard';
import { lookingBack } from '@/services/BorerView';

const props = defineProps<{ embedded?: boolean }>();
const emit = defineEmits<{ exit: []; layout: [value: { top: number; bottom: number }] }>();
const cab = useBorerStore(),
  production = useProductionStore();
const current = computed(() => cab.rig?.trail.at(-1));
const elevation = computed(() => {
  const p = current.value;
  return p && cab.rig ? signed(p.y - cab.rig.trail[0].y, 1) + ' m' : '—';
});
const truck = computed(() =>
  cab.rig?.truckId ? production.data.units[cab.rig.truckId] : undefined
);
const tunnelLength = computed(() => (cab.rig ? borerTrailLength(cab.rig.trail) : 0));
const truckState = computed(() => {
  const t = truck.value;
  if (!t) return;
  const run = t.motion?.bore;
  const details = [t.status || 'Assigned'];
  if (t.cargo?.borerId === cab.activeId)
    details.push(t.cargo.quantity + (t.cargo.itemId === 'iron_ore' ? ' iron' : ' silica'));
  if (run?.sourceId === cab.activeId) {
    if (run.returning) details.push(run.distance.toFixed(1) + ' m to portal');
    else if (t.motion?.phase !== 'loading')
      details.push((tunnelLength.value - run.distance).toFixed(1) + ' m behind');
  }
  return details.join(' · ');
});
function signed(value: number, d = 0) {
  return (value > 0 ? '+' : '') + value.toFixed(d);
}
function aimGuide(delta: number, negative: string, positive: string) {
  const degrees = Math.round(Math.abs(delta));
  return degrees ? (delta < 0 ? negative : positive) + ' ' + degrees + '°' : 'Aligned';
}
const target = computed(() => {
  const item = cab.target,
    p = current.value;
  if (!item || !p) return;
  const aim = veinAim(p, item);
  const yaw = bearingDelta(cab.heading, aim.heading);
  const pitch = aim.pitch - cab.pitch;
  return {
    label: item.itemId === 'iron_ore' ? 'Iron' : 'Silica',
    range: aim.distance.toFixed(1) + ' m',
    yaw: aimGuide(yaw, 'Left', 'Right'),
    pitch: aimGuide(pitch, 'Lower', 'Raise'),
    horizontal: Math.max(-1, Math.min(1, yaw / 30)),
    vertical: Math.max(-1, Math.min(1, pitch / 30)),
    remaining: item.capacity - item.spent,
  };
});
const directionKeys = [
  ['up', 'R', 'Raise', 0, 1],
  ['down', 'F', 'Lower', 0, -1],
  ['left', 'A', 'Left', -1, 0],
  ['right', 'D', 'Right', 1, 0],
  ['forward', 'W', 'Advance', 0, 0],
  ['reverse', 'S', 'Reverse', 0, 0],
] as const;
type Key = (typeof directionKeys)[number];
const holds = reactive(new Map<string, Key>());
const root = ref<HTMLDivElement>();
const instruments = ref<HTMLElement>(),
  driveFooter = ref<HTMLElement>();
let layoutObserver: ResizeObserver | undefined;
let repeat: ReturnType<typeof setInterval> | undefined;
function held(key: string) {
  return [...holds.values()].some((k) => k[0] === key);
}
function throttle() {
  const forward = held('forward'),
    reverse = held('reverse');
  const next = forward === reverse ? 0 : forward ? 1 : -1;
  if (next !== cab.throttle) cab.drive(next);
  if (forward && reverse) cab.pulse = 0;
}
function steer() {
  const yaw = Number(held('right')) - Number(held('left'));
  const pitch = Number(held('up')) - Number(held('down'));
  if (yaw || pitch) cab.steer(yaw * 2, pitch * 2);
}
function take(key: Key, owner: string) {
  if (holds.has(owner)) return;
  holds.set(owner, key);
  if (key[3] || key[4]) {
    cab.steer(key[3], key[4]);
    if (!repeat) repeat = setInterval(steer, 95);
  } else throttle();
}
function release(owner: string, canceled = false) {
  if (!holds.delete(owner)) return;
  if (!holds.size) {
    clearInterval(repeat);
    repeat = undefined;
  }
  throttle();
  if (canceled && !cab.throttle) cab.pulse = 0;
}
function reset() {
  holds.clear();
  clearInterval(repeat);
  repeat = undefined;
  cab.drive(0);
  cab.pulse = 0;
}
function command(code: string) {
  if (code === 'KeyV') {
    lookingBack.value = !lookingBack.value;
    return;
  }
  reset();
  if (code === 'Escape') props.embedded ? emit('exit') : cab.exit();
  if (code === 'Space') void cab.stop();
  if (code === 'KeyT') void cab.toggleAuto();
}
function keys(e: KeyboardEvent) {
  if (
    e.type === 'keydown' &&
    e.target instanceof Element &&
    (e.target.closest('input,select,textarea') ||
      (e.target.closest('[role=tablist]') &&
        ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Space', 'Enter'].includes(e.code)) ||
      (e.code === 'Space' && e.target.closest('button')))
  )
    return;
  if (e.code === 'Tab' || !cab.activeId || e.ctrlKey || e.metaKey || e.altKey) return;
  const code = gameplayCode(e);
  const key = directionKeys.find(([, k]) => 'Key' + k === code);
  e.stopImmediatePropagation();
  if (!key && !['Escape', 'KeyV', 'KeyT', 'Space'].includes(code)) return;
  e.preventDefault();
  if (e.repeat) return;
  if (key) take(key, code);
  else command(code);
}
function up(e: KeyboardEvent) {
  release(gameplayCode(e));
}
function hold(e: PointerEvent, key: Key) {
  if (e.button !== 0) return;
  captureControlPointer(e);
  take(key, String(e.pointerId));
}
function tap(e: MouseEvent, key: Key) {
  if (e.detail !== 0) return; // Native Enter activation, not a second pointer stroke.
  take(key, 'enter');
  release('enter');
}
function visibility() {
  if (document.hidden) reset();
}
onMounted(() => {
  if (props.embedded) {
    const layout = () =>
      emit('layout', {
        top: (instruments.value?.getBoundingClientRect().height ?? 70) + 12,
        bottom: (driveFooter.value?.getBoundingClientRect().height ?? 200) + 28,
      });
    layoutObserver = new ResizeObserver(layout);
    if (instruments.value) layoutObserver.observe(instruments.value);
    if (driveFooter.value) layoutObserver.observe(driveFooter.value);
    layout();
  }
  if (document.pointerLockElement) document.exitPointerLock?.();
  lookingBack.value = false;
  window.miniMap?.hide();
  const player = usePlayerStore(),
    self = player.selfPlayer;
  if (self) {
    player.setForward(self.id, {
      front: false,
      back: false,
      left: false,
      right: false,
      walk: false,
      sprint: false,
      isMoving: false,
    });
    player.setJump(self.id, false);
  }
  root.value?.focus({ preventScroll: true });
  window.addEventListener('keydown', keys, true);
  window.addEventListener('keyup', up, true);
  window.addEventListener('blur', reset);
  document.addEventListener('visibilitychange', visibility);
});
onBeforeUnmount(() => {
  layoutObserver?.disconnect();
  window.removeEventListener('keydown', keys, true);
  window.removeEventListener('keyup', up, true);
  window.removeEventListener('blur', reset);
  document.removeEventListener('visibilitychange', visibility);
  reset();
  lookingBack.value = false;
  if (!props.embedded) window.miniMap?.show();
});
</script>
<template>
  <section
    ref="root"
    class="cab no_focus_game"
    :class="{ embedded }"
    data-testid="borer-cab"
    tabindex="-1"
    aria-label="Tunnel borer"
    @contextmenu.prevent
    @wheel.prevent
  >
    <header ref="instruments">
      <div class="panel instrument">
        <div class="identity">
          <strong>Tunnel borer</strong>
          <span>{{ lookingBack ? 'Rear camera' : cab.rig?.auto ? 'Guided' : 'Manual' }}</span>
        </div>
        <div>
          <small>Heading</small
          ><b data-testid="borer-bearing">{{ Math.round(atlasBearing(cab.heading)) % 360 }}°</b>
        </div>
        <div>
          <small>Head</small><b data-testid="borer-pitch">{{ signed(cab.pitch) }}°</b>
        </div>
        <div>
          <small>Height</small><b data-testid="borer-elevation">{{ elevation }}</b>
        </div>
      </div>
      <nav>
        <button data-testid="borer-camera" @click="command('KeyV')">
          {{ lookingBack ? 'Front' : 'Rear' }} view <kbd>V</kbd>
        </button>
        <button v-if="!embedded" data-testid="borer-exit" @click="command('Escape')">
          Exit <kbd>Esc</kbd>
        </button>
      </nav>
    </header>
    <div v-if="target" class="panel guidance" data-testid="borer-aim">
      <svg viewBox="-22 -22 44 44" aria-hidden="true">
        <circle r="20" />
        <path d="M0 -20V20M-20 0H20" />
        <circle r="6" />
        <circle r="3" class="aim" :cx="target.horizontal * 13" :cy="-target.vertical * 13" />
      </svg>
      <div>
        <b>{{ target.label }} · {{ target.range }}</b>
        <span v-if="!target.remaining">Depleted</span>
        <span v-else-if="cab.rig?.auto">{{ target.remaining }} units left</span>
        <span v-else-if="target.yaw === 'Aligned' && target.pitch === 'Aligned'">On target</span>
        <span v-else>{{ target.yaw }} · {{ target.pitch }}</span>
      </div>
    </div>
    <footer ref="driveFooter">
      <div v-if="cab.rig" class="panel telemetry">
        <span
          >Tunnel <b>{{ tunnelLength }} / {{ BORE_RANGE }} m</b></span
        >
        <span
          >Ore <b>{{ boreLoad(cab.rig) }} / {{ BORE_HOLD }}</b></span
        >
        <span
          >Delivered <b>{{ cab.rig.delivered }}</b></span
        >
      </div>
      <div class="status panel" data-testid="borer-status">
        <span v-if="!embedded">{{ cab.message || cab.rig?.status || 'No machine connected' }}</span>
        <small v-if="cab.rig && cab.rig.driven < BORE_TRAINING"
          >Manual cuts to unlock guidance · {{ cab.rig.driven }} / {{ BORE_TRAINING }}</small
        >
        <small v-else-if="truckState" data-testid="borer-escort">Terr-D · {{ truckState }}</small>
        <small v-else-if="!target">Select a surveyed vein at the dock</small>
      </div>
      <div class="controls">
        <button
          v-for="k in directionKeys"
          :key="k[0]"
          :class="[k[0], { pressed: held(k[0]) }]"
          :data-testid="'borer-' + k[0]"
          @pointerdown.prevent="hold($event, k)"
          data-gamepad-hold
          @keydown.space.stop.prevent="!$event.repeat && take(k, 'focus:' + k[0])"
          @keyup.space.stop.prevent="release('focus:' + k[0])"
          @blur="release('focus:' + k[0], true)"
          @pointerup="release(String($event.pointerId))"
          @pointercancel="release(String($event.pointerId), true)"
          @lostpointercapture="release(String($event.pointerId), true)"
          @click="tap($event, k)"
        >
          <kbd>{{ k[1] }}</kbd
          >{{ k[2] }}
        </button>
        <button class="stop" data-testid="borer-stop" @click="command('Space')">
          Stop <kbd>Space</kbd>
        </button>
        <button
          class="auto"
          data-testid="borer-auto"
          :aria-pressed="cab.rig?.auto"
          @click="command('KeyT')"
        >
          {{ cab.rig?.auto ? 'Manual' : 'Auto' }} <kbd>T</kbd>
        </button>
      </div>
    </footer>
  </section>
</template>
<style scoped>
.cab.embedded {
  position: absolute;
  z-index: 0;
  padding-top: 0;
}

.cab {
  --line: #76adbf66;
  --glass: #081a25ed;
  --signal: #82edda;
  position: absolute;
  inset: 0;
  z-index: 500;
  outline: none;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: max(14px, env(safe-area-inset-top)) max(14px, env(safe-area-inset-right))
    max(14px, env(safe-area-inset-bottom)) max(14px, env(safe-area-inset-left));
  color: #e8f8ff;
  font:
    500 14px/1.35 system-ui,
    sans-serif;
  font-variant-numeric: tabular-nums;
  text-transform: none;
  letter-spacing: normal;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  background: linear-gradient(180deg, #07141d4d, transparent 26%, transparent 64%, #07141d66);
  pointer-events: auto;
}
header,
nav,
.panel,
button {
  display: flex;
  align-items: center;
  gap: 8px;
}
header {
  justify-content: space-between;
  align-items: flex-start;
}
.panel,
button {
  border-radius: 12px;
  border: 1px solid var(--line);
  background: var(--glass);
  box-shadow: 0 4px 14px #06132242;
}
.panel {
  padding: 9px 15px;
}
.instrument {
  gap: 0;
}
.instrument div {
  white-space: nowrap;
  display: grid;
  gap: 1px;
}
.instrument div + div {
  border-left: 1px solid var(--line);
  margin-left: 14px;
  padding-left: 14px;
}
.instrument b {
  font-size: 16px;
}
.instrument small,
.identity span,
.telemetry,
.guidance span,
.status small {
  color: #bcdae5;
  font-size: 12px;
}
.instrument strong,
.status span,
.guidance b {
  color: var(--signal);
}
.identity strong {
  letter-spacing: 0.07em;
}
.guidance {
  position: absolute;
  top: max(14px, env(safe-area-inset-top));
  left: 50%;
  transform: translateX(-50%);
  padding: 9px 14px;
}
.guidance svg {
  width: 40px;
  fill: none;
  stroke: #76adbf88;
  stroke-width: 1;
}
.guidance .aim {
  fill: #ffbb66;
  stroke: #ffe7d3;
}
.guidance span {
  display: block;
}
button {
  border-color: #8cc4d4a8;
  color: inherit;
  font:
    600 14px/1.1 system-ui,
    sans-serif;
  padding: 9px 13px;
  cursor: pointer;
  min-height: 46px;
  touch-action: none;
  justify-content: center;
}
button:focus-visible {
  outline: 2px solid #ffbb66;
  outline-offset: 1px;
}
@media (hover: hover) {
  button:hover {
    border-color: var(--signal);
  }
}
button.forward {
  background: #24596a;
}
button.stop {
  color: #ffd9ad;
}
button.auto {
  border-color: var(--signal);
  color: var(--signal);
}
button.pressed,
button:active,
button[aria-pressed='true'] {
  background: var(--signal);
  color: #07242b;
}
kbd {
  border: 1px solid currentColor;
  border-radius: 4px;
  min-width: 1.35em;
  opacity: 0.9;
  padding: 3px 4px;
  font:
    600 11px system-ui,
    sans-serif;
}
footer {
  display: grid;
  position: relative;
  grid-template-columns: 1fr;
  gap: 5px;
  justify-items: center;
}
.telemetry {
  gap: 18px;
}
.telemetry b {
  color: #fff;
  padding-left: 3px;
}
.status {
  gap: 1px;
  flex-direction: column;
  align-items: center;
  text-align: center;
}
.status span {
  font-weight: 600;
}
.controls {
  display: grid;
  gap: 7px;
  align-self: end;
  width: 100%;
  grid-template-columns: repeat(2, minmax(88px, 102px)) 1fr repeat(2, minmax(99px, 119px));
  grid-template-areas: 'up down . forward reverse' 'left right . stop pilot';
}
.up {
  grid-area: up;
}
.down {
  grid-area: down;
}
.left {
  grid-area: left;
}
.right {
  grid-area: right;
}
.forward {
  grid-area: forward;
}
.reverse {
  grid-area: reverse;
}
.stop {
  grid-area: stop;
}
.auto {
  grid-area: pilot;
}
@media (min-width: 960px) {
  .controls {
    position: absolute;
    inset: auto 0 0;
  }
  .controls button {
    min-height: 52px;
  }
  .status,
  .telemetry {
    max-width: calc(100vw - 552px);
  }
}
@media (max-width: 960px) {
  .guidance {
    top: calc(73px + max(12px, env(safe-area-inset-top)));
    left: max(14px, env(safe-area-inset-left));
    transform: none;
  }
}
@media (max-width: 700px), (max-height: 530px) {
  .cab {
    padding: max(7px, env(safe-area-inset-top)) max(7px, env(safe-area-inset-right))
      max(7px, env(safe-area-inset-bottom)) max(7px, env(safe-area-inset-left));
    font-size: 12px;
  }
  .panel {
    border-radius: 9px;
    padding: 6px 8px;
  }
  .instrument div + div {
    margin-left: 7px;
    padding-left: 7px;
  }
  .instrument small,
  .identity span,
  .telemetry,
  .status small,
  .guidance span {
    font-size: 11px;
  }
  .instrument b {
    font-size: 13px;
  }
  .guidance {
    left: max(7px, env(safe-area-inset-left));
    top: calc(57px + max(7px, env(safe-area-inset-top)));
  }
  .guidance svg {
    width: 33px;
  }
  button {
    font-size: 12px;
    padding: 4px 6px;
    border-radius: 10px;
    gap: 5px;
  }
  .telemetry {
    gap: 9px;
  }
  .controls {
    gap: 5px;
  }
  .status {
    max-width: 92%;
  }
  nav {
    gap: 4px;
  }
}
@media (max-width: 700px) {
  .controls {
    grid-template-columns: repeat(2, 1fr) 0 repeat(2, 1.25fr);
  }
  .controls button {
    flex-direction: column;
    gap: 2px;
  }
  .controls kbd {
    border: 0;
    padding: 0;
    font-size: 10px;
    opacity: 0.76;
  }
  nav button {
    flex-direction: column;
    gap: 2px;
  }
  nav kbd {
    border: 0;
    padding: 0;
    font-size: 10px;
  }
}
@media (pointer: coarse) and (max-width: 700px) {
  kbd {
    display: none;
  }
  nav button {
    min-width: 44px;
  }
}
@media (max-width: 385px) {
  .instrument .identity {
    display: none;
  }
  .instrument div:nth-child(2) {
    margin-left: 0;
    border: 0;
    padding-left: 0;
  }
}
@media (max-height: 530px) and (min-width: 610px) {
  .controls {
    position: absolute;
    inset: auto 0 0;
    grid-template-columns: repeat(2, 68px) 1fr repeat(2, 77px);
  }
  .controls button {
    flex-direction: column;
    gap: 2px;
  }
  .controls kbd {
    border: 0;
    padding: 0;
    font-size: 10px;
  }
  .status,
  .telemetry {
    max-width: calc(100vw - 348px);
  }
  .telemetry {
    flex-wrap: wrap;
    justify-content: center;
    row-gap: 1px;
    max-width: calc(100vw - 344px);
  }
}
</style>

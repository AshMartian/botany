<script setup lang="ts">
import { commands, useMachineControlsStore } from '@/stores/machineControlsStore';
import { useBuildingStore } from '@/stores/buildingStore';
import {
  computed,
  nextTick,
  onMounted,
  onBeforeUnmount,
  ref,
  watch,
  watchPostEffect,
  type CSSProperties,
} from 'vue';
import { layoutLabels } from '@/services/DroneLabels';
import { Matrix, Vector3 } from '@babylonjs/core';
import { missingInputs } from '@/models/machines/AutomationFlow';
import FlowShortage from './FlowShortage.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import ActionFeedback from './ActionFeedback.vue';
import { actionFeedback, cooldownLabel } from '@/services/ActionFeedback';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { useAppStore } from '@/stores/appStore';
import { usePlayerStore } from '@/stores/playerStore';

const glance = useMachineGlanceStore(),
  app = useAppStore(),
  player = usePlayerStore();
const reading = computed(() => glance.card?.reading);
const missing = computed(() => reading.value && missingInputs(reading.value));
const expanded = ref(false);
const detail = computed(() => {
  const signal = (glance.connection && reading.value?.compact) || reading.value;
  return signal && signal.detail !== signal.label ? signal.detail : '';
});
const hint = computed(() => glance.feedback || glance.card?.hint || glance.trace);
const extraTrace = computed(() => glance.trace !== hint.value && glance.trace);
const hasDetails = computed(() => !!(detail.value || glance.stats.length || extraTrace.value));
watch([() => glance.readingKey, hasDetails], () => {
  expanded.value = false;
});
const controls = useMachineControlsStore();
const sites = useBuildingStore();
const residence = computed(
  () =>
    !glance.indicator &&
    glance.target &&
    sites.placedBuildings.find((s) => s.id === glance.target)?.floorPlan
);
const keys = computed(() =>
  commands.flatMap((id) => {
    const action = player.interactions.find((a) => a.key === id);
    if (!action) return [];
    if (app.isMobile) return [];
    const power = action.alias === 'POWER';
    const key = controls.bindings.key[id] || (power && controls.bindings.key.Power);
    const pad =
      controls.connected && (controls.bindings.pad[id] || (power && controls.bindings.pad.Power));
    if (!key && !pad) return [];
    return [
      {
        key,
        pad,
        id,
        icon: action.icon,
        label: id === 'F' && !glance.connection && !glance.worldTarget ? 'Console' : action.text,
        action,
      },
    ];
  })
);

// Project the current engine-space hit, outside the scrolling tool dock.
// Reuse the world-label placement rules and keep the aimed target clear.
const panel = ref<HTMLElement>();
const pinHeader = ref(false);
const position = ref<CSSProperties>({
  position: 'fixed',
  visibility: 'hidden',
  inset: 'auto',
  transform: 'none',
});
const leader = ref<{ x1: number; y1: number; x2: number; y2: number }>();
let frame = 0,
  timer: ReturnType<typeof setInterval> | undefined,
  alive = true;
function schedule() {
  if (!frame && alive)
    frame = requestAnimationFrame(() => {
      frame = 0;
      void place();
    });
}
async function place() {
  const node = panel.value;
  if (!node || !reading.value) return;
  const margin = 8;
  const reticle = document.querySelector('.crosshair-container')?.getBoundingClientRect();
  let anchor = {
    x: reticle?.width ? reticle.x + reticle.width / 2 : innerWidth / 2,
    y: reticle?.height ? reticle.y + reticle.height / 2 : innerHeight / 2,
  };
  const camera = window.camera?.babylonCamera,
    point = glance.focus;
  const canvas = window.scene?.getEngine().getRenderingCanvas()?.getBoundingClientRect();
  if (camera && point && canvas?.width && canvas.height) {
    const projected = Vector3.Project(
      new Vector3(point.x, point.y, point.z),
      Matrix.Identity(),
      camera.getTransformationMatrix(),
      camera.viewport.toGlobal(canvas.width, canvas.height)
    );
    if (projected.z < 0 || projected.z > 1) {
      position.value.visibility = 'hidden';
      leader.value = undefined;
      return;
    }
    anchor = { x: canvas.x + projected.x, y: canvas.y + projected.y };
  }
  const dock = document.querySelector('.gameplay-action-dock')?.getBoundingClientRect();
  const width = Math.max(
    0,
    Math.min(
      keys.value.length > 2 ? (controls.connected ? 366 : 318) : 284,
      innerWidth - 2 * margin,
      innerWidth < 620 && dock?.width ? Math.max(140, dock.left - 2 * margin) : Infinity
    )
  );
  const top = Math.max(
    margin,
    ...[...document.querySelectorAll('#top_bar,.guidance-hud')].map((el) => {
      const r = el.getBoundingClientRect();
      return r.width && r.height ? r.bottom + margin : margin;
    })
  );
  const bottom = Math.min(
    innerHeight - margin,
    ...[...document.querySelectorAll('.hotbar-container,.touch-actions,#controller_box_move')].map(
      (el) => {
        const r = el.getBoundingClientRect();
        return r.width && r.height ? r.top - margin : innerHeight - margin;
      }
    )
  );
  const leftFits = anchor.x - margin >= width + 32;
  const sideFits = leftFits || innerWidth - margin - anchor.x >= width + 32;
  const maxHeight = Math.max(
    44,
    Math.min(
      bottom - top,
      sideFits ? Infinity : Math.max(anchor.y - top - 32, bottom - anchor.y - 32)
    )
  );
  position.value = {
    ...position.value,
    width: width + 'px',
    maxWidth: width + 'px',
    maxHeight: maxHeight + 'px',
  };
  await nextTick();
  if (!alive || panel.value !== node) return;
  // Keep Close within reach unless a wrapped heading would obscure the readings.
  const header = node.querySelector('header');
  pinHeader.value = !!(expanded.value && header && header.offsetHeight + 48 <= maxHeight);
  const height = Math.min(node.scrollHeight + 2, maxHeight);
  const keepClear =
    dock?.width && dock.height
      ? {
          x: dock.x + dock.width / 2,
          y: dock.y + dock.height / 2,
          rx: dock.width / 2,
          ry: dock.height / 2,
        }
      : undefined;
  const label = layoutLabels(
    // Leave the lamp above the crosshair visible when there is room.
    [{ ...anchor, id: 'reading', width, rx: 18, ry: sideFits ? width / 2 : 84 }],
    innerWidth,
    top,
    Math.max(top + height, bottom),
    height,
    keepClear,
    // The third-person player stands to the right of the crosshair.
    leftFits
      ? { x: anchor.x + 48, y: anchor.y, rx: 48, ry: 24 }
      : !sideFits && anchor.y - top >= height + 32
        ? { x: anchor.x, y: anchor.y + 90, rx: 48, ry: 90 }
        : undefined
  ).get('reading');
  if (!label) return;
  const center = label.end;
  position.value = {
    ...position.value,
    left: center.x - width / 2 + 'px',
    top: center.y - height / 2 + 'px',
    visibility: 'visible',
  };
  const dx = anchor.x - center.x,
    dy = anchor.y - center.y;
  const edge = Math.min(
    width / 2 / Math.max(0.001, Math.abs(dx)),
    height / 2 / Math.max(0.001, Math.abs(dy))
  );
  leader.value = { x1: anchor.x, y1: anchor.y, x2: center.x + dx * edge, y2: center.y + dy * edge };
}
watchPostEffect(() => {
  void reading.value;
  void glance.target;
  void glance.indicator;
  void expanded.value;
  schedule();
});
onMounted(() => {
  window.addEventListener('resize', schedule);
  timer = setInterval(schedule, 150);
  schedule();
});
onBeforeUnmount(() => {
  alive = false;
  cancelAnimationFrame(frame);
  clearInterval(timer);
  window.removeEventListener('resize', schedule);
});
</script>
<template>
  <Teleport to="body">
    <svg v-if="reading && leader" class="machine-reading-leader" aria-hidden="true">
      <line v-bind="leader" />
    </svg>
    <aside
      v-if="reading && residence"
      :key="'residence:' + glance.readingKey"
      class="destination floating-reading no_focus_game"
      ref="panel"
      :style="position"
      @pointerdown.stop
      @mousedown.stop
      @click.stop
      @wheel.stop
      @touchstart.stop
      data-testid="tower-destination"
    >
      <span>{{ glance.name }}</span>
      <span v-if="glance.near && keys.length" class="glance-action">
        <ActionFeedback :action="keys[0].action" />
        {{ keys[0].key }} · {{ keys[0].label }}
        <small v-if="actionFeedback.remainingMs > 0" class="cooldown-countdown">{{
          cooldownLabel()
        }}</small>
      </span>
      <span v-else>{{ residence.floors.length }} floors</span>
    </aside>
    <aside
      v-else-if="reading"
      :key="glance.readingKey"
      class="glance floating-reading no_focus_game"
      ref="panel"
      :style="position"
      @pointerdown.stop
      @mousedown.stop
      @click.stop
      @wheel.stop
      @touchstart.stop
      data-testid="machine-glance"
      :data-state="reading.state"
    >
      <header :class="{ pinned: pinHeader }">
        <div class="identity">
          <div class="headline">
            <strong>{{ glance.name }}</strong>
            <span class="signal">
              <FlowShortage v-if="missing" :label="reading.label" :missing="missing" />
              <template v-else>{{
                (glance.connection && reading.compact?.label) || reading.label
              }}</template>
            </span>
          </div>
          <div v-if="glance.connection" class="endpoints" data-testid="line-endpoints">
            {{ glance.connection.endpoints }}
          </div>
        </div>
        <button
          v-if="hasDetails"
          type="button"
          class="details-toggle"
          :aria-label="expanded ? 'Hide details' : 'Show details'"
          :aria-expanded="expanded"
          @click="expanded = !expanded"
          @keydown.esc.stop.prevent="expanded = false"
        >
          <WorldBuildIcon :name="expanded ? 'cancel' : 'info'" />
        </button>
      </header>
      <progress
        v-if="reading.progress != null"
        :value="reading.progress"
        max="1"
        :aria-label="reading.label"
      />
      <div v-if="hint" class="hint">{{ hint }}</div>
      <footer v-if="glance.span">Aim at the station for controls</footer>
      <footer v-else-if="!glance.near">Move closer to interact</footer>
      <footer v-else-if="keys.length" class="commands">
        <span
          v-for="command in keys"
          :key="command.id"
          class="glance-action"
          :class="{ unavailable: command.action.disabled }"
          :aria-disabled="command.action.disabled || undefined"
        >
          <ActionFeedback :action="command.action" />
          <WorldBuildIcon
            v-if="keys.length < 3 && !controls.connected && command.icon"
            :name="command.icon"
          />
          <small v-if="actionFeedback.remainingMs > 0" class="cooldown-countdown">{{
            cooldownLabel()
          }}</small>
          <kbd v-else-if="command.key && !command.action.disabled">{{ command.key }}</kbd>
          <kbd v-if="command.pad" class="pad" :aria-label="'Gamepad ' + command.pad">{{
            command.pad
          }}</kbd>
          <span class="command-copy"
            ><span>{{ command.label }}</span
            ><small v-if="command.action.detail" class="command-detail">{{
              command.action.detail
            }}</small></span
          >
        </span>
      </footer>
      <footer v-else-if="!app.isMobile">Set shortcuts in Menu › Machine controls</footer>
      <section v-if="expanded" class="details" aria-label="Target details">
        <div v-if="detail">{{ detail }}</div>
        <div v-if="extraTrace" class="hint">{{ extraTrace }}</div>
        <dl v-if="glance.stats.length" class="stats">
          <div v-for="stat in glance.stats" :key="stat.label">
            <dt>{{ stat.label }}</dt>
            <dd>{{ stat.value }}</dd>
          </div>
        </dl>
      </section>
    </aside>
  </Teleport>
</template>
<style scoped>
.command-copy {
  min-width: 0;
}
.command-detail {
  display: block;
  color: #bcd3dc;
  font-size: 11px;
  font-weight: normal;
}
.glance-action.unavailable {
  opacity: 0.65;
}
.glance-action {
  position: relative;
  isolation: isolate;
  border-radius: 5px;
  padding: 2px 0;
}
.cooldown-countdown {
  color: #caffec;
  font: 650 11px system-ui;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.glance-action :deep(.action-feedback) {
  z-index: -1;
}
.destination {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  padding: 7px 11px;
  border-radius: 8px;
  background: #081d2dda;
  color: #dcebf0;
  font: 12px/1.4 system-ui;
}
.destination span + span {
  color: #91e8ec;
}

.glance {
  --accent: #a0d9ff;
  container-type: inline-size;
  padding: 6px 10px;
  border-radius: 3px 10px 10px 3px;
  border-left: 3px solid var(--accent);
  color: #f5fbff;
  background: linear-gradient(102deg, #091d29f5, #0a1926e8);
  box-shadow: 0 4px 18px #020d1844;
  font:
    500 13px/1.35 system-ui,
    sans-serif;
  letter-spacing: normal;
  text-transform: none;
  text-align: left;
  overflow-wrap: anywhere;
}
.glance[data-state='blocked'] {
  --accent: #ffcb83;
}
.glance[data-state='running'] {
  --accent: #7af5cd;
}
.glance[data-state='paused'] {
  --accent: #ded2ff;
}
header,
.headline,
.glance-action,
.commands {
  display: flex;
  align-items: center;
}
header:has([aria-expanded='true']) {
  margin: -6px -10px 0;
  padding: 6px 10px 3px;
  background: #0c1e2b;
}
header.pinned {
  position: sticky;
  top: -6px;
  z-index: 1;
}
.identity,
.glance-action,
.glance-action > span,
.signal {
  min-width: 0;
}
.headline {
  flex-wrap: wrap;
  gap: 2px 10px;
}
strong {
  font-size: 14px;
}
.signal {
  color: var(--accent);
  font-weight: 650;
}
.endpoints,
.details {
  color: #c4d9e6;
}
.endpoints {
  margin-top: 2px;
}
.details-toggle {
  margin: -5px -9px -5px auto;
  flex: none;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 8px;
  color: #b9d9e6;
  background: transparent;
  cursor: pointer;
  touch-action: manipulation;
}
.details-toggle:is(:hover, :focus-visible, [aria-expanded='true']) {
  background: #abfff51a;
  color: white;
}
.details-toggle:focus-visible {
  outline: 2px solid #a3f5ff;
  outline-offset: -3px;
}
.hint {
  color: #ffe0ae;
  margin-top: 3px;
}
progress {
  display: block;
  margin: 4px 0;
  width: 100%;
  height: 5px;
  accent-color: var(--accent);
  border: none;
}
progress::-webkit-progress-bar {
  background: #355162;
}
progress::-webkit-progress-value {
  background: var(--accent);
}
footer,
.details {
  margin-top: 5px;
  padding-top: 5px;
  border-top: 1px solid #a0e3ff30;
}
.commands {
  gap: 6px 10px;
  font-size: 12px;
  overflow-wrap: normal;
}
.glance-action {
  gap: 4px;
}
.glance-action:first-child,
.glance-action:nth-child(3) {
  flex-shrink: 0;
}
@container (max-width: 250px) {
  .commands {
    flex-wrap: wrap;
  }
  .glance-action:first-child,
  .glance-action:nth-child(3) {
    flex-shrink: 1;
  }
}
.glance-action > .build-icon {
  width: 16px;
  height: 16px;
}
kbd {
  font: 700 12px system-ui;
  padding: 2px 5px;
  border-radius: 4px;
  color: #08202c;
  background: #e6f3ff;
}
footer .glance-action + .glance-action kbd:not(.pad) {
  background: var(--accent);
}
.stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 108px), 1fr));
  gap: 3px 14px;
  margin: 4px 0 0;
}
.stats div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  column-gap: 5px;
}
.stats dt {
  color: #b5cedb;
}
.stats dd {
  color: #f5fbff;
  margin: 0;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}
footer span kbd.pad {
  border-radius: 15px;
  box-shadow: 0 0 0 1px var(--accent);
  color: var(--accent);
  background: #0a1926;
}
.floating-reading {
  z-index: 102;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  pointer-events: auto;
  box-sizing: border-box;
}
.machine-reading-leader {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100dvh;
  z-index: 101;
  pointer-events: none;
}
.machine-reading-leader line {
  stroke: #93d8df;
  stroke-width: 1;
  opacity: 0.65;
}
</style>

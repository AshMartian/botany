<script setup lang="ts">
import WorldBuildIcon from './WorldBuildIcon.vue';
import FlowBlockage from './FlowBlockage.vue';
import IconSelect, { type IconSelectOption } from './IconSelect.vue';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { blockedFlowHint, lineHeading, stationName } from '@/models/machines/ConnectionReadout';
import { distance, linePath, type SiteLine } from '@/models/building/SitePlan';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { type Reading } from '@/models/machines/AutomationFlow';
import { automationCapability } from '@/models/machines/MachineAutomation';
import type { Point2 } from '@/models/machines/Spatial';
import type { ProductionSite } from '@/models/machines/Production';
import { useProductionStore } from '@/stores/productionStore';

import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useSitePlanStore } from '@/stores/sitePlanStore';

const props = defineProps<{
  sites: readonly ProductionSite[];
  selected: string;
  hovered?: string;
  revision: number;
  project: (p: Point2, height: number, y?: number) => { left?: string; top?: string };
}>();
const emit = defineEmits<{
  (e: 'frame', p: Point2, radius: number): void;
  (e: 'visibility', visible: boolean): void;
  (e: 'manage', id: string): void;
  (e: 'light', id?: string): void;
  (e: 'edit', l: SiteLine): void;
}>();
const production = useProductionStore(),
  machines = useMachineStore(),
  glance = useMachineGlanceStore(),
  colony = useColonyStore(),
  plan = useSitePlanStore();
const open = ref(false),
  focus = ref(''),
  feedback = ref(''),
  tick = ref(0),
  dock = ref<HTMLElement>();
watch(open, (visible) => emit('visibility', visible), { flush: 'sync' });
const local = computed(() => new Map(props.sites.map((s) => [s.id, s])));
function name(s: ProductionSite) {
  return stationName(s, colony.data.names);
}
function position(site: ProductionSite) {
  if (site.blueprintId === 'hauler_01') {
    tick.value;
    return (
      window.scene.getTransformNodeByName('placed_' + site.id + '_root')?.position ?? site.position
    );
  }
  return site.position;
}
function midpoint(points: Point2[]) {
  const legs = points.slice(1).map((p, i) => distance(p, points[i]));
  let left = legs.reduce((sum, n) => sum + n, 0) / 2;
  for (const [i, n] of legs.entries()) {
    if (left <= n && n > 0) {
      const a = points[i],
        b = points[i + 1];
      return { x: a.x + ((b.x - a.x) * left) / n, z: a.z + ((b.z - a.z) * left) / n };
    }
    left -= n;
  }
  return points[0];
}
interface Entry {
  id: string;
  title: string;
  signal: Reading;
  site?: ProductionSite;
  line?: SiteLine;
  point: Point2;
  endpoints?: string;
}
const entries = computed(() => {
  const result: Entry[] = [];
  if (!props.sites.length || !production.ready) return result;
  const info = glance.network;
  for (const site of props.sites) {
    if (automationCapability(site.blueprintId).conveyorTransit) continue;
    const signal = info.machines.get(site.id);
    if (signal) result.push({ id: site.id, title: name(site), signal, site, point: site.position });
  }
  for (const line of plan.lines) {
    const a = local.value.get(line.from),
      b = local.value.get(line.to),
      signal = info.lines.get(line.id);
    if (!a || !b || !signal) continue;
    const { title, endpoints } = lineHeading(line, signal, name(a), name(b));
    result.push({
      id: line.id,
      title,
      signal,
      line,
      endpoints,
      point: midpoint(linePath(line, a.position, b.position)),
    });
  }
  return result;
});
const active = computed(() => entries.value.find((e) => e.id === focus.value));
const focusOptions = computed<IconSelectOption[]>(() => [
  { value: '', label: 'Find in world', icon: 'center' },
  ...entries.value.map((e) => ({
    value: e.id,
    label: e.title,
    description: e.endpoints || e.signal.label,
    icon: e.line?.kind ?? 'manage',
  })),
]);
const follow = computed(() => entries.value.find((e) => e.id === active.value?.signal.follow));
const problems = computed(() => entries.value.filter((e) => e.signal.state === 'blocked'));
// Reuse the very same local readings and endpoints counted by the Flow toggle.
const hint = computed(() =>
  props.hovered
    ? blockedFlowHint(
        props.hovered,
        problems.value,
        (id) => {
          const site = local.value.get(id);
          return site && name(site);
        },
        machines.disabledBuildingIds
      )
    : undefined
);
const hintId = computed(() => hint.value && props.hovered);
defineExpose({ hintId });
const paused = computed(() => entries.value.filter((e) => e.signal.state === 'paused'));
const links = computed(
  () => entries.value.filter((e) => e.line && e.signal.state === 'running').length
);
function pick(id: string, center = false) {
  focus.value = id;
  feedback.value = '';
  const e = active.value;
  if (center && e) emit('frame', e.site ? position(e.site) : e.point, 27);
}
function cycle(rows: Entry[]) {
  if (rows.length)
    pick(rows[(rows.findIndex((e) => e.id === focus.value) + 1) % rows.length].id, true);
}
function manage(e: Entry) {
  open.value = false;
  if (e.line) emit('edit', e.line);
  else emit('manage', e.id);
}
async function resume(line: SiteLine) {
  if (!(await plan.changeLine(line.id))) feedback.value = plan.message;
}
watch(
  () => props.selected,
  () => (open.value = false)
);
const dockRevision = ref(0);
let observer: ResizeObserver | undefined;
watch(dock, (node) => {
  observer?.disconnect();
  if (!node) return;
  observer = new ResizeObserver(() => dockRevision.value++);
  observer.observe(node);
});
const moving = computed(() => open.value && props.sites.some((s) => s.blueprintId === 'hauler_01'));
let timer: number | undefined;
watch(moving, (on) => {
  window.clearInterval(timer);
  if (on) timer = window.setInterval(() => tick.value++, 120);
});
onBeforeUnmount(() => {
  if (open.value) emit('visibility', false);
  window.clearInterval(timer);
  observer?.disconnect();
});
const signalIcons = {
  running: 'play',
  ready: 'ready',
  blocked: 'warning',
  paused: 'pause',
} as const;
// Give the selected target and blocked machines first choice of space.
// A hidden target always remains available in the focus selector.
const cards = computed(() => {
  props.revision;
  dockRevision.value;
  const bounds = dock.value?.getBoundingClientRect();
  const beside =
    dock.value && getComputedStyle(dock.value).getPropertyValue('--beside-map').trim() === '1';
  const w = beside && bounds ? bounds.left - 12 : window.innerWidth;
  const toolbar = dock.value?.closest('.world')?.querySelector('.world-toolbar header');
  const width = window.innerWidth <= 580 ? 138 : 166,
    height = 50;
  const rows: Array<{ entry: Entry; x: number; y: number; cx: number; cy: number }> = [];
  const left = width / 2 + 7,
    right = w - left;
  const top = (toolbar?.getBoundingClientRect().bottom ?? 74) + 8 + height / 2;
  const end =
    (beside ? window.innerHeight - 68 : (bounds?.top ?? window.innerHeight - 120)) - 8 - height / 2;
  const rank = (e: Entry) =>
    e.id === focus.value ? 0 : e.signal.state === 'blocked' ? 1 : e.line ? 3 : 2;
  for (const e of [...entries.value].sort((a, b) => rank(a) - rank(b))) {
    const point = e.site ? position(e.site) : undefined;
    const pos = props.project(point ?? e.point, point ? 1.1 : 0.5, point?.y);
    if (!pos.left || !pos.top) continue;
    const x = parseFloat(pos.left),
      y = parseFloat(pos.top);
    if (end < top || right < left) continue;
    const baseX = Math.max(left, Math.min(right, x)),
      baseY = Math.max(top, Math.min(end, y - 46));
    for (const [dx, dy] of [
      [0, 0],
      [0, -56],
      [0, 92],
      [0, 56],
      [-width - 5, 0],
      [width + 5, 0],
      [0, -112],
      [0, 148],
    ]) {
      const cx = baseX + dx,
        cy = baseY + dy;
      if (
        cx < left ||
        cx > right ||
        cy < top ||
        cy > end ||
        rows.some((r) => Math.abs(r.cx - cx) < width + 4 && Math.abs(r.cy - cy) < height + 5)
      )
        continue;
      rows.push({ entry: e, x, y, cx, cy });
      break;
    }
  }
  return rows;
});
</script>
<template>
  <FlowBlockage
    v-if="hint && hintId"
    :target="hintId"
    :hint="hint"
    :summary-shown="open && hint.issueId === hintId && cards.some((r) => r.entry.id === hintId)"
    :revision="revision"
    :open="open"
  />
  <button
    v-if="!open && sites.length"
    class="flow-toggle"
    data-testid="world-flow"
    title="Show production flow and bottlenecks"
    @click="
      open = true;
      pick(selected);
    "
  >
    <WorldBuildIcon name="flow" />
    <svg
      width="21"
      height="18"
      viewBox="0 0 22 18"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
    >
      <path d="M2 4h17m-4-3 4 3-4 3M20 14H3m4-3-4 3 4 3" /></svg
    >Flow <span v-if="problems.length" class="issue-count">{{ problems.length }} blocked</span>
  </button>
  <section v-if="open" class="world-flow" data-testid="flow-layer" aria-label="Automation flow">
    <svg class="leaders" aria-hidden="true">
      <g v-for="r in cards" :key="r.entry.id" :data-state="r.entry.signal.state">
        <path
          :d="'M' + r.x + ' ' + r.y + ' L' + r.cx + ' ' + r.cy"
          stroke="currentColor"
          stroke-width="1.4"
        />
        <circle :cx="r.x" :cy="r.y" r="4" fill="currentColor" stroke="#071423" stroke-width="2" />
      </g>
    </svg>
    <button
      v-for="{ entry: e, cx, cy } in cards"
      :key="e.id"
      class="flow-card"
      :style="{ left: cx + 'px', top: cy + 'px' }"
      :data-flow="e.id"
      :data-state="e.signal.state"
      :aria-pressed="focus === e.id"
      :title="e.signal.state === 'blocked' || hintId === e.id ? undefined : e.signal.detail"
      :aria-describedby="hintId === e.id ? 'drone-blockage' : undefined"
      @pointerenter="$event.pointerType !== 'touch' && emit('light', e.id)"
      @pointerleave="emit('light')"
      @focus="emit('light', e.id)"
      @blur="emit('light')"
      @click="pick(e.id)"
    >
      <WorldBuildIcon :name="signalIcons[e.signal.state]" />

      <span
        ><small>{{ e.title }}</small
        ><strong>{{ e.signal.label }}</strong></span
      >
      <i
        v-if="e.signal.progress != null"
        :style="{ width: Math.min(100, e.signal.progress * 100) + '%' }"
      />
    </button>
    <div ref="dock" class="flow-dock">
      <div class="row" :class="{ 'has-paused': paused.length }">
        <strong>Flow</strong>
        <span>{{ links }} live {{ links === 1 ? 'line' : 'lines' }}</span>
        <button
          :class="{ alert: problems.length }"
          :disabled="!problems.length"
          @click="cycle(problems)"
        >
          <WorldBuildIcon name="warning" />
          {{ problems.length }} blocked {{ problems.length ? '›' : '' }}
        </button>
        <button v-if="paused.length" @click="cycle(paused)">
          <WorldBuildIcon name="pause" />
          {{ paused.length }} paused ›
        </button>
        <IconSelect
          label="Find machine or route"
          :model-value="active?.id ?? ''"
          :options="focusOptions"
          @change="pick(String($event), true)"
        />
        <button class="close-flow" aria-label="Close flow" title="Close flow" @click="open = false">
          <WorldBuildIcon name="cancel" />
        </button>
      </div>
      <template v-if="active">
        <div class="row report" :data-state="active.signal.state">
          <strong>{{ active.title }} · {{ active.signal.label }}</strong>
          <span v-if="active.endpoints">{{ active.endpoints }}</span>
          <span>{{ feedback || active.signal.detail }}</span>
        </div>
        <div class="row">
          <button
            v-if="active.site && machines.manuallyDisabled[active.id]"
            @click="machines.toggleMachineEnabled(active.id)"
          >
            <WorldBuildIcon name="power" />
            Enable
          </button>
          <button
            v-if="active.line?.paused"
            :disabled="plan.pending || !production.ready"
            @click="resume(active.line)"
          >
            <WorldBuildIcon name="play" />
            Resume line
          </button>
          <button v-if="follow" @click="pick(follow.id, true)">
            <WorldBuildIcon name="route" />
            Trace → {{ follow.title }}
          </button>
          <button @click="manage(active)">
            <WorldBuildIcon :name="active.line ? 'edit' : 'manage'" />
            {{ active.line ? 'Edit line' : 'Manage station' }}
          </button>
        </div>
      </template>
      <div class="hint" v-else>
        {{
          !production.ready
            ? 'Loading production…'
            : !entries.length
              ? 'Place a processor or connect a utility to see its status.'
              : 'Select a label to trace its route. ' +
                machines.powerGridStats.netPowerKw.toFixed(1) +
                ' kW net'
        }}
      </div>
    </div>
  </section>
</template>
<style scoped>
:global(.world:has(.world-flow) .surface [data-pin]),
:global(.world:has(.world-flow) .surface [data-route]),
:global(.world:has(.world-flow) > footer) {
  display: none !important;
}
button.flow-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  position: absolute;
  left: 12px;
  top: 90px;
  min-height: 44px;
  background: #081723ed;
  color: #93f4df;
  border-color: #5a9f9a;
  font-weight: 650;
}
.issue-count {
  color: #ffb076;
  font-size: 12px;
}
.world-flow,
.leaders {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.world-flow [data-state] {
  --accent: #aaccdc;
  color: var(--accent);
}
.world-flow [data-state='blocked'] {
  --accent: #ffb076;
}
.world-flow [data-state='paused'] {
  --accent: #e0c3ff;
}
.world-flow [data-state='running'] {
  --accent: #7eefd1;
}
.world-flow button.flow-card {
  pointer-events: auto;
  position: absolute;
  transform: translate(-50%, -50%);
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  text-align: left;
  overflow: hidden;
  width: 166px;
  height: 50px;
  background: #091826f5;
  border-color: color-mix(in srgb, var(--accent) 60%, transparent);
  padding: 4px 8px;
  box-shadow: 0 3px 8px #07172850;
  line-height: 1.25;
}
.world-flow button.flow-card[aria-pressed='true'],
.world-flow button.flow-card:hover {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
  background: #142e40;
  -webkit-tap-highlight-color: transparent;
}
.flow-card :deep(.build-icon) {
  width: 18px;
  height: 18px;
}
.flow-card span {
  min-width: 0;
}
.flow-card small,
.flow-card strong {
  display: block;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.flow-card small {
  color: #d8e5ef;
  font-size: 12px;
}
.flow-card strong {
  font-size: 13px;
}
.flow-card i {
  position: absolute;
  left: 0;
  bottom: 0;
  height: 3px;
  background: var(--accent);
}
.flow-dock {
  box-sizing: border-box;
  pointer-events: auto;
  position: absolute;
  bottom: calc(64px + env(safe-area-inset-bottom));
  left: 50%;
  transform: translateX(-50%);
  background: #081723f5;
  border: 1px solid #698ca3;
  border-radius: 12px;
  max-width: min(840px, calc(100% - 16px));
  width: max-content;
  max-height: 36dvh;
  overflow: auto;
  padding: 10px;
  box-shadow: 0 6px 24px #0004;
}
.flow-dock .icon-select {
  max-width: min(260px, 50vw);
}
.flow-dock button.alert {
  color: #ffb076;
  border-color: #cb8452;
}
.flow-dock button {
  max-width: 100%;
  min-width: 0;
  white-space: normal;
}
.flow-dock button.close-flow {
  min-width: 44px;
  padding: 0;
  justify-content: center;
}
.report,
.hint {
  text-align: center;
  margin: 8px auto;
  color: #b9d1e1;
  font-size: 13px;
}
.report span {
  color: #d8e5ef;
}
.hint {
  margin-bottom: 0;
}
@media (max-width: 580px) {
  .world-flow button.flow-card {
    width: 138px;
    gap: 5px;
    padding: 4px 6px;
  }
  .flow-card strong {
    font-size: 12px;
  }
  .flow-dock {
    padding: 6px;
  }
}
@media (max-width: 580px) and (orientation: portrait) {
  button.flow-toggle {
    top: calc(max(6px, env(safe-area-inset-top)) + 189px);
    left: 6px;
  }
}
@media (orientation: landscape), (pointer: fine) and (min-width: 821px) {
  .flow-dock {
    --beside-map: 1;
    top: var(--panel-top);
    bottom: auto;
    left: auto;
    right: var(--panel-inset);
    transform: none;
    width: var(--panel-width);
    max-height: calc(100dvh - var(--panel-top) - max(10px, env(safe-area-inset-bottom)));
    padding: 14px;
  }
  .world-flow .flow-dock > .row {
    justify-content: flex-start;
  }
  .world-flow .flow-dock .icon-select {
    order: 3;
    flex: 1 1 100%;
    max-width: 100%;
  }
  .flow-dock .report {
    text-align: left;
    margin: 14px 0;
    line-height: 1.5;
  }
  .flow-dock .has-paused > span {
    flex: 1 0 50%;
  }
  .flow-dock .has-paused > button:not(.close-flow) {
    order: 1;
    flex: 1 1 40%;
  }
  .flow-dock .close-flow {
    margin-left: auto;
  }
}
</style>

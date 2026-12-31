<script setup lang="ts">
import { factoryStreams } from '@/models/machines/FactoryStreams';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import FactoryBays from './FactoryBays.vue';
import FlowGlyph from './FlowGlyph.vue';
import { computed, ref, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { Vector3 } from '@babylonjs/core';
import type { ConstructionView } from '@/services/ConstructionView';
import { droneGlow, openFactoryRoof } from '@/services/DroneHighlight';
import { layoutLabels, type Marker } from '@/services/DroneLabels';
import {
  beltPath,
  freightPort,
  machinePose,
  type FloorPoint,
} from '@/models/building/FactoryLayout';
import { beltError, beltItems, BELT_COST, type FactoryBelt } from '@/models/machines/FactoryBays';
import { beltKey } from '@/models/machines/FactoryEnergy';
import { factoryPort, floorReadout } from '@/models/machines/ConnectionReadout';
import { getItemDisplayName as name } from '@/models/inventory/ItemIconRegistry';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
import { useMaterialStore } from '@/stores/materialStore';
import IconSelect from './IconSelect.vue';
import FactoryShares from './FactoryShares.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
const props = defineProps<{
  id: string;
  view: ConstructionView;
  surface: HTMLElement;
  revision: number;
  focus?: string;
}>();
defineEmits<{ back: [bay?: number]; route: [item: string, inbound: boolean] }>();
const production = useProductionStore(),
  machines = useMachineStore(),
  materials = useMaterialStore();
const unit = computed(() => production.data.units[props.id]);
const bays = computed(() => unit.value?.bays ?? []);
const belts = computed(() => unit.value?.belts ?? []);
const streams = computed(() => factoryStreams(bays.value, belts.value));
const stepName = (i: number) =>
  CraftingRegistry.getById(bays.value[i]?.recipeId ?? '')?.name ?? 'Choose product';
const ports = computed(() => [-1, ...bays.value.flatMap((b, i) => (b ? [i] : []))]);
const label = (i: number) => factoryPort(bays.value, i);
const short = (i: number) => {
  const bay = bays.value[i];
  if (!bay) return 'Buffer';
  return { mill: 'Mill', press: 'Press', assembler: 'Assembly' }[bay.kind] + ' ' + (i + 1);
};
const routeName = (b: FactoryBelt) => short(b.from) + ' → ' + short(b.to);
const panel = ref<HTMLElement>();
const task = ref('streams');
const highlighted = ref('');
const preview = ref<Record<string, number>>({});
const pending = ref(false),
  error = ref(''),
  key = ref(props.focus ?? ''),
  from = ref<number>(),
  to = ref<number>(),
  item = ref('');
const selected = computed(() => belts.value.find((b) => beltKey(b) === key.value));
const reading = (b: FactoryBelt) =>
  floorReadout(unit.value, b, !machines.isMachineEnabled(props.id)).reading;
const options = (a: number, b: number) =>
  beltItems(bays.value, a, b).filter((id) => !beltError(bays.value, belts.value, a, b, id));
const items = computed(() =>
  from.value === undefined || to.value === undefined ? [] : options(from.value, to.value)
);
function reset(selection = '') {
  preview.value = {};
  from.value = to.value = undefined;
  key.value = selection;
  void nextTick(() => panel.value?.scrollIntoView({ block: 'start' }));
  error.value = '';
}
function pick(i: number) {
  if (pending.value) return;
  if (from.value === undefined && to.value !== undefined) {
    if (to.value === i) {
      reset();
      return;
    }
    const matches = options(i, to.value);
    if (matches.length) {
      from.value = i;
      item.value = matches[0];
    }
    return;
  }
  if (from.value === undefined || from.value === i) {
    const was = from.value;
    reset();
    if (was !== i) from.value = i;
    return;
  }
  const matches = options(from.value, i);
  if (!matches.length) return;
  to.value = i;
  item.value = matches[0];
  error.value = '';
}
async function save(fn: () => Promise<boolean>) {
  if (pending.value) return;
  pending.value = true;
  error.value = '';
  try {
    if (await fn()) return true;
    error.value = production.message || 'Could not save belt.';
  } catch (e) {
    error.value = String(e);
  } finally {
    pending.value = false;
  }
}
async function connect() {
  if (from.value === undefined || to.value === undefined) return;
  const b = { from: from.value, to: to.value, item: item.value };
  if (await save(() => production.connectBelt(props.id, b.from, b.to, b.item))) reset(beltKey(b));
}
async function disconnect(b: FactoryBelt) {
  if (await save(() => production.removeBelt(props.id, b.from, b.to, b.item))) reset();
}
let restore: (() => void) | undefined, clear: (() => void) | undefined;
// The same keys drive mesh highlights, callouts, ratio controls and the route list.
// Moving the pointer never changes the editing selection.
let dismissTimer: ReturnType<typeof setTimeout> | undefined;
function highlight(id = '', _reveal = false) {
  clearTimeout(dismissTimer);
  if (!id) {
    dismissTimer = setTimeout(() => applyHighlight(''), 200);
    return;
  }
  applyHighlight(id);
}
function applyHighlight(id: string) {
  if (id === highlighted.value) return;
  highlighted.value = id;
  clear?.();
  clear = undefined;
  if (!id) return;
  const belt = belts.value.find((b) => beltKey(b) === id);
  if (belt)
    clear = droneGlow(window.scene, props.id, undefined, beltPath(belt.from, belt.to, bays.value));
  else if (Number(id) >= 0) clear = droneGlow(window.scene, props.id, Number(id));
}
// Only the hovered/selected target and its immediate connections get callouts.
const revealed = computed(() => {
  const ids = new Set<string>();
  const target = highlighted.value || key.value;
  const belt = belts.value.find((b) => beltKey(b) === target);
  if (belt) [target, String(belt.from), String(belt.to)].forEach((id) => ids.add(id));
  else if (target) {
    ids.add(target);
    belts.value
      .filter((b) => String(b.from) === target || String(b.to) === target)
      .forEach((b) => {
        ids.add(beltKey(b));
        ids.add(String(b.from));
        ids.add(String(b.to));
      });
  }
  if (from.value !== undefined || to.value !== undefined) {
    ports.value.forEach((i) => ids.add(String(i)));
  }
  return ids;
});
onMounted(() => {
  restore = openFactoryRoof(window.scene, props.id);
});
onBeforeUnmount(() => {
  clearTimeout(dismissTimer);
  clear?.();
  restore?.();
});
const floor = computed(() => {
  props.revision;
  const root = window.scene.getTransformNodeByName('placed_' + props.id + '_root');
  const matrix = root?.computeWorldMatrix();
  const width = props.view.viewportWidth,
    h = window.innerHeight;
  const small = width < 510;
  const points: Marker[] = [];
  function project(p: FloorPoint, y = 1.26) {
    if (!matrix) return;
    const v = Vector3.TransformCoordinates(new Vector3(p.x, y, p.z), matrix);
    return props.view.screenPoint(v, 0, v.y);
  }
  const portTags = ports.value.flatMap((i) => {
    const pos = i < 0 ? freightPort : machinePose(i, bays.value[i]);
    const p = project(pos, 1.45);
    if (!p || p.x < 0 || p.x > width || p.y < 0 || p.y > h) return [];
    const edge = project({ x: pos.x + 1.15, z: pos.z }, 1.45);
    const r = edge ? Math.hypot(p.x - edge.x, p.y - edge.y) : 20;
    points.push({
      id: String(i),
      x: p.x,
      y: p.y,
      rx: r * 1.4,
      ry: r * (i < 0 ? 1 : 2.35),
      width: small ? 107 : 135,
    });
    const available =
      from.value === undefined
        ? to.value === undefined || to.value === i || options(i, to.value).length > 0
        : from.value === i || options(from.value, i).length > 0;
    return [
      {
        i,
        available,
        kind: bays.value[i]?.kind ?? 'cargo',
        text: i < 0 ? 'Buffer' : short(i),
        x: p.x,
        y: p.y,
        radius: r,
      },
    ];
  });
  const lines = belts.value.flatMap((b) => {
    const id = beltKey(b);
    const path = beltPath(b.from, b.to, bays.value)
      .map((p) => project(p))
      .filter((p) => !!p);
    if (path.length < 2) return [];
    const i = b.from < 0 ? 1 : b.to < 0 ? Math.floor(path.length / 2) : path.length - 1;
    const a = path[i - 1],
      c = path[i];
    points.push({
      id,
      x: (a.x + c.x) / 2,
      y: (a.y + c.y) / 2,
      rx: 4,
      ry: 4,
      width: Math.max(124, routeName(b).length * 7 + 20),
    });
    const status = reading(b);
    return [
      {
        id,
        b,
        path: path.map((p) => p.x + ',' + p.y).join(' '),
        status,
        color:
          status.state === 'blocked'
            ? '#ffc476'
            : status.state === 'running'
              ? '#63ffce'
              : '#b6deef',
      },
    ];
  });
  const stacked = width >= window.innerWidth - 2;
  const touch = window.matchMedia('(pointer:coarse)').matches;
  const tags = layoutLabels(
    points.filter((p) => revealed.value.has(p.id)),
    width,
    stacked && h > 600 ? 120 : 74,
    stacked ? h * 0.47 : h - 70,
    small || touch ? 46 : 44
  );
  return { portTags, lines, tags, small, width };
});
</script>
<template>
  <Teleport :to="surface">
    <div class="floor-layer" :style="{ width: floor.width + 'px' }" data-testid="factory-cutaway">
      <svg aria-hidden="true">
        <polyline
          v-for="l in floor.lines"
          :key="l.id"
          :points="l.path"
          fill="none"
          :stroke="l.color"
          :opacity="(highlighted || key) === l.id ? 1 : highlighted || key ? 0.23 : 0.74"
          :stroke-width="(highlighted || key) === l.id ? 5 : 2"
          :class="{ moving: l.status.state === 'running' }"
          stroke-dasharray="7 5"
        />
        <polyline
          v-for="l in floor.lines"
          :key="'hit' + l.id"
          :points="l.path"
          fill="none"
          stroke="transparent"
          stroke-width="15"
          pointer-events="stroke"
          @mouseenter="highlight(l.id, true)"
          @mouseleave="highlight()"
          @pointerdown.stop
          @click="reset(l.id)"
        />
        <ellipse
          v-for="p in floor.portTags"
          :key="p.i"
          :data-machine-hit="p.i"
          :cx="p.x"
          :cy="p.y"
          :rx="Math.max(22, p.radius)"
          :ry="Math.max(22, p.radius * 1.25)"
          pointer-events="all"
          fill="transparent"
          :stroke="highlighted === String(p.i) ? '#63ffce' : 'transparent'"
          stroke-width="2"
          @mouseenter="highlight(String(p.i), true)"
          @mouseleave="highlight()"
          @pointerdown.stop
          @click="p.available && pick(p.i)"
          @dblclick.stop="$emit('back', p.i < 0 ? undefined : p.i)"
        />
        <g v-for="[id, t] in floor.tags" :key="id">
          <line :x1="t.anchor.x" :y1="t.anchor.y" :x2="t.end.x" :y2="t.end.y" stroke="#baf6ff" />
          <circle :cx="t.anchor.x" :cy="t.anchor.y" r="3" fill="#adf6eb" stroke="#174356" />
        </g>
      </svg>
      <button
        v-for="p in floor.portTags.filter((p) => revealed.has(String(p.i)))"
        :key="p.i"
        :data-floor-port="p.i"
        :class="{ lit: highlighted === String(p.i) }"
        :style="floor.tags.get(String(p.i))?.style"
        :aria-label="label(p.i)"
        :title="label(p.i)"
        :aria-pressed="from === p.i || to === p.i"
        :disabled="pending || !p.available"
        @pointerdown.stop
        @mouseenter="highlight(String(p.i), true)"
        @mouseleave="highlight()"
        @focus="highlight(String(p.i), true)"
        @blur="highlight()"
        @click="pick(p.i)"
      >
        <WorldBuildIcon :name="p.kind" />{{ p.text }}
      </button>
      <button
        v-for="l in floor.lines.filter((l) => revealed.has(l.id))"
        :key="l.id"
        :data-floor-belt="l.id"
        @mousemove="highlight(l.id, true)"
        class="belt-tag"
        :class="{ lit: highlighted === l.id }"
        :style="{ ...floor.tags.get(l.id)?.style, color: l.color }"
        :title="name(l.b.item) + ' · ' + l.status.label"
        :aria-label="name(l.b.item) + ' ' + label(l.b.from) + ' to ' + label(l.b.to)"
        :aria-pressed="key === l.id"
        :disabled="pending"
        @pointerdown.stop
        @mouseenter="highlight(l.id, true)"
        @mouseleave="highlight()"
        @focus="highlight(l.id, true)"
        @blur="highlight()"
        @click="reset(l.id)"
      >
        <strong>{{ routeName(l.b) }}</strong>
        <span
          ><ResourceItemIcon :item="l.b.item" decorative />{{ name(l.b.item) }}
          <b v-if="preview[l.id] !== undefined"> · {{ preview[l.id] }}%</b>
          <b v-else-if="l.b.cargo">
            ×{{ l.b.cargo.quantity }}
            <FlowGlyph
              :kind="l.b.off ? 'idle' : l.status.state === 'running' ? 'go' : 'blocked'"
              :label="l.status.label"
          /></b>
          <b v-else-if="l.b.off"> · paused</b></span
        >
      </button>
    </div>
  </Teleport>
  <div ref="panel" class="routing" @mouseleave="highlight()" data-testid="factory-routing">
    <div class="bar task-bar">
      <button @click="$emit('back')" :disabled="pending" aria-label="Production" title="Production">
        <WorldBuildIcon name="back" />
      </button>
      <IconSelect
        v-model="task"
        label="Factory task"
        :options="[
          { value: 'streams', label: 'Production streams', icon: 'supply' },
          { value: 'layout', label: 'Floor & machines', icon: 'factoryFloor' },
        ]"
      />
      <button v-if="selected || from !== undefined" :disabled="pending" @click="reset()">
        New belt
      </button>
    </div>
    <FactoryBays
      v-if="task === 'layout'"
      :site-id="id"
      layout
      inspector-draft
      @route="(item, inbound) => $emit('route', item, inbound)"
    />
    <template v-else>
      <small v-if="error" role="alert">{{ error }}</small>
      <template v-if="selected">
        <b class="cargo"
          ><ResourceItemIcon :item="selected.item" decorative /> {{ name(selected.item) }} ·
          {{ routeName(selected) }}</b
        >
        <span>{{ reading(selected).label }} · {{ selected.delivered ?? 0 }} delivered</span>
        <progress
          v-if="selected.cargo"
          max="1"
          :value="selected.cargo.progress"
          aria-label="Delivery progress"
        />
        <small>{{ reading(selected).detail }}</small>
        <FactoryShares
          :port-name="short"
          :highlighted="highlighted"
          @highlight="highlight"
          :key="key"
          @preview="preview = $event"
          :belts="belts"
          :belt="selected"
          :pending="pending"
          @tune="(id, side, value) => save(() => production.tuneBelt(props.id, id, side, value))"
        />
        <div class="bar">
          <button @click="pick(selected.from)" :disabled="pending">Split</button>
          <button
            v-if="selected.to >= 0"
            @click="
              to = selected.to;
              key = '';
              from = undefined;
            "
            :disabled="pending"
          >
            Merge
          </button>
          <button
            :disabled="pending"
            @click="
              save(() =>
                production.setBeltPower(
                  props.id,
                  selected!.from,
                  selected!.to,
                  selected!.item,
                  !!selected!.off
                )
              )
            "
          >
            {{ selected.off ? 'Resume' : 'Pause' }}
          </button>
          <button :disabled="pending" @click="disconnect(selected)">Disconnect</button>
        </div>
      </template>
      <template v-else-if="from !== undefined">
        <b>{{ short(from) }} → {{ to === undefined ? 'Choose a lit receiver' : short(to) }}</b>
        <button v-if="from >= 0" @click="$emit('back', from)">{{ short(from) }} settings</button>
        <div v-if="to !== undefined">
          <IconSelect
            v-model="item"
            label="Cargo"
            :disabled="pending"
            :options="items.map((id) => ({ value: id, label: name(id), item: id }))"
          />
          <button
            class="primary"
            data-testid="floor-connect"
            :disabled="pending || !items.includes(item) || !materials.canFund(BELT_COST)"
            @click="connect"
          >
            Connect · {{ BELT_COST.Iron }} Iron + {{ BELT_COST.Wire }} Wire
          </button>
          <small v-if="!materials.canFund(BELT_COST)">Bring materials or use nearby Storage.</small>
        </div>
        <small v-else-if="!ports.some((i) => options(from!, i).length)"
          >No more matching inputs. Choose a different source or change a recipe.</small
        >
        <button @click="reset()">Cancel</button>
      </template>
      <template v-else-if="to !== undefined">
        <b>Choose a source → {{ short(to) }}</b>
        <small v-if="!ports.some((i) => options(i, to!).length)"
          >No more matching outputs. Install a machine or change its recipe.</small
        >
        <button @click="reset()">Cancel</button>
      </template>
      <div class="streams" aria-label="Production streams" data-testid="factory-streams">
        <section v-for="stream in streams" :key="stream.item" class="stream">
          <h3>
            <ResourceItemIcon v-if="stream.item !== 'unassigned'" :item="stream.item" decorative />
            {{ stream.item === 'unassigned' ? 'Choose production' : name(stream.item) }}
          </h3>
          <ol>
            <li v-for="i in stream.steps" :key="i">
              <button
                :data-counterpart="String(i)"
                :class="{ lit: highlighted === String(i) }"
                @mouseenter="highlight(String(i))"
                @mouseleave="highlight()"
                @focus="highlight(String(i))"
                @blur="highlight()"
                :disabled="pending"
                @click="$emit('back', i)"
              >
                <span
                  >{{ stepName(i) }}<small>{{ short(i) }}</small></span
                >
                <small>{{
                  bays[i]?.off
                    ? 'Paused'
                    : bays[i]?.status || (bays[i]?.batches ? 'Queued' : 'Idle')
                }}</small>
              </button>
            </li>
          </ol>
          <details>
            <summary>Connections · {{ stream.routes.length }}</summary>
            <button
              v-for="b in stream.routes"
              :key="beltKey(b)"
              class="route"
              :data-counterpart="beltKey(b)"
              :class="{ lit: highlighted === beltKey(b) }"
              @mouseenter="highlight(beltKey(b))"
              @mouseleave="highlight()"
              @focus="highlight(beltKey(b))"
              @blur="highlight()"
              :aria-pressed="key === beltKey(b)"
              :disabled="pending"
              @click="reset(beltKey(b))"
            >
              <ResourceItemIcon :item="b.item" decorative />
              <span
                >{{ name(b.item) }}<small>{{ routeName(b) }}</small></span
              >
              <small>{{ reading(b).label }}</small>
            </button>
          </details>
        </section>
        <p v-if="!streams.length">Install a machine in Production to begin a line.</p>
      </div>
      <details class="connect-menu" :open="from !== undefined || to !== undefined">
        <summary>Connect belt</summary>
        <div class="machine-list" aria-label="Factory connection ports">
          <button
            v-for="i in ports"
            :key="i"
            :data-counterpart="String(i)"
            :class="{ lit: highlighted === String(i) }"
            @mouseenter="highlight(String(i))"
            @mouseleave="highlight()"
            @focus="highlight(String(i))"
            @blur="highlight()"
            :aria-pressed="from === i || to === i"
            :disabled="pending"
            @click="pick(i)"
          >
            <WorldBuildIcon :name="bays[i]?.kind ?? 'cargo'" />{{ short(i) }}
          </button>
        </div>
      </details>
    </template>
  </div>
</template>
<style scoped>
.floor-layer,
.floor-layer > svg {
  position: absolute;
  inset: 0;
  height: 100%;
  pointer-events: none;
  overflow: hidden;
}
.floor-layer button[data-floor-port],
.floor-layer button[data-floor-belt] {
  position: absolute;
  transform: translate(-50%, -50%);
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 3px 6px;
  min-height: 30px;
  font-size: 12px;
  background: #071e2ff2;
  white-space: nowrap;
  border: 1px solid #6495a7;
  box-shadow: 0 2px 6px #0007;
}
.floor-layer button[aria-pressed='true'][aria-label] {
  background: #17566b;
  border-color: #7df4db;
  box-shadow: 0 0 0 2px #60e7cc;
}
.floor-layer button:disabled {
  opacity: 0.5;
}
.floor-layer :deep(svg),
.floor-layer :deep(img),
.routing :deep(img) {
  width: 17px;
  height: 17px;
}
.floor-layer > svg {
  width: 100%;
  height: 100%;
}
.routing .cargo {
  display: flex;
  align-items: center;
  gap: 6px;
}
@keyframes travel {
  to {
    stroke-dashoffset: -24;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .moving {
    animation: travel 1s linear infinite;
  }
}
.routing {
  box-sizing: border-box;
  padding: 12px;
  display: grid;
  gap: 9px;
  min-width: 0;
  color: #dcf5ff;
  font-size: 14px;
  width: 100%;
}
.routing .bar,
.route {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  justify-content: space-between;
}
.routing .route {
  justify-content: flex-start;
}
.route small {
  margin-left: auto;
}
.routing small {
  color: #aacad9;
}
.routing [role='alert'] {
  color: #ffcc80;
}
.routing progress {
  width: 100%;
  accent-color: #6ef4c8;
}
@media (pointer: coarse) {
  .floor-layer button[data-floor-port],
  .floor-layer button[data-floor-belt] {
    min-height: 44px;
    min-width: 44px;
  }
}
.floor-layer button.belt-tag[data-floor-belt] {
  flex-direction: column;
  gap: 0;
  line-height: 17px;
  padding: 3px 7px;
}
.belt-tag span,
.machine-list {
  display: flex;
  align-items: center;
  gap: 4px;
}
.machine-list {
  flex-direction: column;
  align-items: stretch;
}
.floor-layer button.lit,
.routing button.lit {
  outline: 2px solid #72ffda;
  background: #135469;
  color: white;
}
.floor-layer svg [pointer-events] {
  cursor: pointer;
}
</style>

<style scoped>
.streams {
  display: flex;
  flex-direction: column;
}
.stream {
  border-top: 1px solid #345166;
  padding: 10px 0;
}
.stream h3 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 6px;
  font-size: 16px;
}
.stream ol {
  margin: 0;
  padding-left: 22px;
}
.stream li::marker {
  color: #8eb9ca;
}
.stream button {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 44px;
  text-align: left;
  border: 0;
  border-radius: 0;
  border-bottom: 1px solid #284859;
  background: transparent;
}
.stream button > span { min-width: 0; flex: 1; }
.stream button > small {
  flex-shrink: 0;
  overflow-wrap: normal;
  word-break: normal;
  margin-left: auto;
  text-align: right;
  max-width: 50%;
}
.stream button span small {
  display: block;
}
.routing summary {
  cursor: pointer;
  min-height: 44px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.routing summary::before {
  content: '▸';
}
.routing details[open] > summary::before {
  content: '▾';
}
.routing button:focus-visible,
.routing summary:focus-visible {
  outline: 2px solid #ffcb80;
}
.machine-list button {
  min-height: 44px;
  text-align: left;
}
</style>

<style scoped>
.routing .task-bar {
  flex-wrap: nowrap;
}
.task-bar > button {
  flex: 0 0 auto;
  min-width: 44px;
  min-height: 44px;
}
.task-bar :deep(.icon-select) {
  flex: 1;
  min-width: 0;
}
.task-bar :deep(.select-label) {
  display: none;
}
</style>

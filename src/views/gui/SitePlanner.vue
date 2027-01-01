<script setup lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import {
  conveyorPath,
  conveyorPorts,
  resolveConveyorPort,
} from '@/models/building/ConveyorGeometry';
import InfoTooltip from './InfoTooltip.vue';
import ConveyorPort from './ConveyorPort.vue';
import { conveyorSites } from '@/models/machines/ConveyorNetwork';
import { useConveyorEditor } from './useConveyorEditor';
import { beltCargoOptions } from './BeltCargo';
import { stationName } from '@/models/machines/ConnectionReadout';
import LineMaterials from './LineMaterials.vue';
import PipeFluid from './PipeFluid.vue';
import IconSelect, { type IconSelectOption } from './IconSelect.vue';
import QuantityControl from './QuantityControl.vue';
import { gasPipe } from '@/models/machines/PipeMedia';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { requiredBufferItem } from '@/models/machines/PlanetIndustry';
import WorldBuildIcon from './WorldBuildIcon.vue';
import { computed, ref } from 'vue';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import {
  distance,
  kinds,
  linePath,
  lineTools,
  port,
  quoteLine,
  type LineKind,
  type LineDraft,
  type SiteLine,
} from '@/models/building/SitePlan';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import { useColonyStore } from '@/stores/colonyStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useProductionStore } from '@/stores/productionStore';
import { useSitePlanStore } from '@/stores/sitePlanStore';
import WorldManager from '@/models/terrain/WorldManager';
import { localPosition, type Point2 } from '@/models/machines/Spatial';

const colony = useColonyStore(),
  plan = useSitePlanStore(),
  buildings = useBuildingStore(),
  machines = useMachineStore(),
  materials = useMaterialStore(),
  production = useProductionStore();
const origin = WorldManager.getSpatialOrigin();
const sites = computed(() => [
  ...buildings.placedBuildings,
  ...conveyorSites(production.data, origin),
]);
const find = (id: string) => sites.value.find((s) => s.id === id);
const focus = find(plan.focusId);
const foot = materials.center();
const player = localPosition(foot, origin);
const center = ref<Point2>(focus?.position ?? player);
const zoom = ref(10);
const svg = ref<SVGSVGElement>();
const editId = ref(''),
  removing = ref('');
const local = computed(() =>
  sites.value
    .filter((s) => distance(s.position, player) <= 80)
    .sort((a, b) => a.id.localeCompare(b.id))
);
function label(id: string) {
  const s = find(id);
  return s
    ? stationName(s, colony.data.names) + ' · ' + (local.value.indexOf(s) + 1)
    : 'Missing port';
}
function eligible(
  kind: LineKind,
  site: (typeof sites.value)[number],
  first: boolean,
  item?: string
) {
  return kind === 'belt'
    ? conveyorPorts(site, first).length > 0
    : port(kind, site.blueprintId, first, item);
}
function fresh(kind: LineKind): LineDraft {
  if (kind === 'belt' && focus && plan.belt) {
    return {
      kind,
      from: plan.belt.inbound ? '' : focus.id,
      to: plan.belt.inbound ? focus.id : '',
      bends: [],
      item: plan.belt.item,
      fast: false,
      reserve: 0,
    };
  }
  const from = focus && eligible(kind, focus, true) ? focus.id : '';
  const to = !from && focus && eligible(kind, focus, false) ? focus.id : '';
  return {
    kind,
    from,
    to,
    auto: kind === 'belt' ? true : undefined,
    bends: [],
    item:
      kind === 'pipe'
        ? 'water'
        : (requiredBufferItem(to ? focus?.blueprintId : undefined) ?? 'regolith'),
    reserve: 0,
    fast: false,
  };
}
const initial =
  (plan.belt && 'belt') ||
  (focus && kinds.find((k) => eligible(k, focus, true))) ||
  (focus && kinds.find((k) => eligible(k, focus, false))) ||
  'wire';
const draft = ref(fresh(initial));
const conveyor = useConveyorEditor(draft, editId, find, origin);
const sourcePoint = computed(() =>
  source.value && draft.value.kind === 'belt'
    ? resolveConveyorPort(source.value, true, draft.value.fromPort, origin)?.position
    : source.value?.position
);
const tool = computed(() => lineTools[draft.value.kind]);
const source = computed(() => find(draft.value.from));
const target = computed(() => find(draft.value.to));
const sources = computed(() =>
  local.value.filter((s) => eligible(draft.value.kind, s, true, draft.value.item))
);
const targets = computed(() =>
  local.value.filter(
    (s) => eligible(draft.value.kind, s, false, draft.value.item) && s.id !== draft.value.from
  )
);
const sourceOptions = computed<IconSelectOption[]>(() => [
  { value: '', label: 'Choose start', icon: 'load' },
  ...sources.value.map((s) => ({ value: s.id, label: label(s.id), icon: 'manage' as const })),
]);
const targetOptions = computed<IconSelectOption[]>(() => [
  { value: '', label: 'Choose end', icon: 'collect' },
  ...targets.value.map((s) => ({ value: s.id, label: label(s.id), icon: 'manage' as const })),
]);
const cargoOptions = computed(() =>
  beltCargoOptions(
    source.value?.blueprintId,
    target.value?.blueprintId,
    draft.value.auto ? undefined : draft.value.item,
    conveyor.demand.value
  )
);
const { rateOptions, recheck } = conveyor;
const moreTools = ref(false);
const showSettings = ref(false);
const settingsToggle = ref<HTMLButtonElement>();
const settingsPanel = ref<HTMLElement>();
function dismissTools() {
  if (plan.pending) return true;
  if (
    showSettings.value &&
    (!moreTools.value ||
      settingsPanel.value?.contains(document.activeElement) ||
      settingsToggle.value === document.activeElement)
  ) {
    showSettings.value = false;
    settingsToggle.value?.focus({ preventScroll: true });
    return true;
  }
  if (!moreTools.value) return false;
  moreTools.value = false;
  return true;
}
function continueIn3D() {
  if (!plan.pending && !drag)
    buildings.enterWorldBuild(draft.value.from || draft.value.to, draft.value, editId.value);
}
defineExpose({ continueIn3D, dismissTools });
const quote = computed(
  () => conveyor.quote.value ?? quoteLine(draft.value, sites.value, plan.lines, editId.value)
);
const saved = computed(() => plan.lines.find((line) => line.id === editId.value));
async function setGasDirection(value: string | number | boolean) {
  if (!saved.value || !['auto', 'forward', 'reverse'].includes(String(value))) return;
  await plan.setGasDirection({ ...saved.value }, value as 'auto' | 'forward' | 'reverse');
}
const lines = computed(() =>
  plan.lines.filter((l) => local.value.some((s) => l.from === s.id || l.to === s.id))
);
const glance = useMachineGlanceStore();
function status(l: SiteLine) {
  return glance.network.lines.get(l.id)?.label ?? 'Checking ports';
}
const pending = ref<Point2>();
const hint = ref('');
const statusText = computed(
  () => hint.value || (draft.value.from && draft.value.to && quote.value.issue) || plan.message
);
function reset(kind = draft.value.kind) {
  moreTools.value = showSettings.value = false;
  conveyor.reset();
  editId.value = '';
  draft.value = fresh(kind);
  pending.value = undefined;
  hint.value = '';
  removing.value = '';
}
function select(kind: LineKind) {
  if (plan.pending) return;
  reset(kind);
  plan.message = '';
}
function aim() {
  const a = source.value?.position,
    b = target.value?.position;
  if (a && b) {
    const points = conveyor.quote.value?.path.length
      ? conveyor.quote.value.path
      : linePath(draft.value, a, b);
    const xs = points.map((p) => p.x),
      zs = points.map((p) => p.z);
    const width = Math.max(...xs) - Math.min(...xs),
      depth = Math.max(...zs) - Math.min(...zs);
    center.value = { x: Math.min(...xs) + width / 2, z: Math.min(...zs) + depth / 2 };
    zoom.value = Math.max(
      2,
      Math.min(15, Math.floor(310 / Math.max(1, depth)), Math.floor(495 / Math.max(1, width)))
    );
  } else center.value = a ?? b ?? player;
}
if (plan.incoming) {
  draft.value = plan.incoming.draft;
  editId.value = plan.incoming.editId;
  plan.incoming = null;
  aim();
}
function edit(l: SiteLine) {
  if (plan.pending) return;
  // Open paid conveyors in the locked world editor, keeping its stale snapshot
  // and immediate settings contract instead of flattening a 3D route on the map.
  if (l.kind === 'belt') return buildings.enterWorldBuild(l.from, l, l.id);
  select(l.kind);
  editId.value = l.id;
  draft.value = { ...l, bends: l.bends.map((p) => ({ ...p })) };
  aim();
  svg.value?.scrollIntoView({ block: 'nearest' });
}
async function save() {
  if (plan.pending || drag) return;
  hint.value = plan.message = '';
  if (draft.value.kind === 'belt') {
    if (await plan.commitConveyor(conveyor.input.value)) conveyor.repeat();
  } else if (await plan.commitLine(draft.value, editId.value)) reset();
}
function openAuger() {
  buildings.exitBuildMode();
  machines.openMachine('terr_a', 'terr_a');
}
function screen(p: Point2) {
  return {
    x: 300 + (p.x - center.value.x) * zoom.value,
    z: 198 + (p.z - center.value.z) * zoom.value,
  };
}
function project(p: Point2) {
  const v = screen(p);
  return v.x + ',' + v.z;
}
function polyline(l: LineDraft) {
  const a = find(l.from),
    b = find(l.to);
  if (!a) return '';
  if (l.kind === 'belt' && b && !(l === draft.value && pending.value)) {
    return conveyorPath(l === draft.value ? conveyor.line.value : l, a, b, conveyor.context.value)
      .map(project)
      .join(' ');
  }
  const end = (l === draft.value && pending.value) || b?.position;
  const start = l.kind === 'belt' ? sourcePoint.value : a.position;
  return start ? linePath(l, start, end).map(project).join(' ') : '';
}
function relative(p: Point2, a: Point2) {
  return { x: Math.round((p.x - a.x) * 2) / 2, z: Math.round((p.z - a.z) * 2) / 2 };
}
const nodes = computed(() =>
  local.value
    .filter((s) => s.blueprintId !== 'terrain_pad_01' && s.blueprintId !== 'hauler_01')
    .map((s) => ({
      id: s.id,
      type: s.blueprintId,
      site: s,
      position: s.position,
      number: local.value.indexOf(s) + 1,
      radius: (BuildRegistry.getById(s.blueprintId)?.footprintRadius ?? 2) * zoom.value,
      eligible:
        s.id !== draft.value.from && eligible(draft.value.kind, s, !source.value, draft.value.item),
    }))
);
function point(e: PointerEvent) {
  const transform = svg.value?.getScreenCTM();
  if (!transform) return;
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(transform.inverse());
  return {
    x: center.value.x + (p.x - 300) / zoom.value,
    z: center.value.z + (p.y - 198) / zoom.value,
  };
}
// Convert a 44 CSS-pixel tap target to map coordinates after viewBox scaling.
function hitRadius() {
  return 22 / (svg.value?.getScreenCTM()?.a || 1);
}
function nearest(p: Point2) {
  const radius = hitRadius();
  return nodes.value
    .filter((s) => distance(p, s.position) * zoom.value <= Math.max(radius, s.radius))
    .sort((a, b) => distance(p, a.position) - distance(p, b.position))[0];
}
// The picker emits even on reselect. Preserve the exact 3D port and all
// source-relative bends until the player actually changes an endpoint.
function pickEndpoint(first: boolean, id: string, reframe = true) {
  const d = draft.value;
  if (plan.pending || id === (first ? d.from : d.to)) return;
  if (first) {
    d.from = id;
    d.fromPort = undefined;
    d.bends = [];
    if (d.to === id) {
      d.to = '';
      d.toPort = undefined;
    }
  } else {
    d.to = id;
    d.toPort = undefined;
    d.item = requiredBufferItem(find(id)?.blueprintId) ?? d.item;
  }
  plan.message = hint.value = '';
  if (reframe) aim();
}
function choose(p: Point2) {
  const n = nearest(p);
  const d = draft.value;
  if (n) {
    if (!source.value && eligible(d.kind, n.site, true, d.item)) pickEndpoint(true, n.id, false);
    else if (d.from !== n.id && eligible(d.kind, n.site, false, d.item))
      pickEndpoint(false, n.id, false);
    else if (n.id !== d.from) hint.value = 'Incompatible port. Choose a highlighted station.';
  } else if (sourcePoint.value && d.bends.length < 8) d.bends.push(relative(p, sourcePoint.value));
  else
    hint.value = source.value
      ? 'Eight bends maximum. Undo one to continue.'
      : 'Choose a highlighted starting port.';
}
let drag: { id: number; start: Point2; index: number; old: LineDraft } | undefined;
function down(e: PointerEvent) {
  if (drag || e.button !== 0 || plan.pending) return;
  plan.message = '';
  hint.value = '';
  const start = point(e),
    d = draft.value;
  if (!start || !svg.value) return;
  const origin = sourcePoint.value;
  let index = -1;
  if (origin) {
    const offset = relative(start, origin);
    let radius = hitRadius();
    d.bends.forEach((b, i) => {
      const pixels = distance(b, offset) * zoom.value;
      if (pixels <= radius) {
        index = i;
        radius = pixels;
      }
    });
  }
  drag = { id: e.pointerId, start, index, old: { ...d, bends: d.bends.slice() } };
  captureControlPointer(e, svg.value);
  if (index === -1) choose(start);
}
function move(e: PointerEvent) {
  if (!drag || drag.id !== e.pointerId || !source.value) return;
  const p = point(e);
  if (!p) return;
  if (drag.index >= 0 && sourcePoint.value)
    draft.value.bends[drag.index] = {
      ...draft.value.bends[drag.index],
      ...relative(p, sourcePoint.value),
    };
  else if (distance(drag.start, p) * zoom.value > 6) pending.value = p;
}
function finish(e: PointerEvent, cancel = false) {
  if (!drag || drag.id !== e.pointerId) return;
  if (cancel) draft.value = drag.old;
  else if (pending.value && drag.index === -1) {
    const p = point(e);
    if (!p || !source.value) draft.value = drag.old;
    else if (nearest(p) || draft.value.bends.length === drag.old.bends.length) choose(p);
    else if (sourcePoint.value)
      draft.value.bends[draft.value.bends.length - 1] = relative(p, sourcePoint.value);
  }
  drag = undefined;
  pending.value = undefined;
}
const starter = computed(
  () =>
    ({
      wire: ['solar_array_01', 'excavator_01'],
      pipe: ['water_extractor_01', 'water_tank_01'],
      belt: ['excavator_01', 'storage_depot_01'],
    })[draft.value.kind]
);
</script>
<template>
  <fieldset
    :disabled="plan.pending"
    class="planner"
    :style="{ '--accent': tool.color }"
    data-testid="site-planner"
  >
    <div class="toolset">
      <button
        v-for="kind in kinds"
        :key="kind"
        :style="{ '--accent': lineTools[kind].color }"
        :aria-pressed="draft.kind === kind"
        @click="draft.kind !== kind && select(kind)"
      >
        <WorldBuildIcon :name="kind" />
        {{ lineTools[kind].name }}
      </button>
      <button aria-label="More tools" :aria-expanded="moreTools" @click="moreTools = !moreTools">
        More ▾
      </button>
      <InfoTooltip
        label="Site Plan help"
        :text="
          'Drag between ports or choose A then B. Tap the map to add bends and drag to reshape. Grid squares span 5 m. ' +
          tool.guide +
          (draft.kind === 'belt'
            ? ' Continue in 3D to adjust height relative to A. Max is the full-power span rate before downstream delays.'
            : '')
        "
      />
    </div>
    <div v-if="moreTools" class="extra-tools" role="group" aria-label="Other construction tools">
      <button @click="buildings.openConstruction('terrain_pad_01')">
        <WorldBuildIcon name="terrain" />
        Shape terrain&nbsp;↗
      </button>
      <button @click="openAuger">
        <WorldBuildIcon name="auger" />
        Dig tunnels&nbsp;↗
      </button>
      <button @click="buildings.openConstruction('habitat_dome_01')">
        <WorldBuildIcon name="rooms" />
        Plan rooms&nbsp;↗
      </button>
    </div>
    <div v-if="!local.length" class="first-run">
      <strong>Start with two stations</strong>
      <p>{{ tool.guide }}</p>
      <button v-for="id in starter" :key="id" @click="buildings.openConstruction(id)">
        <WorldBuildIcon name="place" />
        {{ BuildRegistry.getById(id)?.name }} ↗
      </button>
      <p>Place both within {{ tool.range }} m of each other, then return here to connect them.</p>
    </div>
    <div v-else class="workspace">
      <div class="drawing">
        <div class="bar">
          <button @click="zoom = Math.max(2, zoom - 3)" aria-label="Zoom out" title="Zoom out">
            <WorldBuildIcon name="zoomOut" />
          </button>
          <button @click="aim" aria-label="Fit ports" title="Fit ports">
            <WorldBuildIcon name="center" />
          </button>
          <button @click="zoom = Math.min(30, zoom + 3)" aria-label="Zoom in" title="Zoom in">
            <WorldBuildIcon name="zoomIn" />
          </button>
          <button
            :disabled="!draft.bends.length"
            @click="draft.bends.pop()"
            aria-label="Undo bend"
            title="Undo bend"
          >
            <WorldBuildIcon name="undo" /><span>Undo bend</span>
          </button>
          <button @click="select(draft.kind)">
            <WorldBuildIcon :name="editId ? 'cancel' : 'reset'" />{{
              editId ? 'Cancel edit' : 'Reset'
            }}
          </button>
        </div>
        <svg
          ref="svg"
          viewBox="0 0 600 396"
          aria-label="Local buildings and routes"
          data-testid="site-map"
          @pointerdown.prevent="down"
          @pointermove="move"
          @pointerup="finish"
          @pointercancel="finish($event, true)"
          @lostpointercapture="finish($event, true)"
        >
          <defs>
            <pattern
              id="plan-grid"
              :width="5 * zoom"
              :height="5 * zoom"
              patternUnits="userSpaceOnUse"
              :x="screen(player).x"
              :y="screen(player).z"
            >
              <path
                :d="'M 0 ' + 5 * zoom + ' V 0 H ' + 5 * zoom"
                fill="none"
                stroke="#385065"
                stroke-width="1.2"
              />
            </pattern>
            <marker id="plan-tip" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
              <path d="M0 0 L6 3 L0 6Z" :fill="tool.color" />
            </marker>
          </defs>
          <rect width="600" height="396" fill="url(#plan-grid)" />
          <g :transform="'translate(' + project(player) + ')'">
            <path d="M0 -9L8 8L0 5L-8 8Z" fill="#f8fafc" />
            <text y="25">You</text>
          </g>
          <circle
            v-if="sourcePoint"
            :cx="screen(sourcePoint).x"
            :cy="screen(sourcePoint).z"
            :r="tool.range * zoom"
            fill="none"
            :stroke="tool.color"
            stroke-opacity=".45"
            stroke-dasharray="5 7"
          />
          <template v-for="l in lines" :key="l.id">
            <polyline
              v-if="l.id !== editId && find(l.from) && find(l.to)"
              :points="polyline(l)"
              fill="none"
              :stroke="lineTools[l.kind].color"
              :opacity="l.paused ? 0.25 : 0.7"
              stroke-width="4"
            />
          </template>
          <polyline
            v-if="source"
            :points="polyline(draft)"
            fill="none"
            :stroke="target && quote.issue ? '#ff826f' : tool.color"
            stroke-width="5"
            stroke-dasharray="10 4"
            marker-end="url(#plan-tip)"
          />
          <g
            v-for="n in nodes"
            :key="n.id"
            :transform="'translate(' + project(n.position) + ')'"
            :data-port="n.id"
          >
            <title>{{ label(n.id) }}</title>
            <circle
              :r="Math.max(13, n.radius)"
              :fill="n.id === draft.from || n.id === draft.to ? tool.color : '#1c3245'"
              :stroke="n.eligible ? tool.color : '#7590a5'"
              stroke-width="2"
            />
            <text y="5" :fill="n.id === draft.from || n.id === draft.to ? '#091321' : '#fff'">
              {{ n.id === draft.from ? 'A' : n.id === draft.to ? 'B' : n.number }}
            </text>
            <text
              v-if="(n.eligible || n.id === draft.from) && nodes.length <= 10"
              :y="Math.max(13, n.radius) + 18"
              class="tag"
            >
              {{ BuildRegistry.getById(n.type)?.name ?? stationName(n.site, colony.data.names) }}
            </text>
          </g>
          <template v-if="sourcePoint">
            <circle
              v-for="(p, i) in draft.bends"
              :key="i"
              :cx="screen(sourcePoint).x + p.x * zoom"
              :cy="screen(sourcePoint).z + p.z * zoom"
              r="8"
              :stroke="tool.color"
              stroke-width="3"
              fill="#101e2d"
            />
          </template>
        </svg>
      </div>
      <div class="settings">
        <div v-for="first in [true, false]" :key="String(first)" class="endpoint">
          <b aria-hidden="true">{{ first ? 'A' : 'B' }}</b>
          <IconSelect
            :label="first ? 'A · From' : 'B · To'"
            :model-value="first ? draft.from : draft.to"
            :options="first ? sourceOptions : targetOptions"
            :disabled="plan.pending"
            @change="(value) => pickEndpoint(first, String(value))"
          />
          <ConveyorPort
            v-if="draft.kind === 'belt'"
            :source="first"
            :site="first ? source : target"
            :port="first ? draft.fromPort : draft.toPort"
            :disabled="plan.pending"
            @change="(id) => (draft[first ? 'fromPort' : 'toPort'] = id)"
          />
        </div>
        <PipeFluid v-if="draft.kind === 'pipe'" :draft="draft" /><template
          v-if="draft.kind === 'belt'"
        >
          <div class="cargo">
            <IconSelect
              label="Cargo"
              :model-value="draft.auto ? '__auto__' : draft.item"
              @change="
                (item) => {
                  draft.auto = item === '__auto__';
                  if (!draft.auto) draft.item = String(item);
                }
              "
              :options="cargoOptions"
              :disabled="plan.pending"
            />
            <button
              ref="settingsToggle"
              aria-label="Belt settings"
              :aria-expanded="showSettings"
              @click="showSettings = !showSettings"
            >
              <WorldBuildIcon name="settings" />{{ conveyor.rate(draft.fast) }}
            </button>
          </div>
          <div v-if="showSettings" ref="settingsPanel" class="pair">
            <QuantityControl
              label="Keep at A"
              compact
              :disabled="plan.pending"
              v-model="draft.reserve"
              :min="0"
              :max="240"
            />
            <IconSelect
              label="Rate"
              :disabled="plan.pending"
              v-model="draft.fast"
              :options="rateOptions"
            />
          </div>
        </template>
        <IconSelect
          v-if="saved && gasPipe(saved) && !sites.some(s => s.id === saved?.to && s.blueprintId === 'methane_generator_01')"
          data-testid="gas-direction-control"
          label="Gas direction"
          :model-value="saved.gasDirection ?? 'auto'"
          :disabled="plan.pending"
          :options="[
            { value: 'auto', label: 'Automatic' },
            { value: 'forward', label: 'A → B · ' + label(saved.from) + ' to ' + label(saved.to) },
            { value: 'reverse', label: 'B → A · ' + label(saved.to) + ' to ' + label(saved.from) },
          ]"
          @update:model-value="setGasDirection"
        />
        <div v-if="!sources.length || !targets.length" class="starter">
          <p>Build compatible stations within 80 m. Try this pair.</p>
          <button v-for="id in starter" :key="id" @click="buildings.openConstruction(id)">
            <WorldBuildIcon name="place" />
            {{ BuildRegistry.getById(id)?.name }} ↗
          </button>
        </div>
        <div v-else class="invoice">
          <strong v-if="recheck">Recheck route</strong>
          <strong v-else-if="draft.from && draft.to"
            >{{ quote.length.toFixed(1) }} / {{ tool.range }} m</strong
          >
          <strong v-else>Up to {{ tool.range }} m</strong>
          <LineMaterials
            v-if="draft.from && draft.to && !recheck"
            :cost="quote.cost"
            :pending="plan.pending"
          />
          <p v-if="statusText" role="status" :class="{ notice: !hint && !draft.to }">
            {{ statusText }}
          </p>
          <button
            class="confirm"
            :disabled="
              !production.ready || plan.pending || !!quote.issue || !materials.canFund(quote.cost)
            "
            @click="save"
          >
            <WorldBuildIcon :name="editId ? 'save' : 'connect'" />
            {{ editId ? 'Save changes' : 'Connect ports' }}
          </button>
        </div>
      </div>
    </div>
    <p v-if="!production.ready" role="alert">
      {{ production.message || 'Loading saved lines…' }}
      <button @click="production.load()">
        <WorldBuildIcon name="reset" />
        Retry
      </button>
    </p>
    <p v-if="plan.message && (!sources.length || !targets.length)" role="status" class="notice">
      {{ plan.message }}
    </p>
    <h3 v-if="local.length">Nearby lines · {{ lines.length }}</h3>
    <div
      v-for="l in lines"
      :key="l.id"
      class="row"
      :style="{ '--accent': lineTools[l.kind].color }"
    >
      <div>
        <strong
          >{{ lineTools[l.kind].name }}
          {{
            l.kind === 'belt' || gasPipe(l)
              ? '· ' + (l.auto ? 'Auto' : getItemDisplayName(l.item))
              : ''
          }}
          · {{ status(l) }}</strong
        >
        <p>{{ label(l.from) }} → {{ label(l.to) }}</p>
      </div>
      <template v-if="removing === l.id"
        ><span>No material refund</span
        ><button
          @click="
            plan.changeLine(l.id, true);
            reset();
          "
        >
          <WorldBuildIcon name="remove" />
          Confirm removal</button
        ><button @click="removing = ''">
          <WorldBuildIcon name="cancel" />
          Cancel
        </button></template
      >
      <template v-else
        ><button @click="edit(l)">
          <WorldBuildIcon name="edit" />
          Edit</button
        ><button @click="plan.changeLine(l.id)">
          <WorldBuildIcon :name="l.paused ? 'play' : 'pause'" />
          {{ l.paused ? 'Resume' : 'Pause' }}</button
        ><button @click="removing = l.id">
          <WorldBuildIcon name="remove" />
          Remove
        </button></template
      >
    </div>
  </fieldset>
</template>
<style scoped>
.planner {
  font:
    14px/1.45 system-ui,
    sans-serif;
  color: #d9e6f1;
  min-width: 0;
  border: 0;
  padding: 0;
  margin: 0;
}
.planner * {
  box-sizing: border-box;
}
.toolset,
.extra-tools,
.row,
.bar {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.toolset,
.extra-tools {
  margin-bottom: 8px;
}
.toolset button {
  --build-icon-color: var(--accent);
}
button,
input,
select {
  border-radius: 7px;
  border: 1px solid #40546a;
  background: #162436;
  color: #e1ecf5;
  min-height: 44px;
  min-width: 44px;
  padding: 6px 9px;
  font: inherit;
  cursor: pointer;
  max-width: 100%;
}
button:hover,
button[aria-pressed='true'] {
  border-color: var(--accent);
  color: var(--accent);
  background: #203044;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
.workspace {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(324px, 1fr);
  gap: 16px;
}
.first-run {
  background: #0a1827;
  border: 1px solid #344456;
  border-radius: 10px;
  padding: 24px;
}
.first-run button {
  margin: 5px 6px 10px 0;
}
.drawing,
.settings {
  min-width: 0;
}
.bar button:nth-child(4) {
  margin-left: auto;
}
.drawing > svg {
  display: block;
  width: 100%;
  background: #091625;
  border: 1px solid #334f66;
  border-radius: 10px;
  touch-action: none;
  cursor: crosshair;
  margin: 10px 0;
  user-select: none;
}
text {
  text-anchor: middle;
  font: bold 15px system-ui;
  pointer-events: none;
}
.tag,
text:not([fill]) {
  paint-order: stroke;
  stroke: #091625;
  stroke-width: 4px;
  fill: #e4f1ff;
}
strong,
.notice {
  color: var(--accent);
}
p {
  margin: 5px 0 10px;
  color: #b7cada;
}
.settings {
  display: grid;
  gap: 6px;
  align-content: start;
}
.endpoint,
.cargo {
  display: flex;
  gap: 6px;
  align-items: center;
}
.endpoint > b {
  width: 22px;
  text-align: center;
  color: var(--accent);
}
.cargo button {
  flex: none;
  padding-inline: 6px;
}
.endpoint :deep(.select-label),
.cargo :deep(.select-label),
.cargo :deep(.select-copy small) {
  display: none;
}
.endpoint :deep(.select-trigger),
.cargo :deep(.select-trigger) {
  min-height: 44px;
  padding: 5px 8px;
  gap: 6px;
}
.pair {
  display: grid;
  gap: 6px;
}
.invoice,
.starter,
.row {
  border-top: 1px solid #344456;
  padding: 6px 0;
}
.invoice {
  display: grid;
  gap: 4px;
}
.invoice p:not(.notice) {
  margin: 0;
  color: #ffcf99;
}
.confirm {
  width: 100%;
  background: var(--accent);
  color: #071521;
  font-weight: 700;
}
.row > div {
  flex: 1 1 225px;
}
.row p {
  margin: 2px 0;
}
@media (max-width: 760px) {
  text {
    font-size: 22px;
  }
  .workspace {
    grid-template-columns: 1fr;
    gap: 6px;
  }
  .toolset,
  .bar {
    gap: 4px;
  }
  .toolset button,
  .bar button {
    padding-inline: 5px;
  }
  .toolset {
    justify-content: space-between;
  }
  .toolset button :deep(svg),
  .bar button span {
    display: none;
  }
  .drawing > svg {
    margin: 5px 0 0;
    max-height: min(23vh, 190px);
  }
}
</style>

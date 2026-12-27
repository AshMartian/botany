<script setup lang="ts">
import WorldBuildIcon from './WorldBuildIcon.vue';
import { computed, ref } from 'vue';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import {
  distance,
  kinds,
  linePoints,
  lineTools,
  port,
  quoteLine,
  wiredSites,
  type LineKind,
  type LineDraft,
  type SiteLine,
} from '@/models/building/SitePlan';
import { productionItemIds } from '@/models/machines/Production';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import { useColonyStore } from '@/stores/colonyStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useProductionStore } from '@/stores/productionStore';
import { useSitePlanStore } from '@/stores/sitePlanStore';
import WorldManager from '@/models/terrain/WorldManager';
import type { Point2 } from '@/models/machines/Spatial';
import { requestHubCard } from './hubNavigation';

const colony = useColonyStore(),
  plan = useSitePlanStore(),
  buildings = useBuildingStore(),
  machines = useMachineStore(),
  materials = useMaterialStore(),
  production = useProductionStore();
const sites = computed(() => buildings.placedBuildings);
const find = (id: string) => sites.value.find((s) => s.id === id);
const focus = find(plan.focusId);
const origin = WorldManager.getGlobalPlayerPosition(),
  foot = materials.center();
const player = { x: foot.x - origin.x, z: foot.z - origin.z };
const center = ref<Point2>(focus?.position ?? player);
const zoom = ref(10);
const svg = ref<SVGSVGElement>();
const editId = ref(''),
  removing = ref('');
const items = productionItemIds();
const local = computed(() =>
  sites.value
    .filter((s) => distance(s.position, player) <= 80)
    .sort((a, b) => a.id.localeCompare(b.id))
);
function label(id: string) {
  const s = find(id);
  return s
    ? (colony.data.names[s.id] || BuildRegistry.getById(s.blueprintId)?.name || s.blueprintId) +
        ' · ' +
        (local.value.indexOf(s) + 1)
    : 'Missing port';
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
  const from = focus && port(kind, focus.blueprintId, true) ? focus.id : '';
  const to = !from && focus && port(kind, focus.blueprintId, false) ? focus.id : '';
  return {
    kind,
    from,
    to,
    bends: [],
    item: to && focus?.blueprintId === 'rover_pad_01' ? 'maintenance_kit' : 'regolith',
    reserve: 0,
    fast: false,
  };
}
const initial =
  (plan.belt && 'belt') ||
  (focus && kinds.find((k) => port(k, focus.blueprintId, true))) ||
  (focus && kinds.find((k) => port(k, focus.blueprintId, false))) ||
  'wire';
const draft = ref(fresh(initial));
const tool = computed(() => lineTools[draft.value.kind]);
const source = computed(() => find(draft.value.from));
const target = computed(() => find(draft.value.to));
const sources = computed(() =>
  local.value.filter((s) => port(draft.value.kind, s.blueprintId, true))
);
const targets = computed(() =>
  local.value.filter(
    (s) => port(draft.value.kind, s.blueprintId, false) && s.id !== draft.value.from
  )
);
const quote = computed(() => quoteLine(draft.value, sites.value, plan.lines, editId.value));
const lines = computed(() =>
  plan.lines.filter((l) => local.value.some((s) => l.from === s.id || l.to === s.id))
);
const live = computed(() => wiredSites(sites.value, machines.disabledBuildingIds, plan.lines));
function status(l: SiteLine) {
  if (l.paused) return 'Paused';
  if (machines.disabledBuildingIds[l.from] || machines.disabledBuildingIds[l.to]) return 'Standby';
  if (l.kind === 'wire') return live.value.has(l.from) ? 'Live' : 'Supply needed';
  if (l.kind === 'pipe') return machines.irrigation.get(l.to)?.status ?? 'Check ports';
  return l.status || 'Starting';
}
const pending = ref<Point2>();
const hint = ref('');
function reset(kind = draft.value.kind) {
  editId.value = '';
  draft.value = fresh(kind);
  pending.value = undefined;
  hint.value = '';
  removing.value = '';
}
function select(kind: LineKind) {
  reset(kind);
  plan.message = '';
}
function aim() {
  const a = source.value?.position,
    b = target.value?.position;
  if (a && b) {
    const points = linePoints(draft.value, a, b);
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
  select(l.kind);
  editId.value = l.id;
  draft.value = { ...l, bends: l.bends.map((p) => ({ ...p })) };
  aim();
  svg.value?.scrollIntoView({ block: 'nearest' });
}
async function save() {
  if (await plan.commitLine(draft.value, editId.value)) reset();
}
function openAuger() {
  buildings.exitBuildMode();
  machines.openMachine('terr_a', 'terr_a');
}
function openCard(id: string) {
  buildings.activeTab = 'build';
  buildings.searchQuery = '';
  buildings.showAffordableOnly = false;
  buildings.activeCategory = 'all';
  requestHubCard('build', id);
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
  const end = pending.value ?? b?.position;
  const points = linePoints(l, a.position, end ?? a.position);
  if (!end) points.pop();
  return points.map(project).join(' ');
}
function relative(p: Point2) {
  const a = source.value!.position;
  return { x: Math.round((p.x - a.x) * 2) / 2, z: Math.round((p.z - a.z) * 2) / 2 };
}
const nodes = computed(() =>
  local.value
    .filter((s) => s.blueprintId !== 'terrain_pad_01' && s.blueprintId !== 'hauler_01')
    .map((s) => ({
      id: s.id,
      type: s.blueprintId,
      position: s.position,
      number: local.value.indexOf(s) + 1,
      radius: (BuildRegistry.getById(s.blueprintId)?.footprintRadius ?? 2) * zoom.value,
      eligible: s.id !== draft.value.from && port(draft.value.kind, s.blueprintId, !source.value),
    }))
);
function point(e: PointerEvent) {
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(
    svg.value!.getScreenCTM()!.inverse()
  );
  return {
    x: center.value.x + (p.x - 300) / zoom.value,
    z: center.value.z + (p.y - 198) / zoom.value,
  };
}
function nearest(p: Point2) {
  return nodes.value
    .filter((s) => distance(p, s.position) * zoom.value <= Math.max(16, s.radius))
    .sort((a, b) => distance(p, a.position) - distance(p, b.position))[0];
}
function choose(p: Point2) {
  const n = nearest(p);
  const d = draft.value;
  if (n) {
    if (!source.value && port(d.kind, n.type, true)) {
      d.from = n.id;
      if (d.to === d.from) d.to = '';
    } else if (d.from !== n.id && port(d.kind, n.type, false)) {
      d.to = n.id;
      if (n.type === 'rover_pad_01') d.item = 'maintenance_kit';
    } else if (n.id !== d.from) hint.value = 'Incompatible port. Choose a highlighted station.';
  } else if (source.value && d.bends.length < 8) d.bends.push(relative(p));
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
  const index = source.value
    ? d.bends.findIndex((b) => distance(b, relative(start)) * zoom.value < 14)
    : -1;
  drag = { id: e.pointerId, start, index, old: { ...d, bends: d.bends.slice() } };
  svg.value!.setPointerCapture(e.pointerId);
  if (index === -1) choose(start);
}
function move(e: PointerEvent) {
  if (!drag || drag.id !== e.pointerId || !source.value) return;
  const p = point(e);
  if (drag.index >= 0) draft.value.bends[drag.index] = relative(p);
  else if (distance(drag.start, p) * zoom.value > 6) pending.value = p;
}
function finish(e: PointerEvent, cancel = false) {
  if (!drag || drag.id !== e.pointerId) return;
  if (cancel) draft.value = drag.old;
  else if (pending.value && drag.index === -1) {
    const p = point(e);
    if (nearest(p)) choose(p);
    else if (draft.value.bends.length === drag.old.bends.length) choose(p);
    else draft.value.bends[draft.value.bends.length - 1] = relative(p);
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
  <section class="planner" :style="{ '--accent': tool.color }" data-testid="site-planner">
    <div class="toolset">
      <button
        v-for="kind in kinds"
        :key="kind"
        :style="{ '--accent': lineTools[kind].color }"
        :aria-pressed="draft.kind === kind"
        @click="select(kind)"
      >
        <WorldBuildIcon :name="kind" />
        {{ lineTools[kind].name }}
      </button>
      <button
        :disabled="plan.pending"
        @click="buildings.enterWorldBuild(draft.from || draft.to, draft, editId)"
      >
        <WorldBuildIcon name="manage" />
        Continue in 3D&nbsp;↗
      </button>
      <button @click="openCard('terrain_pad_01')">
        <WorldBuildIcon name="terrain" />
        Shape terrain&nbsp;↗
      </button>
      <button @click="openAuger">
        <WorldBuildIcon name="auger" />
        Dig tunnels&nbsp;↗
      </button>
      <button @click="openCard('habitat_dome_01')">
        <WorldBuildIcon name="rooms" />
        Plan rooms&nbsp;↗
      </button>
    </div>
    <div v-if="!local.length" class="first-run">
      <strong>Start with two stations</strong>
      <p>{{ tool.guide }}</p>
      <button v-for="id in starter" :key="id" @click="openCard(id)">
        <WorldBuildIcon name="place" />
        {{ BuildRegistry.getById(id)?.name }} ↗
      </button>
      <p>Place both within {{ tool.range }} m of each other, then return here to connect them.</p>
    </div>
    <div v-else class="workspace">
      <div class="drawing">
        <div class="bar">
          <strong>Local plan · 5 m grid</strong>
          <div>
            <button @click="zoom = Math.max(2, zoom - 3)" aria-label="Zoom out">
              <WorldBuildIcon name="zoomOut" />
            </button>
            <button @click="aim">
              <WorldBuildIcon name="center" />
              Fit ports
            </button>
            <button @click="zoom = Math.min(30, zoom + 3)" aria-label="Zoom in">
              <WorldBuildIcon name="zoomIn" />
            </button>
          </div>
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
            v-if="source"
            :cx="screen(source.position).x"
            :cy="screen(source.position).z"
            :r="tool.range * zoom"
            fill="none"
            :stroke="tool.color"
            stroke-opacity=".45"
            stroke-dasharray="5 7"
          />
          <template v-for="l in lines" :key="l.id">
            <polyline
              v-if="l.id !== editId && find(l.from) && find(l.to)"
              :points="
                linePoints(l, find(l.from)!.position, find(l.to)!.position).map(project).join(' ')
              "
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
              {{ BuildRegistry.getById(n.type)?.name }}
            </text>
          </g>
          <template v-if="source">
            <circle
              v-for="(p, i) in draft.bends"
              :key="i"
              :cx="screen(source.position).x + p.x * zoom"
              :cy="screen(source.position).z + p.z * zoom"
              r="8"
              :stroke="tool.color"
              stroke-width="3"
              fill="#101e2d"
            />
          </template>
        </svg>
        <p>
          Drag between ports or tap A then B. Tap open ground to add bends, then drag them to
          reshape the line.
        </p>
        <div class="bar">
          <button :disabled="!draft.bends.length" @click="draft.bends.pop()">
            <WorldBuildIcon name="undo" />
            Undo bend</button
          ><button @click="select(draft.kind)">
            <WorldBuildIcon :name="editId ? 'cancel' : 'reset'" />
            {{ editId ? 'Cancel edit' : 'Reset' }}
          </button>
        </div>
      </div>
      <div class="settings">
        <strong
          >{{ editId ? 'Edit' : 'New' }} {{ tool.name.toLowerCase() }} · {{ tool.range }} m
          max</strong
        >
        <p>{{ tool.guide }}</p>
        <label
          >A · From<select
            v-model="draft.from"
            @change="
              draft.bends = [];
              if (draft.to === draft.from) draft.to = '';
              aim();
            "
          >
            <option value="">Choose start</option>
            <option v-for="s in sources" :key="s.id" :value="s.id">{{ label(s.id) }}</option>
          </select></label
        >
        <label
          >B · To<select
            v-model="draft.to"
            @change="
              aim();
              if (target?.blueprintId === 'rover_pad_01') draft.item = 'maintenance_kit';
            "
          >
            <option value="">Choose end</option>
            <option v-for="s in targets" :key="s.id" :value="s.id">{{ label(s.id) }}</option>
          </select></label
        >
        <template v-if="draft.kind === 'belt'">
          <label
            >Cargo<select v-model="draft.item">
              <option v-for="item in items" :key="item" :value="item">
                {{ getItemDisplayName(item) }}
              </option>
            </select></label
          >
          <div class="pair">
            <label
              >Keep at A<input v-model.number="draft.reserve" min="0" max="240" type="number"
            /></label>
            <label
              >Rate<select v-model="draft.fast">
                <option :value="false">15/min · 1 kW</option>
                <option :value="true">30/min · 2 kW</option>
              </select></label
            >
          </div>
        </template>
        <div v-if="!sources.length || !targets.length" class="starter">
          <p>Build compatible stations within 80 m. Try this pair.</p>
          <button v-for="id in starter" :key="id" @click="openCard(id)">
            <WorldBuildIcon name="place" />
            {{ BuildRegistry.getById(id)?.name }} ↗
          </button>
        </div>
        <div v-else class="invoice">
          <strong
            >{{ quote.length.toFixed(1) }} m ·
            {{ Object.keys(quote.cost).length ? 'Materials' : 'No extra cost' }}</strong
          >
          <span v-for="(q, name) in quote.cost" :key="name"
            >{{ name }} {{ materials.count(name) }} / {{ q }}</span
          >
          <label class="check"
            ><input type="checkbox" v-model="materials.useStorage" />Use nearby storage</label
          >
          <p role="status">
            {{
              hint ||
              quote.issue ||
              (!materials.canFund(quote.cost)
                ? 'Gather the missing materials.'
                : 'Ready to connect.')
            }}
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
    <p v-if="plan.message" role="status" class="notice">{{ plan.message }}</p>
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
          {{ l.kind === 'belt' ? '· ' + getItemDisplayName(l.item) : '' }} · {{ status(l) }}</strong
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
  </section>
</template>
<style scoped>
.planner {
  font:
    14px/1.45 system-ui,
    sans-serif;
  color: #d9e6f1;
  min-width: 0;
}
.planner * {
  box-sizing: border-box;
}
.toolset,
.row,
.bar,
.pair,
.check {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.toolset {
  margin-bottom: 14px;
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
  padding: 8px 12px;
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
  grid-template-columns: minmax(0, 1.65fr) minmax(275px, 1fr);
  gap: 20px;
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
.bar {
  justify-content: space-between;
}
.bar button {
  margin-left: 3px;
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
.settings label {
  display: block;
  margin-bottom: 8px;
}
.settings select,
.settings input:not([type='checkbox']) {
  display: block;
  width: 100%;
  margin-top: 3px;
}
.pair {
  display: grid;
  grid-template-columns: 1fr 1.6fr;
}
.pair label {
  min-width: 0;
}
.settings .check {
  display: flex;
  min-height: 40px;
  margin: 0;
}
.check input {
  min-height: 18px;
  accent-color: var(--accent);
}
.invoice,
.starter,
.row {
  border-top: 1px solid #344456;
  padding: 10px 0;
}
.invoice span {
  margin-left: 8px;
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
@media (min-width: 761px) and (max-height: 900px) {
  .planner {
    font-size: 13px;
    line-height: 1.3;
  }
  .settings label {
    margin-bottom: 5px;
  }
  .settings input:not([type='checkbox']),
  .settings select,
  button {
    min-height: 36px;
    padding: 6px 9px;
  }
  .settings .check {
    min-height: 28px;
  }
  .toolset {
    margin-bottom: 8px;
  }
  .drawing > svg {
    max-height: 39vh;
    margin: 6px 0;
  }
}
@media (max-width: 760px) {
  .workspace {
    grid-template-columns: 1fr;
  }
  .toolset {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 5px;
  }
  .planner button {
    padding: 6px 9px;
  }
  .toolset button {
    flex-direction: column;
    gap: 2px;
    font-size: 13px;
    padding: 5px 2px;
    white-space: normal;
  }
}
</style>

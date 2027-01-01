<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, toRaw, watch } from 'vue';
import type { Mesh } from '@babylonjs/core';
import { closestRoad, edgeEnds, snapRoad, type RoadDraft } from '@/models/building/RoadLayout';
import {
  roadDegree,
  roadLength,
  roadPoint,
  roadProjection,
  roadPose,
  nearestOnRoad,
  type RoadWaypoint,
} from '@/models/building/RoadNetwork';
import type { Point2 } from '@/models/machines/Spatial';
import { useMaterialStore } from '@/stores/materialStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { commitRoad, localRoads, roadEstimate } from '@/services/RoadWorks';
import { renderRoads } from '@/services/RoadRenderer';
import MaterialSupplySummary from './MaterialSupplySummary.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
const props = defineProps<{ locked: boolean; gridSnap?: (p: Point2) => Point2 }>();
defineEmits<{ mix: [] }>();
const production = useProductionStore(),
  materials = useMaterialStore(),
  buildings = useBuildingStore();
const a = shallowRef<Point2>(),
  b = shallowRef<Point2>(),
  lift = ref(0);
const removing = ref(false),
  removeId = ref(''),
  busy = ref(false),
  notice = ref(''),
  failure = ref(false);
const last = shallowRef<Point2>();
const edit = ref(false),
  waypoints = ref<RoadWaypoint[]>([]),
  selected = ref(-1);
const here = computed(() => waypoints.value[selected.value]);
const curved = ref(true);
const height = computed({
  get: () => here.value?.rise ?? lift.value,
  set: (v: number) => {
    if (here.value) here.value.rise = v;
    else lift.value = v;
    notice.value = '';
  },
});
function snapshot() {
  return {
    a: a.value,
    b: b.value,
    lift: lift.value,
    points: waypoints.value.map((w) => ({ ...w })),
    index: selected.value,
    curved: curved.value,
    edge: removeId.value,
  };
}
const history = shallowRef<ReturnType<typeof snapshot>[]>([]);
function record() {
  history.value = [...history.value.slice(-31), snapshot()];
}
function restore() {
  const last = history.value.pop();
  if (!last) return;
  a.value = last.a;
  b.value = last.b;
  lift.value = last.lift;
  waypoints.value = last.points;
  selected.value = last.index;
  curved.value = last.curved;
  removeId.value = last.edge;
  notice.value = '';
}
function preference(value: boolean) {
  if (here.value) {
    record();
    here.value.curved = value;
  }
  curved.value = value;
  notice.value = '';
}
function insert(point?: Point2) {
  if (!a.value || !b.value || waypoints.value.length >= 10) return;
  const path = [a.value, ...waypoints.value, b.value];
  let index = 0,
    best = Infinity;
  for (let i = 0; i < path.length - 1; i++) {
    const p = path[i],
      q = path[i + 1];
    const measure = point ? nearestOnRoad(point, p, q).distance : -Math.hypot(p.x - q.x, p.z - q.z);
    if (measure < best) {
      index = i;
      best = measure;
    }
  }
  if (!point) record();
  const p = path[index],
    q = path[index + 1];
  const x = point?.x ?? (p.x + q.x) / 2,
    z = point?.z ?? (p.z + q.z) / 2;
  const rise = waypoints.value.length
    ? Math.round(
        ((waypoints.value[index - 1]?.rise ?? 0) + (waypoints.value[index]?.rise ?? 0)) * 5
      ) / 10
    : lift.value;
  waypoints.value.splice(index, 0, { x, z, curved: curved.value, rise });
  lift.value = 0;
  selected.value = index;
  notice.value = '';
}
function removePoint() {
  if (!here.value) return;
  record();
  waypoints.value.splice(selected.value, 1);
  select(Math.min(selected.value, waypoints.value.length - 1));
  notice.value = '';
}
function select(i: number) {
  selected.value = i;
  curved.value = here.value?.curved ?? curved.value;
}

const stamp = computed(() => JSON.stringify(production.data.roads ?? null));
const roads = computed(() => {
  void stamp.value;
  return localRoads(production.data.roads);
});
const request = computed<RoadDraft | string | undefined>(() =>
  removing.value
    ? removeId.value || undefined
    : a.value && b.value
      ? {
          id: 'draft-',
          a: a.value,
          b: b.value,
          lift: lift.value,
          waypoints: waypoints.value,
          editId: edit.value ? removeId.value : undefined,
        }
      : undefined
);
const survey = computed(() =>
  request.value ? roadEstimate(production.data, request.value) : undefined
);
const price = computed(() => survey.value?.cost ?? {});
const touched = computed(() => survey.value?.added.reduce((n, e) => n + e.piers.length, 0) ?? 0);
const circles = computed(
  () => roads.value.nodes.filter((n) => roadDegree(roads.value, n.id) >= 3).length
);
const pins = computed(() => {
  const edges = survey.value?.added;
  const marks = roads.value.nodes.map((n) => ({
    point: n,
    label: roadDegree(roads.value, n.id) >= 3 ? '○' : '+',
    y: n.y,
  }));
  for (const [p, label] of [
    [a.value, 'A'],
    [b.value, 'B'],
  ] as const)
    if (p) {
      const match = marks.findIndex((m) => m.point.x === p.x && m.point.z === p.z);
      if (match >= 0) marks.splice(match, 1);
      marks.push({
        point: { ...p, id: label, y: 0 },
        label,
        y:
          (label === 'A' ? edges?.[0]?.heights[0] : edges?.at(-1)?.heights.at(-1)) ??
          window.terrainManager?.sampleHeightAtEngine(p.x, p.z)?.y ??
          0,
      });
    }
  for (const [index, w] of waypoints.value.entries()) {
    const label = String(index + 1);
    marks.push({
      point: { id: label, x: w.x, z: w.z, y: 0 },
      label,
      y:
        profile.value?.controls[index]?.elevation ??
        (window.terrainManager?.sampleHeightAtEngine(w.x, w.z)?.y ?? 0) + w.rise,
    });
  }
  return marks;
});
const guidance = computed(() => {
  if (removing.value)
    return removeId.value
      ? 'Check the highlighted section. Removal returns no materials.'
      : 'Select a stretch of road to remove.';
  if (edit.value && !removeId.value) return 'Select the road you want to reshape.';
  if (!a.value) return 'Drag across the ground or tap two points. Tap + to extend a road.';
  if (!b.value) return 'Choose the end. Cross a street at ground level to add a roundabout.';
  if (here.value)
    return waypoints.value.length === 1
      ? 'Drag 1 to move it. Set its rise below or tap the map to add another point.'
      : 'Drag a point to move it. Select a number on the map or profile to adjust its rise.';
  return 'Tap the ground to add a waypoint, or insert one at the midpoint.';
});
let preview: Mesh | undefined;
let timer: ReturnType<typeof setTimeout>;
const previewKey = computed(() =>
  JSON.stringify([request.value, stamp.value, survey.value?.issue])
);
watch(previewKey, () => {
  clearTimeout(timer);
  if (!request.value || survey.value?.issue) {
    preview?.dispose();
    preview = undefined;
    return;
  }
  timer = setTimeout(() => {
    preview?.dispose();
    const net = removing.value ? roads.value : survey.value?.network;
    preview =
      net &&
      renderRoads(
        toRaw(window.scene),
        net,
        true,
        removing.value ? removeId.value : survey.value?.added,
        edit.value
      );
  }, 55);
});
onBeforeUnmount(() => {
  clearTimeout(timer);
  preview?.dispose();
});
function reset(remove = false, editing = false) {
  edit.value = editing;
  history.value = [];
  waypoints.value = [];
  selected.value = -1;
  a.value = b.value = undefined;
  removeId.value = notice.value = '';
  failure.value = false;
  lift.value = 0;
  removing.value = remove;
}
function undo() {
  // Selecting a different pin should not consume an undo step.
  const geometry = () =>
    JSON.stringify([a.value, b.value, lift.value, waypoints.value, removeId.value]);
  const current = geometry();
  while (history.value.length) {
    restore();
    if (geometry() !== current) return;
  }
  reset(removing.value, edit.value);
}
function pick(p?: Point2, dragStart?: Point2, handle?: string) {
  if (props.locked || busy.value) return;
  notice.value = '';
  failure.value = false;
  if (!p) {
    notice.value = 'Select loaded ground within 80 m.';
    failure.value = true;
    return;
  }
  if (removing.value || (edit.value && !removeId.value)) {
    const hit = closestRoad(roads.value, p);
    if (!hit) {
      reset(removing.value, edit.value);
      notice.value = 'Select the lane surface.';
      return;
    }
    removeId.value = hit.edge.id;
    [a.value, b.value] = edgeEnds(roads.value, hit.edge);
    if (edit.value) {
      lift.value = hit.edge.lift;
      waypoints.value = hit.edge.waypoints?.map((w) => ({ ...w })) ?? [];
      select(waypoints.value.length ? 0 : -1);
    }
    return;
  }
  const waypoint = Number(handle) - 1;
  if (waypoints.value[waypoint]) {
    select(waypoint);
    if (dragStart) {
      const w = waypoints.value[waypoint];
      const point = props.gridSnap?.(p) ?? {
        x: Math.round(p.x * 2) / 2,
        z: Math.round(p.z * 2) / 2,
      };
      w.x = point.x;
      w.z = point.z;
    }
    return;
  }
  if (handle === 'A' || handle === 'B') {
    if (!edit.value && dragStart) {
      if (handle === 'A') a.value = snapRoad(roads.value, p, b.value, props.gridSnap);
      else b.value = snapRoad(roads.value, p, a.value, props.gridSnap);
    }
    return;
  }
  if (!a.value) {
    a.value = snapRoad(roads.value, dragStart ?? p, undefined, props.gridSnap);
    if (!dragStart) return;
  }
  if (!b.value || (dragStart && !edit.value)) {
    b.value = snapRoad(roads.value, p, a.value, props.gridSnap);
    return;
  }
  if (!dragStart)
    insert(props.gridSnap?.(p) ?? { x: Math.round(p.x * 2) / 2, z: Math.round(p.z * 2) / 2 });
}

const profile = computed(() => {
  const q = survey.value;
  if (!q?.added.length) return;
  let start = 0;
  const rows: { x: number; y: number; soil: number }[] = [];
  const controls = waypoints.value.map(() => ({ distance: Infinity, x: 0, y: 0 }));
  const posts: { x: number; y: number; soil: number }[] = [];
  for (const e of q.added) {
    const length = roadLength(...edgeEnds(q.network, e), e);
    const at = (t: number) => 7 + (306 * (start + t * length)) / q.length;
    const [from, to] = edgeEnds(q.network, e);
    for (const [i, w] of waypoints.value.entries()) {
      const station = roadProjection(from, to, e, w).d;
      const t = Math.min(1, Math.max(0, station / length));
      const p = roadPose(from, to, e, t);
      const distance = Math.hypot(p.x - w.x, p.z - w.z);
      if (distance < controls[i].distance) controls[i] = { distance, x: at(t), y: p.y };
    }
    for (const [i, y] of e.heights.entries()) {
      const t = i / (e.heights.length - 1),
        p = roadPoint(q.network, e, t);
      rows.push({
        x: at(t),
        y,
        soil: window.terrainManager?.sampleHeightAtEngine(p.x, p.z)?.y ?? y,
      });
    }
    for (const p of e.piers) {
      const t = p.d / length;
      posts.push({ x: at(t), y: roadPoint(q.network, e, t).y, soil: p.ground });
    }
    start += length;
  }
  const low = Math.min(...rows.map((p) => p.soil), ...posts.map((p) => p.soil));
  const scale = 47 / Math.max(3, Math.max(...rows.map((p) => p.y)) - low);
  const height = (y: number) => (56 - (y - low) * scale).toFixed(2);
  const path = (key: 'y' | 'soil') =>
    rows.map((p) => p.x.toFixed(2) + ',' + height(p[key])).join(' ');
  return {
    controls: controls.map((p) => ({ x: p.x, y: height(p.y), elevation: p.y })),
    deck: path('y'),
    soil: path('soil') + ' 313,64 7,64',
    piers: posts.map((p) => 'M' + p.x + ',' + height(p.y) + 'V' + height(p.soil)).join(' '),
  };
});
async function apply() {
  if (!request.value || props.locked || busy.value || survey.value?.issue) return;
  busy.value = true;
  try {
    const ok = await commitRoad(request.value);
    if (ok) {
      last.value = removing.value ? undefined : b.value;
      reset();
    }
    failure.value = !ok;
    notice.value = production.message;
  } finally {
    busy.value = false;
  }
}
function extend() {
  const point = last.value;
  reset();
  a.value = point;
}
defineExpose({
  pick,
  record,
  restore,
  selected,
  busy,
  pins,
  undo,
  pickingSection: computed(() => removing.value || (edit.value && !removeId.value)),
  outline: computed(() =>
    a.value && b.value && (survey.value?.issue || removing.value)
      ? [a.value, ...waypoints.value, b.value]
      : []
  ),
});
</script>
<template>
  <section class="roads" aria-label="Road construction">
    <div class="row tabs">
      <button :disabled="locked" :aria-pressed="!removing && !edit" @click="reset()">
        <WorldBuildIcon name="road" />Two lanes
      </button>
      <button
        :disabled="locked || !roads.edges.length"
        :aria-pressed="edit"
        @click="reset(false, true)"
      >
        <WorldBuildIcon name="edit" />Edit road
      </button>
      <button
        :disabled="locked || !roads.edges.length"
        :aria-pressed="removing"
        @click="reset(true)"
      >
        <WorldBuildIcon name="remove" />Remove
      </button>
    </div>
    <p role="status" :class="{ warn: failure || survey?.issue }">
      {{ notice || survey?.issue || guidance }}
    </p>
    <template v-if="!removing && (!edit || removeId)">
      <div class="modes" v-if="b">
        <button :disabled="locked || waypoints.length >= 10" @click="insert()">
          <WorldBuildIcon name="add" />Waypoint
        </button>
        <button :disabled="locked" :aria-pressed="!curved" @click="preference(false)">
          Straight
        </button>
        <button :disabled="locked" :aria-pressed="curved" @click="preference(true)">Curved</button>
      </div>
      <div class="point-list" v-if="waypoints.length">
        <button
          v-for="(_, i) in waypoints"
          :key="i"
          :aria-label="'Waypoint ' + (i + 1)"
          :aria-pressed="i === selected"
          @click="select(i)"
        >
          {{ i + 1 }}
        </button>
        <button @click="removePoint" :disabled="locked" aria-label="Remove waypoint">
          <WorldBuildIcon name="remove" />
        </button>
      </div>
      <div class="controls">
        <label for="freight-lift">{{
          here ? 'Point ' + (selected + 1) + ' rise' : 'Bridge rise'
        }}</label>
        <input
          id="freight-lift"
          type="range"
          v-model.number="height"
          @pointerdown="record"
          @keydown="!$event.repeat && record()"
          min="0"
          max="10"
          step="0.1"
          :disabled="locked"
        />
        <output>{{ height.toFixed(1) }} m</output>
      </div>
    </template>
    <template v-if="survey && !survey.issue && !removing">
      <svg
        v-if="profile"
        class="profile"
        viewBox="0 0 320 64"
        role="img"
        aria-label="Road elevation and supports"
      >
        <polygon :points="profile.soil" fill="#664435" stroke="#da9365" />
        <path v-if="profile.piers" :d="profile.piers" stroke="#b6d6db" stroke-width="2" />
        <polyline :points="profile.deck" stroke="#77e3f8" stroke-width="2.6" fill="none" />
        <g v-for="(c, i) in profile.controls" :key="i" @click="select(i)" class="control">
          <line
            v-if="selected === i"
            :x1="c.x"
            :x2="c.x"
            :y1="c.y"
            y2="62"
            stroke="#ffc774"
            stroke-dasharray="2 2"
          />
          <circle :cx="c.x" :cy="c.y" r="9" fill="transparent" />
          <circle
            :cx="c.x"
            :cy="c.y"
            :r="selected === i ? 4.5 : 3.5"
            :fill="selected === i ? '#ffc774' : '#9be8fe'"
            stroke="#071820"
            stroke-width="1.5"
          />
        </g>
      </svg>
      <div class="measure">
        <strong>{{ survey.length.toFixed(1) }} m</strong
        ><span>{{ Math.round(survey.peakGrade * 100) }}% grade</span
        ><span>{{ touched }} supports</span>
      </div>
      <div class="circle" v-if="survey.junctions">
        <WorldBuildIcon name="orbit" />+{{ survey.junctions }} automatic roundabout{{
          survey.junctions === 1 ? '' : 's'
        }}
      </div>
      <div class="cost">
        <span
          v-for="(count, item) in price"
          :key="item"
          :class="{ warn: materials.count(item) < count }"
          >{{ count }} {{ item }}</span
        >
        <button
          v-if="materials.count('Concrete') < (price.Concrete ?? 0)"
          :disabled="locked || !buildings.canCraftRecipe('mix_concrete').ok"
          @click="$emit('mix')"
        >
          <WorldBuildIcon name="mix" />Mix concrete
        </button>
      </div>
      <label class="supply"
        ><input type="checkbox" v-model="materials.useStorage" />Nearby storage</label
      >
      <p class="help" v-if="edit && !Object.keys(price).length">Reusing existing materials</p>
      <MaterialSupplySummary v-if="!materials.canFund(price)" :cost="price" compact />
    </template>
    <template v-else-if="!request">
      <div class="measure">
        <strong>9 m wide</strong><span>2 lanes</span><span>22% max grade</span>
      </div>
      <p class="help">
        Join 3–6 roads at least 40° apart for a roundabout. Haulers keep right. Leave 7–18 m of
        clear ground from a road end to a loading dock.
      </p>
      <p v-if="roads.edges.length">
        {{ roads.edges.length }} {{ roads.edges.length === 1 ? 'section' : 'sections' }} ·
        {{ circles }} {{ circles === 1 ? 'roundabout' : 'roundabouts' }}
      </p>
    </template>
    <div class="actions">
      <button v-if="a" :disabled="locked" @click="undo"><WorldBuildIcon name="undo" />Undo</button>
      <button v-if="a && b" :disabled="locked" @click="reset(removing, edit)">Reset</button>
      <button v-if="last && !a && !removing && !edit" @click="extend" :disabled="locked">
        Extend
      </button>
      <button
        class="primary"
        @click="apply"
        data-testid="build-road"
        :disabled="
          !request || locked || !production.ready || !!survey?.issue || !materials.canFund(price)
        "
      >
        {{ removing ? 'Remove section' : edit ? 'Save road' : 'Build road' }}
      </button>
    </div>
  </section>
</template>
<style scoped>
.roads {
  display: grid;
  gap: 9px;
  padding: 14px 16px 0;
  min-width: 0;
  color: #cbdfeb;
}
.roads .tabs,
.modes,
.point-list {
  display: flex;
  gap: 5px;
}
.roads .tabs button,
.modes button {
  flex: 1;
  min-width: 0;
  padding-inline: 5px;
  white-space: nowrap;
}
.point-list {
  flex-wrap: wrap;
}
.point-list button {
  min-width: 38px;
  justify-content: center;
}
.point-list button:last-child {
  margin-left: auto;
}
.profile .control {
  cursor: pointer;
}
.point-list button[aria-pressed='true'] {
  color: #ffc774;
  border-color: #ffc774;
}
.profile {
  width: 100%;
  border-radius: 6px;
  background: #061721;
}

p {
  margin: 0;
  line-height: 1.5;
}
.controls,
.measure,
.cost,
.actions,
.circle,
.supply {
  display: flex;
  align-items: center;
  gap: 8px;
}
.controls input {
  flex: 1;
  min-width: 0;
  width: 0;
  accent-color: #78deef;
  min-height: 32px;
}
output {
  font-variant-numeric: tabular-nums;
  min-width: 48px;
  text-align: right;
  color: #fff;
}
.measure,
.cost {
  justify-content: space-between;
  font-size: 13px;
  flex-wrap: wrap;
}
.measure {
  border-block: 1px solid #284858;
  padding: 10px 0;
}
.circle {
  color: #83edda;
}
.cost span {
  font-weight: 600;
}
.warn {
  color: #ffbb8e;
}
.help {
  font-size: 13px;
  color: #abc6d0;
}
.supply {
  font-size: 13px;
}
.actions {
  position: sticky;
  bottom: 0;
  background: #0c202c;
  border-top: 1px solid #284858;
  padding: 10px 0;
  z-index: 4;
  flex-wrap: wrap;
}
.actions .primary {
  flex: 1;
}
@media (max-width: 450px) {
  .roads {
    gap: 6px;
    padding: 6px 10px 0;
  }
  .actions {
    padding: 5px 0;
  }
}
</style>

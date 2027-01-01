<script setup lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue';
import { minePathPoint, mineRouteLength, mineEntrance } from '@/models/terrain/MinePath';
import { mineQuote } from '@/models/terrain/MineQuote';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
import { excavationSitePoint } from '@/services/ExcavationRoots';
import { ConstructionView } from '@/services/ConstructionView';
import { DroneControls } from '@/services/DroneControls';
import {
  activeOreFrame,
  engineToOre,
  orePointToEngine,
  oreGeographicPoint,
  oreInActiveChart,
} from '@/models/terrain/OreCoordinates';
import { registerPoint } from '@/models/terrain/GeologyRegistration';
import { backhoeYaw } from '@/models/terrain/BackhoeWorkPlan';
import {
  quarryCenter,
  quarryPlanIssue,
  quarryDirection,
  QUARRY_GRID,
  type QuarryPlan,
} from '@/models/terrain/QuarryPlan';
import { quarryAtWorkface } from '@/services/QuarryView';
import { excavationService } from '@/services/ExcavationService';
import { quarryQuote } from '@/models/terrain/QuarryQuote';
import type { Point2 } from '@/models/machines/Spatial';
import { usePolygonDraft } from './usePolygonDraft';
import WorldBuildIcon from './WorldBuildIcon.vue';
import { useDialogFocus } from './useDialogFocus';
import { requestMachineSection } from './hubNavigation';
import { TouchActionGesture } from './TouchActionGesture';
const buildings = useBuildingStore(),
  production = useProductionStore(),
  machines = useMachineStore();
const site = buildings.placedBuildings.find((s) => s.id === buildings.worldBuild?.quarryId)!;
const home = excavationSitePoint(site);
const work = production.data.units[site.id]?.terrC?.work;
const source = work ? excavationSitePoint({ ...site, globalPosition: work }) : home;
const saved = production.data.units[site.id]?.quarryPlan;
const existing = saved && quarryAtWorkface(toRaw(saved), source);
const base = existing?.base ?? { x: home.x, y: home.y, z: home.z };
const surfaceY = existing?.surfaceY ?? home.y;
const heading = ((existing?.yaw ?? (backhoeYaw(site.rotation) * 180) / Math.PI) * Math.PI) / 180;
const initial =
  existing?.opening ??
  [
    [-7, 3],
    [7, 3],
    [7, 36],
    [-7, 36],
  ].map(([x, z]) => ({
    x: base.x + Math.cos(heading) * x + Math.sin(heading) * z,
    z: base.z - Math.sin(heading) * x + Math.cos(heading) * z,
  }));
const draft = usePolygonDraft(
  initial.map((p) => orePointToEngine({ x: p.x, y: surfaceY, z: p.z })),
  48
);
const { points, issue, canUndo, canRedo } = draft;
const depth = ref(existing?.stageDepth ?? 6),
  selected = ref<number>(),
  busy = ref(false),
  error = ref(''),
  revision = ref(0);
const pattern = ref<'manual' | 'ramp' | 'spiral'>(existing?.mine?.pattern ?? 'manual');
const goalDepth = ref(existing?.mine?.depth ?? 12);
watch(
  () => points.value.length,
  (length) => {
    if (selected.value !== undefined && selected.value >= length) selected.value = undefined;
  }
);
const element = ref<HTMLElement | null>(null);
const dialog = ref<HTMLElement | null>(null);
const trapFocus = useDialogFocus(ref(true), dialog);
const touchActions = new TouchActionGesture();
function buttonInput(token: string, activate: () => void) {
  return {
    onPointerdown: (e: PointerEvent) => touchActions.start(e, token),
    onPointermove: (e: PointerEvent) => touchActions.move(e),
    onPointerup: (e: PointerEvent) => touchActions.end(e, token, activate),
    onPointercancel: (e: PointerEvent) => touchActions.cancel(e),
    onLostpointercapture: (e: PointerEvent) => touchActions.cancel(e),
    onClick: (e: MouseEvent) => touchActions.click(e, activate),
  };
}
function undo() {
  draft.undo();
  refresh();
}
function redo() {
  draft.redo();
  refresh();
}

const topView = ref(true);
function frameDraft() {
  if (!view || !points.value.length) return;
  const portrait = innerWidth <= 700;
  view.setViewport(portrait ? 1 : (innerWidth - 354) / innerWidth);
  view.frame(quarryCenter(points.value), 38, topView.value);
  const top = (dialog.value?.querySelector('header')?.getBoundingClientRect().bottom ?? 80) + 28;
  const bottom = portrait
    ? (dialog.value?.querySelector('aside')?.getBoundingClientRect().top ?? innerHeight - 230) - 28
    : innerHeight - 28;
  const bounds = () => {
    const projected = [...points.value, ...minePreview.value]
      .map((p) =>
        view!.screenPoint(p, 0.45, topView.value ? surfaceY : ((p as { y?: number }).y ?? surfaceY))
      )
      .filter((p): p is NonNullable<typeof p> => !!p);
    return {
      left: Math.min(...projected.map((p) => p.x)),
      right: Math.max(...projected.map((p) => p.x)),
      top: Math.min(...projected.map((p) => p.y)),
      bottom: Math.max(...projected.map((p) => p.y)),
    };
  };
  let box = bounds();
  view.zoom(
    Math.max(
      1,
      (box.right - box.left) / Math.max(100, view.viewportWidth - 64),
      (box.bottom - box.top) / Math.max(120, bottom - top)
    )
  );
  box = bounds();
  view.pan(
    view.viewportWidth / 2 - (box.left + box.right) / 2,
    (top + bottom) / 2 - (box.top + box.bottom) / 2
  );
  refresh();
}

function changeView() {
  topView.value = !topView.value;
  frameDraft();
}
const id = crypto.randomUUID();
const plan = computed<QuarryPlan>(() => {
  const opening = points.value.map((p) => {
    const q = engineToOre({ x: p.x, y: surfaceY, z: p.z });
    return { x: q.x, z: q.z };
  });
  const center = opening.length ? quarryCenter(opening) : base;
  const yaw =
    ((((Math.atan2(center.x - base.x, center.z - base.z) * 180) / Math.PI) % 360) + 360) % 360;
  const result: QuarryPlan = {
    version: 1,
    id,
    frame: activeOreFrame(),
    registration:
      existing?.registration ?? registerPoint('quarry:' + id, base, activeOreFrame(), surfaceY),
    base,
    opening,
    surfaceY,
    yaw,
    stageDepth: depth.value,
    ...(pattern.value === 'manual'
      ? {}
      : { mine: { version: 1 as const, pattern: pattern.value, depth: goalDepth.value } }),
  };
  if (result.mine) {
    const portal = orePointToEngine(minePathPoint(result, mineEntrance(result)));
    const native = window.terrainManager?.sampleHeightAtEngine(portal.x, portal.z)?.y;
    result.mine.portalRise = native === undefined ? NaN : native - surfaceY;
  }
  return result;
});
const planError = computed(() => {
  const unit = production.data.units[site.id];
  return (
    (unit?.mine?.lift
      ? 'Return home and remove the lift before replacing this plan.'
      : unit?.terrC
        ? 'Return Terr-C home before replacing this plan.'
        : '') ||
    issue.value ||
    (plan.value.mine && !Number.isFinite(plan.value.mine.portalRise)
      ? 'Load the mine entrance to plan its ramp.'
      : quarryPlanIssue(plan.value))
  );
});
const quoteContext = computed(() => {
  revision.value;
  const state = toRaw(production.data);
  return {
    surface: (p: Point2) => {
      const e = orePointToEngine({ x: p.x, y: surfaceY, z: p.z });
      return window.terrainManager?.sampleHeightAtEngine(e.x, e.z)?.y;
    },
    excavation: state.excavation,
    spent: state.groundSpent,
    capacities: state.groundCapacity,
    aliases: state.groundAliases,
    resourcePoint: (p: Point2) =>
      oreGeographicPoint({
        center: { ...p, y: surfaceY },
        frame: plan.value.frame,
        registration: plan.value.registration,
      }),
    ore: Object.values(state.ore?.deposits ?? {}).map((d) => ({
      center: oreInActiveChart(d),
      radius: d.radius,
    })),
    supports: excavationService(window.scene)?.supports(undefined, source),
  };
});
const quote = computed(() =>
  planError.value ? undefined : quarryQuote(plan.value, source, quoteContext.value)
);
const mineEstimate = computed(() =>
  planError.value || !plan.value.mine ? undefined : mineQuote(plan.value, quoteContext.value)
);
const minePreview = computed(() => {
  if (!plan.value.mine || planError.value) return [];
  const points = [];
  for (let s = 0; s < mineRouteLength(plan.value); s += 2)
    points.push(orePointToEngine(minePathPoint(plan.value, s)));
  points.push(orePointToEngine(minePathPoint(plan.value, mineRouteLength(plan.value))));
  return points;
});
const mineOutline = computed(() => {
  revision.value;
  return minePreview.value
    .map((p) => view?.screenPoint(p, 0, topView.value ? surfaceY : p.y))
    .filter(Boolean)
    .map((p) => `${p!.x},${p!.y}`)
    .join(' ');
});
watch(pattern, async (value, old) => {
  if (old === 'manual' && !existing?.mine) goalDepth.value = value === 'spiral' ? 60 : 12;
  await nextTick();
  frameDraft();
});
let view: ConstructionView | undefined, controls: DroneControls | undefined;
let timer: number | undefined;
const refresh = () => {
  revision.value++;
};
const handles = computed(() => {
  revision.value;
  return points.value.map((p) => view?.screenPoint(p, 0.45));
});
const outline = computed(() =>
  handles.value
    .filter(Boolean)
    .map((p) => `${p!.x},${p!.y}`)
    .join(' ')
);
const gridPath = computed(() => {
  revision.value;
  if (!view || !quote.value) return '';
  const cells = quote.value.preview,
    key = (p: Point2) => `${p.x.toFixed(3)}:${p.z.toFixed(3)}`;
  const byPoint = new Map(cells.map((c) => [key(c.point), c]));
  const forward = quarryDirection(plan.value),
    right = { x: forward.z, z: -forward.x };
  let path = '';
  for (const cell of cells)
    for (const delta of [forward, right]) {
      const next = byPoint.get(
        key({ x: cell.point.x + delta.x * QUARRY_GRID, z: cell.point.z + delta.z * QUARRY_GRID })
      );
      if (!next) continue;
      const p = orePointToEngine({ x: cell.point.x, y: cell.floor, z: cell.point.z }),
        q = orePointToEngine({ x: next.point.x, y: next.floor, z: next.point.z });
      const a = view.screenPoint(p, 0, p.y),
        b = view.screenPoint(q, 0, q.y);
      if (a && b) path += `M${a.x},${a.y}L${b.x},${b.y}`;
    }
  return path;
});
const direction = computed(() => {
  revision.value;
  if (!view || !points.value.length) return '';
  const b = orePointToEngine(base),
    c = quarryCenter(points.value),
    a = view.screenPoint(b, 0.5),
    z = view.screenPoint(c, 0.5);
  return a && z ? `${a.x},${a.y} ${z.x},${z.y}` : '';
});
function redraw() {
  draft.checkpoint();
  points.value = [];
  selected.value = undefined;
  error.value = '';
  refresh();
}
function remove() {
  if (selected.value !== undefined) {
    draft.remove(selected.value);
    selected.value = undefined;
    refresh();
  }
}
function finish() {
  if (busy.value) return;
  if (buildings.worldBuild?.quarryReturn) {
    delete buildings.worldBuild.quarryId;
    void nextTick(() => requestMachineSection(site.id, 'quarry-management'));
    return;
  }
  buildings.exitWorldBuild();
  machines.openMachine(site.id, site.blueprintId);
  requestMachineSection(site.id, 'quarry-management');
}
async function start() {
  if (
    busy.value ||
    planError.value ||
    !quote.value ||
    quote.value.unloaded ||
    mineEstimate.value?.blocked ||
    mineEstimate.value?.unloaded
  )
    return;
  busy.value = true;
  error.value = '';
  try {
    const ok = await production.configureQuarry(site.id, structuredClone(toRaw(plan.value)));
    if (ok) {
      busy.value = false;
      finish();
    } else
      error.value =
        production.message || 'Could not save quarry. Retry after storage is available.';
  } catch (e) {
    error.value =
      e instanceof Error ? e.message : 'Could not save quarry. Existing order retained.';
  } finally {
    busy.value = false;
  }
}
type Gesture = {
  id: number;
  x: number;
  y: number;
  corner?: number;
  before: Point2[];
  moved: boolean;
  pan: boolean;
  orbit: boolean;
};
let gesture: Gesture | undefined;
function down(e: PointerEvent) {
  if (busy.value || !view || e.button > 2) return;
  e.stopPropagation();
  e.preventDefault();
  captureControlPointer(e);
  if (controls?.touchDown(e)) {
    if (gesture?.corner !== undefined) points.value = gesture.before;
    gesture = undefined;
    refresh();
    return;
  }
  const corner = (e.target as HTMLElement).closest<HTMLElement>('[data-corner]')?.dataset.corner;
  gesture = {
    id: e.pointerId,
    x: e.clientX,
    y: e.clientY,
    corner: corner === undefined ? undefined : Number(corner),
    before: points.value.map((p) => ({ ...p })),
    moved: false,
    pan: e.button !== 0,
    orbit: e.button === 2,
  };
  if (gesture.corner !== undefined) selected.value = gesture.corner;
}
function move(e: PointerEvent) {
  if (controls?.touchMove(e)) {
    if (gesture?.corner !== undefined) points.value = gesture.before;
    gesture = undefined;
    return;
  }
  if (!view || !gesture || gesture.id !== e.pointerId) return;
  const g = gesture,
    dx = e.clientX - g.x,
    dy = e.clientY - g.y;
  if (Math.hypot(dx, dy) > 4) g.moved = true;
  if (!g.moved) return;
  if (g.corner !== undefined) {
    const p = view.surface(e.clientX, e.clientY);
    if (p) draft.move(g.corner, p);
  } else {
    if (g.orbit) view.orbit(dx, dy);
    else view.pan(dx, dy);
    g.x = e.clientX;
    g.y = e.clientY;
  }
  refresh();
}
function up(e: PointerEvent, cancel = false) {
  const consumed = controls?.touchUp(e.pointerId),
    g = gesture;
  gesture = undefined;
  if (!g || g.id !== e.pointerId || consumed) return;
  if (cancel) {
    if (g.corner !== undefined) points.value = g.before;
    refresh();
    return;
  }
  if (g.corner !== undefined) {
    if (g.moved) draft.checkpoint(g.before);
  } else if (!g.moved && !g.pan) {
    const p = view?.surface(e.clientX, e.clientY);
    if (p) {
      draft.add(p);
      selected.value = points.value.length - 1;
    } else error.value = 'Choose loaded terrain near the base.';
  }
  refresh();
}
function key(e: KeyboardEvent) {
  if (e.key === 'Tab') {
    trapFocus(e);
    e.stopImmediatePropagation();
    return;
  }
  if (e.code === 'Escape') {
    e.preventDefault();
    e.stopImmediatePropagation();
    finish();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && ['KeyZ', 'KeyY'].includes(e.code)) {
    if ((e.target as HTMLElement)?.closest('input, textarea, [contenteditable="true"]')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.code === 'KeyY' || e.shiftKey) draft.redo();
    else draft.undo();
    refresh();
    return;
  }
  if ((e.target as HTMLElement)?.closest('[data-quarry-panel]')) return;
  e.stopImmediatePropagation();
  if (
    ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) &&
    selected.value !== undefined
  ) {
    e.preventDefault();
    const p = points.value[selected.value];
    if (p) {
      draft.checkpoint();
      const step = e.shiftKey ? 1 : 0.25;
      draft.move(selected.value, {
        x: p.x + (e.code === 'ArrowRight' ? step : e.code === 'ArrowLeft' ? -step : 0),
        z: p.z + (e.code === 'ArrowDown' ? step : e.code === 'ArrowUp' ? -step : 0),
      });
      refresh();
    }
  } else if (['Delete', 'Backspace'].includes(e.code)) {
    e.preventDefault();
    remove();
  } else controls?.keyDown(e);
}
onMounted(() => {
  const home = orePointToEngine({ ...base, y: surfaceY });
  view = new ConstructionView(window.scene, { x: home.x, y: home.y, z: home.z });
  frameDraft();
  controls = new DroneControls(view, refresh, () => busy.value || !!gesture);
  window.miniMap?.hide();
  window.addEventListener('keydown', key, true);
  window.addEventListener('keyup', controls.keyUp, true);
  window.addEventListener('resize', frameDraft);
  view.flyIn(refresh);
  refresh();
  element.value?.focus();
  timer = window.setInterval(refresh, 1000);
});
onBeforeUnmount(() => {
  touchActions.dispose();
  window.clearInterval(timer);
  window.removeEventListener('keydown', key, true);
  window.removeEventListener('resize', frameDraft);
  if (controls) window.removeEventListener('keyup', controls.keyUp, true);
  controls?.reset();
  view?.dispose(!buildings.worldBuild, () => {
    if (!buildings.worldBuild) window.miniMap?.show();
  });
});
</script>
<template>
  <section
    ref="dialog"
    class="quarry-editor"
    aria-label="Quarry boundary editor"
    data-testid="quarry-editor"
  >
    <div
      ref="element"
      tabindex="0"
      class="terrain-input"
      aria-label="Edit quarry on terrain"
      data-testid="quarry-terrain"
      @pointerdown="down"
      @pointermove="move"
      @pointerup="up($event)"
      @pointercancel="up($event, true)"
      @contextmenu.prevent
      @wheel.prevent="controls?.wheel($event)"
    >
      <svg class="drawing" aria-hidden="true">
        <defs>
          <marker
            id="quarry-direction"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto"
          >
            <path d="M0 0L10 5L0 10Z" fill="#9de5ef" />
          </marker>
        </defs>
        <polygon v-if="points.length >= 3" :points="outline" class="opening" />
        <polyline v-else :points="outline" class="opening" />
        <path :d="gridPath" class="floor" />
        <polyline v-if="mineOutline" :points="mineOutline" class="mine-route" />
        <polyline :points="direction" class="direction" marker-end="url(#quarry-direction)" />
      </svg>
      <template v-for="(p, i) in handles" :key="i"
        ><button
          v-if="p"
          type="button"
          class="corner"
          :class="{ selected: selected === i }"
          :style="{ left: p.x + 'px', top: p.y + 'px' }"
          :data-corner="i"
          :aria-label="`Corner ${i + 1}`"
          @focus="selected = i"
          @pointerdown.stop="down"
        >
          {{ i + 1 }}
        </button></template
      >
    </div>
    <header data-quarry-panel class="panel heading" @pointerdown.stop>
      <strong>Dig boundary</strong>
      <button
        type="button"
        :aria-label="topView ? 'View quarry slope' : 'View quarry from above'"
        v-bind="buttonInput('changeView', changeView)"
      >
        {{ topView ? 'View slope' : 'Top view' }}
      </button>
      <button
        type="button"
        :disabled="busy"
        aria-label="Cancel quarry boundary"
        v-bind="buttonInput('finish', finish)"
      >
        <WorldBuildIcon name="cancel" />Cancel
      </button>
    </header>
    <aside data-quarry-panel class="panel settings" @pointerdown.stop @wheel.stop>
      <label class="mine-setting"
        >Work pattern
        <select v-model="pattern" data-testid="mine-pattern" :disabled="busy">
          <option value="manual">Manual benches</option>
          <option value="ramp">Ramp &amp; cavern</option>
          <option value="spiral">Spiral mine</option>
        </select>
      </label>
      <label v-if="pattern !== 'manual'" class="mine-setting"
        >Stop depth
        <input
          type="number"
          min="12"
          max="120"
          step="1"
          v-model.number="goalDepth"
          data-testid="mine-depth"
          :disabled="busy"
        />
        m
      </label>
      <p v-if="mineEstimate" class="estimate" data-testid="mine-estimate">
        <b>{{ mineEstimate.depth }} m</b> planned ·
        <b>~{{ mineEstimate.regolith }} Regolith</b> estimated
      </p>
      <p v-if="pattern === 'spiral'">20 m radius · 6 m roadway · 10% grade</p>
      <p v-else-if="quote" class="estimate" data-testid="quarry-estimate">
        <b>{{ quote.depth.toFixed(1) }} m</b> below opening ·
        <b>~{{ quote.regolith }} Regolith</b> in reach
      </p>
      <p>Opening limits the surface. Underground work widens away from the base.</p>
      <details @toggle="frameDraft">
        <summary>Edit outline</summary>
        <div class="outline-tools">
          <button type="button" v-bind="buttonInput('redraw', redraw)" :disabled="busy">
            Redraw</button
          ><button type="button" v-bind="buttonInput('undo', undo)" :disabled="!canUndo || busy">
            <WorldBuildIcon name="undo" />Undo</button
          ><button type="button" v-bind="buttonInput('redo', redo)" :disabled="!canRedo || busy">
            <WorldBuildIcon name="redo" />Redo</button
          ><button
            type="button"
            v-bind="buttonInput('remove', remove)"
            :disabled="selected === undefined || busy"
          >
            Remove corner
          </button>
        </div>
        <p class="instruction">
          {{
            points.length < 3
              ? 'Tap terrain to place at least 3 corners.'
              : 'Drag corners · drag terrain to pan · pinch or scroll to zoom.'
          }}
        </p>
      </details>
      <p v-if="planError" role="status" class="warning">{{ planError }}</p>
      <p v-else-if="mineEstimate?.blocked" role="status" class="warning">
        Extend the opening along the ramp until it reaches cover depth.
      </p>
      <p v-else-if="mineEstimate?.unloaded" role="status" class="warning">
        Load the planned mine footprint to estimate its yield.
      </p>
      <p v-else-if="quote?.unloaded" role="status" class="warning">
        Load the full workface to estimate its yield.
      </p>
      <p v-if="error" role="alert" class="warning">{{ error }}</p>
      <p class="consequence">Starts work; restarts this cycle. Keeps cuts and stock.</p>
      <button
        class="start"
        data-testid="start-quarry"
        type="button"
        :disabled="
          busy ||
          !!planError ||
          !quote ||
          quote.unloaded ||
          mineEstimate?.blocked ||
          mineEstimate?.unloaded
        "
        v-bind="buttonInput('start', start)"
      >
        <WorldBuildIcon name="terrain" />{{
          busy ? 'Starting…' : pattern === 'manual' ? 'Start quarry' : 'Start mine'
        }}
      </button>
    </aside>
  </section>
</template>
<style scoped>
.mine-setting {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  color: #e3f0f7;
}
.mine-setting select,
.mine-setting input {
  min-height: 44px;
  background: #18394c;
  color: #e3f0f7;
  border: 1px solid #688e9f;
  border-radius: 5px;
  padding: 6px 8px;
  font: inherit;
  max-width: 100%;
}
.mine-setting input {
  width: 78px;
}
.mine-route {
  fill: none;
  stroke: #82f4db;
  stroke-width: 3;
  stroke-dasharray: 7 3;
}
.quarry-editor {
  text-transform: none;
  letter-spacing: normal;
  position: fixed;
  inset: 0;
  z-index: 145;
  isolation: isolate;
  color: #e3f0f7;
  font: 14px/1.4 system-ui;
  pointer-events: none;
}
.terrain-input {
  position: absolute;
  inset: 0;
  touch-action: none;
  pointer-events: auto;
  outline: none;
}
.drawing {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
}
.opening {
  fill: #5bd9e51a;
  stroke: #9de5ef;
  stroke-width: 2.5;
}
.floor {
  fill: none;
  stroke: #ffd58a;
  stroke-width: 1.4;
  opacity: 0.85;
}
.direction {
  fill: none;
  stroke: #9de5ef;
  stroke-width: 2;
  stroke-dasharray: 5 5;
}
.corner {
  position: absolute;
  transform: translate(-50%, -50%);
  width: 44px;
  height: 44px;
  min-height: 44px;
  border-radius: 50%;
  background: #18394c;
  border: 2px solid #9de5ef;
  color: #e3f0f7;
  padding: 0;
  touch-action: none;
  pointer-events: auto;
}
.corner.selected {
  background: #24596b;
  border-color: #ffe0a4;
}
.panel {
  pointer-events: auto;
  background: #102331f2;
  border: 1px solid #537584;
  border-radius: 8px;
  padding: 12px;
  box-sizing: border-box;
}
.heading {
  position: absolute;
  top: 12px;
  left: 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: calc(100% - 24px);
}
.settings {
  position: absolute;
  right: 12px;
  bottom: 12px;
  width: 330px;
  max-width: calc(100% - 24px);
  display: grid;
  gap: 10px;
  max-height: calc(100% - 88px);
  overflow: auto;
}
p {
  margin: 0;
}
.estimate {
  font-size: 15px;
}
.instruction,
.consequence {
  font-size: 13px;
  color: #bcd3dc;
}
.warning {
  color: #ffe0a4;
}
button,
summary {
  touch-action: manipulation;
  min-height: 44px;
  box-sizing: border-box;
}
button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 8px 12px;
  color: inherit;
  background: #18394c;
  border: 1px solid #688e9f;
  border-radius: 5px;
  cursor: pointer;
}
button:disabled {
  opacity: 0.45;
  cursor: default;
}
.start {
  background: #24596b;
  border-color: #89e3e7;
  justify-self: start;
}
.outline-tools {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
summary {
  cursor: pointer;
  display: flex;
  align-items: center;
}
@media (max-width: 700px) {
  .heading {
    right: 12px;
    justify-content: space-between;
  }
  .settings {
    right: 8px;
    bottom: 8px;
    max-width: calc(100% - 16px);
    width: 300px;
    gap: 6px;
    padding: 10px;
  }
  .settings p:not(.estimate) {
    font-size: 12px;
  }
  .instruction {
    display: none;
  }
}
</style>

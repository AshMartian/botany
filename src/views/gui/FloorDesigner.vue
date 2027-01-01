<script setup lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import { computed, ref } from 'vue';
import { useDialogFocus } from './useDialogFocus';
import AssetControls from './AssetControls.vue';
import BlueprintTurntable from './BlueprintTurntable.vue';
import { towerSpec } from '@/models/building/FurnitureSettings';
import type { AssetSettings } from '@/models/building/AssetSettings';
import InteriorDesigner from './InteriorDesigner.vue';
import FurniturePricing from './FurniturePricing.vue';
import {
  adaptInterior,
  cloneInterior,
  type Interior,
  type Kit,
} from '@/models/building/InteriorLayout';
import {
  area,
  addedFurnitureCost,
  CORE,
  copyPlan,
  GRID,
  MAX_DECKS,
  planIssue,
  plotCost,
  presetPlan,
  roomNames,
  snapshotPlan,
  type FloorPlan,
  type Room,
} from '@/models/building/FloorPlan';
import { fabQuote, type FabPricing } from '@/models/building/ResidentFabs';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMaterialStore } from '@/stores/materialStore';
import { BuildRegistry } from '@/models/building/BuildRegistry';
const props = defineProps<{ remodelId?: string; initial?: FloorPlan; placed: boolean; busy: boolean; error: string }>();
const emit = defineEmits<{ apply: [plan: FloorPlan]; cancel: []; classic: [] }>();
const plan = ref(copyPlan(props.initial) ?? presetPlan());
const lastBay = ref(-1);
const interior = ref(false);
const styling = ref(false);
const towerPreview = computed(() => {
  if (!styling.value) return undefined;
  const blueprint = BuildRegistry.getById('residential_tower_01');
  const floorPlan = copyPlan(plan.value);
  return blueprint && floorPlan ? { ...blueprint, floorPlan } : undefined;
});
function restyle(settings?: AssetSettings) {
  if (props.busy || JSON.stringify(settings) === JSON.stringify(plan.value.settings)) return;
  remember();
  if (settings) plan.value.settings = settings;
  else delete plan.value.settings;
}
const editor = ref<InstanceType<typeof InteriorDesigner>>();
const dialog = ref<HTMLElement | null>(null);
const trap = useDialogFocus(ref(true), dialog);
const level = ref(0),
  brush = ref<Room>('L');
const history = ref<FloorPlan[]>([]),
  future = ref<FloorPlan[]>([]);
const floor = computed(() => plan.value.floors[level.value]);
const stock = useMaterialStore();
const buildings = useBuildingStore();
const pricingBusy = ref(false);
const draftPricing = ref<FabPricing>(buildings.worldBuild?.fabPricing ?? 'basic');
const pricing = computed<FabPricing>({
  get: () => props.placed
    ? buildings.placedBuildings.find((site) => site.id === props.remodelId)?.fabPricing ?? 'basic'
    : draftPricing.value,
  set: (mode) => { draftPricing.value = mode; },
});
const price = computed(() => {
  if (props.placed) {
    const site = buildings.placedBuildings.find((b) => b.id === props.remodelId);
    return fabQuote(site ?? { floorPlan: props.initial }, { floorPlan: plan.value }).cost;
  }
  const tower = BuildRegistry.getById('residential_tower_01');
  return tower ? plotCost(tower.resourceCost, plan.value, pricing.value) : {};
});
function useClassic() {
  if (buildings.worldBuild) buildings.worldBuild.fabPricing = draftPricing.value;
  emit('classic');
}
function applyPlan() {
  if (!props.placed && buildings.worldBuild) buildings.worldBuild.fabPricing = draftPricing.value;
  emit('apply', plan.value);
}
const issue = computed(() => planIssue(plan.value));
const colors: Record<string, string> = {
  L: '#efb366',
  W: '#77c6e6',
  B: '#b5a7f9',
  G: '#92d49c',
  C: '#eeebe0',
  '.': '#577078',
};
const symbols: Record<string, string> = {
  L: 'M3 16V9h3v4h12V9h3v7H3Zm3 0v3m12-3v3M6 9V6h12v3',
  B: 'M4 5v15m16 0V6M4 10h16M4 18h16M7 7h3m-3 8h3',
  G: 'M12 21v-8Q12 5 21 4q0 9-9 9Zm0 3Q3 16 3 8q9 0 9 8Z',
  W: 'M3 10h18v3H3zm3 3v7m12-7v7M8 10V5h8v5',
  C: 'M6 11l6-6 6 6m-12 2 6 6 6-6',
  '.': 'M4 13 14 3l7 7-10 10H8l-5-5Zm5-5 7 7m-5 5h10',
};
function remember() {
  history.value.push(snapshotPlan(plan.value));
  future.value = [];
  if (history.value.length > 60) history.value.shift();
}
function undo(redo = false) {
  if (props.busy) return;
  const previous = (redo ? future.value : history.value).pop();
  if (previous) {
    (redo ? history.value : future.value).push(snapshotPlan(plan.value));
    plan.value = previous;
    if (issue.value) styling.value = false;
    lastBay.value = -1;
    // Keep the canvas focused across repeated keyboard undo/redo shortcuts.
    editor.value?.reset();
    level.value = Math.min(level.value, previous.floors.length - 1);
  }
}
function key(e: KeyboardEvent) {
  trap(e);
  if (props.busy) return;
  if ((e.ctrlKey || e.metaKey) && (e.code === 'KeyZ' || e.code === 'KeyY')) {
    e.preventDefault();
    undo(e.shiftKey || e.code === 'KeyY');
  } else editor.value?.key(e);
}
function edit(layout: Interior, bay?: number, room?: Kit) {
  remember();
  const target = (plan.value.interiors ??= {});
  target[level.value] = layout;
  if (room && bay !== undefined) {
    plan.value.floors[level.value] = floor.value.slice(0, bay) + room + floor.value.slice(bay + 1);
  }
}
function choose(style: string) {
  remember();
  lastBay.value = -1;
  const { link, settings } = plan.value;
  plan.value = { ...presetPlan(style), link, ...(settings ? { settings } : {}) };
  level.value = 0;
}
function extend() {
  remember();
  plan.value.floors.push(plan.value.floors[plan.value.floors.length - 1]);
  level.value = plan.value.floors.length - 1;
  const interiors = plan.value.interiors;
  if (interiors?.[level.value - 1])
    interiors[level.value] = cloneInterior(interiors[level.value - 1]);
}
function trim() {
  remember();
  plan.value.floors.pop();
  if (plan.value.interiors) delete plan.value.interiors[plan.value.floors.length];
  level.value = Math.min(level.value, plan.value.floors.length - 1);
}
function locked(i: number) {
  if (i === CORE || props.busy) return true;
  if (level.value === 0 && props.placed && (floor.value[i] === '.' || brush.value === '.'))
    return true;
  return level.value > 0 && plan.value.floors[level.value - 1][i] === '.';
}
let pointer = -1;
let painting = false;
let previousBay = -1;
function paint(i: number) {
  if (locked(i) || floor.value[i] === brush.value) return;
  // Undo a whole stroke, including any upper bays removed with their support.
  if (!painting) remember();
  painting = pointer !== -1;
  lastBay.value = level.value * 25 + i;
  const floors = plan.value.floors;
  const end = brush.value === '.' ? floors.length : level.value + 1;
  for (let h = level.value; h < end; h++) {
    const row = floors[h];
    floors[h] = row.slice(0, i) + brush.value + row.slice(i + 1);
    const interiors = plan.value.interiors;
    if (interiors?.[h]) interiors[h] = adaptInterior(floors[h], interiors[h], i);
  }
}
function endStroke() {
  pointer = -1;
  painting = false;
  previousBay = -1;
}
function start(e: PointerEvent) {
  if (e.button !== 0 || !e.isPrimary) return;
  pointer = e.pointerId;
  captureControlPointer(e);
  stroke(e);
}
function stepTo(i: number) {
  // Corner contacts have no doorway. For diagonal paint, use an existing
  // shared wall or fill one supported corner, consistently in either direction.
  // Erasing must never clear an extra column of rooms.
  const step = Math.abs(i - previousBay);
  if (
    previousBay >= 0 &&
    (step === GRID - 1 || step === GRID + 1) &&
    brush.value !== '.' &&
    floor.value[previousBay] !== '.' &&
    (floor.value[i] !== '.' || !locked(i))
  ) {
    const a = Math.floor(previousBay / GRID) * GRID + (i % GRID);
    const b = Math.floor(i / GRID) * GRID + (previousBay % GRID);
    if (floor.value[a] === '.' && floor.value[b] === '.') {
      const first = Math.min(a, b);
      paint(locked(first) ? Math.max(a, b) : first);
    }
  }
  paint(i);
  previousBay = i;
}
function stroke(e: PointerEvent) {
  if (pointer !== e.pointerId) return;
  const hit = document.elementFromPoint(e.clientX, e.clientY);
  if (!(e.currentTarget as HTMLElement).contains(hit)) {
    previousBay = -1;
    return;
  }
  const bay = hit?.closest<HTMLElement>('[data-bay]');
  if (!bay) return;
  const next = Number(bay.dataset.bay);
  if (next === previousBay) return;
  // Fast swipes can cross several bays between events. Route each sample
  // through paint so the lift, locked bays and whole-stroke undo still apply.
  if (previousBay >= 0) {
    const x = previousBay % GRID,
      y = Math.floor(previousBay / GRID);
    const dx = (next % GRID) - x,
      dy = Math.floor(next / GRID) - y;
    const steps = Math.max(Math.abs(dx), Math.abs(dy));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      stepTo(Math.round(y + t * dy) * GRID + Math.round(x + t * dx));
    }
  }
  stepTo(next);
}
const mass = computed(() =>
  plan.value.floors.flatMap((row, h) =>
    [...row].flatMap((c, i) => {
      const a = i % 5,
        b = Math.floor(i / 5);
      return c === '.'
        ? []
        : [{ key: 25 * h + i, c, h, x: 100 + (a - b) * 16, y: 82 + (a + b) * 8 - h * 12 }];
    })
  )
);
const bounds = computed(() => {
  const xs = mass.value.map((b) => b.x),
    ys = mass.value.map((b) => b.y);
  return [
    Math.min(...xs) - 22,
    Math.min(...ys) - 13,
    Math.max(...xs) - Math.min(...xs) + 44,
    Math.max(...ys) - Math.min(...ys) + 38,
  ].join(' ');
});
function selectLink(link: FloorPlan['link']) {
  if (plan.value.link === link) return;
  remember();
  plan.value.link = link;
}
function label(s: string) {
  return roomNames[s as Room];
}
</script>
<template>
  <Teleport to="body">
    <div class="veil" @pointerdown.stop @click.stop @wheel.stop @keydown.stop="key">
      <section
        ref="dialog"
        class="studio"
        :class="{ expanded: interior }"
        role="dialog"
        aria-modal="true"
        aria-label="Tower floor plan"
      >
        <header>
          <div>
            <small>RESIDENTIAL TOWER &nbsp; / &nbsp; {{ area(plan) }} m²</small>
            <h2>Floor plan</h2>
          </div>
          <div class="tabs">
            <button :aria-pressed="!interior" @click="interior = false; styling = false">Rooms</button>
            <button :aria-pressed="interior" @click="interior = true; styling = false">Interiors</button>
          </div>
          <button
            :disabled="busy"
            class="close"
            @click="emit('cancel')"
            aria-label="Close floor plan"
          >
            ×
          </button>
        </header>
        <div class="toolbar">
          <button
            v-for="(_, i) in plan.floors"
            :key="i"
            :aria-label="'Floor ' + (i + 1)"
            :aria-pressed="level === i"
            @click="level = i; styling = false"
          >
            {{ i + 1 }}
          </button>
          <button
            :disabled="plan.floors.length >= MAX_DECKS"
            aria-label="Add floor"
            title="Copy top floor"
            @click="extend"
          >
            +
          </button>
          <button
            :disabled="plan.floors.length <= 2"
            aria-label="Remove top floor"
            title="Remove top floor"
            @click="trim"
          >
            −
          </button>
          <button
            class="undo"
            aria-label="Undo"
            title="Undo (Ctrl Z)"
            :disabled="!history.length || busy"
            @click="undo()"
          >
            ↶
          </button>
          <button
            class="undo"
            aria-label="Redo"
            title="Redo (Ctrl Shift Z)"
            :disabled="!future.length || busy"
            @click="undo(true)"
          >
            ↷
          </button>
        </div>

        <InteriorDesigner
          v-if="interior"
          :key="level"
          ref="editor"
          :floor="floor"
          :layout="plan.interiors?.[level]"
          :busy="busy || pricingBusy"
          :colors="colors"
          :pricing="pricing"
          @edit="edit"
        />
        <div v-else class="workspace" :class="{ styling }">
          <div v-if="towerPreview" class="model turntable">
            <BlueprintTurntable :blueprint="towerPreview" />
          </div>
          <div v-else class="canvas">
            <div
              class="grid"
              @pointerdown.prevent="start"
              @pointermove="stroke"
              @lostpointercapture="endStroke"
            >
              <button
                v-for="(c, i) in floor.split('')"
                :key="i"
                :data-bay="i"
                :aria-label="'Bay ' + (i + 1) + ' · ' + (c === '.' ? 'Empty' : label(c))"
                :disabled="locked(i)"
                :style="{ '--color': colors[c] }"
                :class="{ empty: c === '.', core: i === CORE, painted: lastBay === level * 25 + i }"
                @click="paint(i)"
              >
                <svg v-if="c !== '.'" viewBox="0 0 24 24"><path :d="symbols[c]" /></svg
                ><span v-else>+</span><b v-if="i === CORE">LIFT</b>
              </button>
            </div>
            <small class="axis"
              >{{ level === 0 ? '▼ STREET ENTRANCE' : 'FLOOR ' + (level + 1) }} &nbsp; · &nbsp; 4 m
              BAYS</small
            >
          </div>
          <div class="options">
            <small v-if="!placed && !styling">PRESETS</small>
            <div class="row" v-if="!placed && !styling">
              <button
                v-for="style in ['Court', 'Wing', 'Spire']"
                :key="style"
                @click="choose(style)"
              >
                {{ style }}
              </button>
            </div>
            <div class="tools" v-if="!styling">
              <button
                v-for="r in ['L', 'B', 'W', 'G', '.'] as const"
                :key="r"
                :aria-pressed="brush === r"
                @click="brush = r"
              >
                <svg :style="{ color: colors[r] }" viewBox="0 0 24 24"><path :d="symbols[r]" /></svg
                >{{ label(r) }}
              </button>
              <button class="rooms-link" @click="interior = true">Furnish →</button>
            </div>
            <small v-if="!styling">CONNECTION</small>
            <div class="row" v-if="!styling">
              <button :aria-pressed="plan.link === 'bridge'" @click="selectLink('bridge')">
                Skybridge</button
              ><button :aria-pressed="plan.link === 'tube'" @click="selectLink('tube')">
                Transport tube
              </button>
            </div>
            <button class="tower-style" :aria-expanded="styling" :disabled="!styling && !!issue" @click="styling = !styling">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M10 3a9 9 0 1 0 3 18c4-1-2-6 4-6 7 0 5-12-7-12Z"/>
                <circle v-for="x in [7,12,17]" :key="x" :cx="x" :cy="x===12?7:10" r="1"/>
              </svg>
              Tower colors <span aria-hidden="true">{{ styling ? '−' : '+' }}</span>
            </button>
            <svg v-if="!styling" class="model" :viewBox="bounds" role="img" aria-label="Tower shape">
              <g
                v-for="part in mass"
                :key="part.key"
                :transform="'translate(' + part.x + ',' + part.y + ')'"
                :fill="colors[part.c]"
                stroke="#152935"
                stroke-width=".75"
                :opacity="part.h > level ? 0.32 : 1"
              >
                <path d="M-16 0 0 8V20L-16 12Z" fill="#3b6171" />
                <path d="M16 0 0 8V20L16 12Z" fill="#66818b" />
                <path
                  d="M-16 0 0-8 16 0 0 8Z"
                  :fill="part.h === level ? colors[part.c] : '#c5d5d6'"
                />
              </g>
            </svg>
            <AssetControls
              v-if="styling"
              :spec="towerSpec"
              :model-value="plan.settings"
              :disabled="busy"
              @update:model-value="restyle"
            />
            <p v-else-if="brush === '.'">
              Erasing a bay also removes the rooms directly above it. Undo restores the entire
              stroke. Keep a path from every room to the lift.
            </p>
            <p v-else>
              Drag to paint 4 m bays. Use Interiors to move partitions and furniture.
              {{
                placed
                  ? 'The foundation is fixed.'
                  : 'The foundation price includes up to six floors.'
              }}
            </p>
          </div>
        </div>
        <div class="completion">
          <FurniturePricing v-if="!placed || remodelId" :site-id="placed ? remodelId : undefined" v-model="pricing" :disabled="busy" @busy="pricingBusy = $event" />
          <div class="info" :class="{ alert: issue || error }" role="status">
            {{
              issue ||
              error ||
              (placed && !Object.keys(price).length
                ? 'Four berths · No additional materials'
                : Object.entries(price)
                    .map(([k, v]) => (placed ? stock.count(k) + ' / ' : '') + v + ' ' + k)
                    .join('  ·  '))
            }}
          </div>
          <footer>
            <button v-if="!placed" :disabled="busy" @click="useClassic">
              Use classic tower</button
            ><button :disabled="busy || pricingBusy || !!issue || (placed && !stock.canFund(price))" class="save" @click="applyPlan">
              {{ placed ? 'Save rooms' : 'Use floor plan' }} →
            </button>
          </footer>
        </div>
      </section>
    </div>
  </Teleport>
</template>
<style scoped>
.veil {
  position: fixed;
  inset: 0;
  z-index: 6000;
  display: grid;
  place-items: center;
  background: #030c14b8;
  backdrop-filter: blur(5px);
  color: #edf4f6;
  font: 14px/1.4 system-ui;
  pointer-events: auto;
}
.studio {
  background: linear-gradient(148deg, #142c3b, #0b1a26 70%);
  width: min(716px, 96vw);
  max-height: 95dvh;
  box-sizing: border-box;
  overflow: auto;
  overscroll-behavior: contain;
  border: 1px solid #526774;
  border-radius: 17px;
  padding: 20px 24px;
  box-shadow: 0 20px 100px #0007;
}
h2,
p {
  margin: 0;
}
h2 {
  font: 550 24px/1.35 system-ui;
  letter-spacing: -0.65px;
}
small {
  font:
    11px/1.5 ui-monospace,
    monospace;
  letter-spacing: 0.09em;
  color: #83d6df;
}
header,
footer,
.row,
.toolbar {
  display: flex;
  gap: 5px;
  align-items: center;
}
header {
  justify-content: space-between;
  padding-bottom: 14px;
}
button {
  font: 500 13px system-ui;
  color: #deeaec;
  background: #1d3544;
  border: 1px solid #365462;
  border-radius: 7px;
  padding: 8px;
  cursor: pointer;
  min-height: 36px;
}
button:hover:enabled,
button[aria-pressed='true'] {
  border-color: #87e1ed;
  background: #234e5a;
  color: white;
}
button:disabled {
  opacity: 0.42;
  cursor: default;
}
.close {
  font-size: 21px;
  padding: 0 11px;
}
.workspace {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
  gap: 18px;
}
.grid {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 3px;
  touch-action: none;
  background: #091723;
  padding: 6px;
  border-radius: 9px;
  border: 1px solid #38515d;
  margin: 10px 0;
}
.grid button {
  aspect-ratio: 1;
  min-height: 0;
  min-width: 0;
  display: grid;
  place-items: center;
  padding: 0;
  color: var(--color);
  border-color: color-mix(in srgb, var(--color) 52%, transparent);
  background: color-mix(in srgb, var(--color) 21%, #091622);
}
.grid button:disabled:not(.empty) {
  opacity: 1;
}
.grid button:enabled:hover {
  border-color: #fff;
  background: #3c5e69;
}
.core {
  box-shadow: inset 0 0 0 3px #28373d;
}
.grid span {
  font-size: 18px;
}
.axis {
  display: block;
  text-align: center;
}
svg:not(.model) {
  width: 20px;
  height: 20px;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linejoin: round;
  stroke-linecap: round;
  fill: none;
  pointer-events: none;
}
.row button,
.toolbar button {
  flex: 1;
}
.tools {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 5px;
}
.tools button {
  display: flex;
  gap: 7px;
  align-items: center;
}
.options {
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.model {
  display: block;
  width: 100%;
  height: 149px;
  background: radial-gradient(ellipse, #203846, transparent 73%);
}
p,
.info {
  font-size: 13px;
  color: #b2c7d3;
}
.info {
  padding: 11px 0;
  border-top: 1px solid #39505b;
  margin-top: 14px;
}
.alert {
  color: #ffb879;
}
.save {
  background: #83dee3;
  color: #0a1d28;
  font-weight: 700;
  margin-left: auto;
  padding-inline: 19px;
}
@media (max-width: 580px) {
  .workspace {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .studio {
    padding: 12px;
  }
  .model {
    display: none;
  }
  .grid {
    max-width: 260px;
    margin: 6px auto;
  }
  .tools {
    grid-template-columns: repeat(3, 1fr);
  }
  .tools button {
    font-size: 12px;
    padding: 5px;
  }
  .toolbar {
    justify-content: center;
  }
  .toolbar button {
    max-width: 45px;
  }
  .info {
    margin-top: 6px;
  }
  .row button {
    min-height: 32px;
  }
  .options {
    gap: 6px;
  }
}
@media (max-height: 600px) and (min-width: 581px) {
  .model {
    display: none;
  }
  .studio {
    max-height: 100dvh;
    padding: 8px 15px;
  }
  .grid {
    max-width: 200px;
    margin: 4px auto;
  }
  .workspace {
    grid-template-columns: 1fr 1.4fr;
  }
  .options {
    gap: 5px;
  }
  .tools {
    grid-template-columns: repeat(3, 1fr);
  }
  header {
    padding-bottom: 5px;
  }
  .info {
    margin-top: 4px;
    padding: 5px 0;
  }
}
.grid button.painted {
  box-shadow: inset 0 0 0 2px #f8ffff;
}
.grid .core {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 0;
}
.core b {
  font:
    9px/1.1 ui-monospace,
    monospace;
  color: white;
}
.options small {
  margin-bottom: -5px;
}
@media (max-width: 580px), (max-height: 600px) {
  .options small {
    font-size: 10px;
    margin-bottom: -4px;
  }
  .options {
    gap: 5px;
  }
}

.studio.expanded {
  width: min(890px, 96vw);
}
.tabs {
  display: flex;
  gap: 4px;
  background: #091723;
  padding: 4px;
  border-radius: 10px;
}
.tabs button {
  min-width: 88px;
}
.toolbar {
  margin-bottom: 10px;
  gap: 6px;
}
.toolbar button {
  flex: 0 1 45px;
  font-variant-numeric: tabular-nums;
}
.toolbar button.undo {
  font-size: 18px;
  padding: 3px;
}
.toolbar button.undo[aria-label='Undo'] {
  margin-left: auto;
}
.grid {
  margin-top: 0;
}
.tower-style {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
}
.tower-style span {
  margin-left: auto;
  font-size: 18px;
}
.styling {
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
  align-items: center;
}
.styling .turntable {
  display: block;
  height: clamp(180px, 41dvh, 334px);
}
.styling .options {
  width: 100%;
}
@media (max-width: 580px) {
  .styling .turntable {
    height: 24dvh;
  }
}
.tools .rooms-link {
  color: #84e6ee;
}
@media (max-width: 590px) {
  .tabs button {
    min-width: 0;
    padding: 5px 7px;
    font-size: 12px;
  }
  .toolbar {
    gap: 4px;
  }
  .toolbar button {
    padding: 3px 4px;
  }
  .studio header {
    padding-bottom: 7px;
  }
  h2 {
    font-size: 18px;
  }
  header small {
    display: none;
  }
  header .close {
    padding: 3px 9px;
  }
}
@media (max-height: 690px) {
  .studio {
    padding: 10px 14px;
  }
  .info {
    margin-top: 7px;
    padding: 7px 0;
  }
  header {
    padding-bottom: 5px;
  }
}

.completion {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  border-top: 1px solid #39505b;
  margin-top: 13px;
  padding-top: 12px;
}
.completion .furniture-pricing { flex: 1 1 100%; }
.completion .info {
  margin: 0;
  padding: 0;
  border: none;
  flex: 1;
}
footer {
  gap: 8px;
  margin-left: auto;
}
@media (max-width: 590px) {
  .completion {
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 7px;
    padding-top: 6px;
  }
  .completion .info {
    font-size: 11px;
  }
  .completion footer button {
    font-size: 12px;
    padding: 7px;
  }
  .completion:has(footer button + button) .info {
    flex-basis: 100%;
  }
  .completion:has(footer button + button) footer {
    width: 100%;
  }
  .studio.expanded {
    padding: 10px;
    max-height: 99dvh;
  }
}
@media (max-height: 760px) {
  .studio {
    padding: 11px 15px;
    max-height: 99dvh;
  }
  .completion {
    margin-top: 7px;
    padding-top: 7px;
  }
  header {
    padding-bottom: 7px;
  }
}
@media (max-height: 540px) and (min-width: 591px) {
  .expanded {
    position: relative;
  }
  .expanded header div:first-child {
    display: none;
  }
  .expanded .toolbar {
    position: absolute;
    left: 210px;
    right: 65px;
    top: 15px;
  }
  .tabs button {
    min-width: 0;
  }
  .expanded .tabs {
    width: 165px;
  }
  .expanded .tabs button {
    flex: 1;
  }
  .completion .info {
    font-size: 11px;
  }
  .completion footer button {
    font-size: 12px;
    padding: 7px;
  }
}
</style>

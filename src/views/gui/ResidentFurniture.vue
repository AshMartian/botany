<script setup lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue';
import { Vector3, type Scene, type TransformNode } from '@babylonjs/core';
import {
  bounds,
  furniture,
  type Furnishing,
  type Item,
  type Position,
} from '@/models/building/InteriorLayout';
import {
  domeChoices,
  domeFloorY,
  domeScale,
  domeSlots,
  domeSnap,
} from '@/models/building/DomeFurniture';
import { floorY } from '@/models/building/FloorPlan';
import { createFurnishing } from '@/models/building/ModularTower';
import type { ConstructionView } from '@/services/ConstructionView';
import { editFurnishing, furnishingAt, localDeckPoint } from '@/services/FurniturePlacement';
import { fabLabel } from '@/models/building/ResidentFabs';
import { useBuildingStore } from '@/stores/buildingStore';
import ResidentFabCost from './ResidentFabCost.vue';
import AssetControls from './AssetControls.vue';
import BlueprintTurntable from './BlueprintTurntable.vue';
import { furnitureSpec } from '@/models/building/FurnitureSettings';
import type { AssetSettings } from '@/models/building/AssetSettings';
import CatalogCard from './CatalogCard.vue';
import type { CatalogDrag } from './CatalogDrag';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{
  id: string;
  dome: boolean;
  deck?: number;
  busy: boolean;
  items: Item[];
  issue: (items: Item[]) => string;
  surface: HTMLElement;
  view: ConstructionView;
  revision: number;
}>();
const emit = defineEmits<{ save: [items: Item[]] }>();
const pricing = computed(() => useBuildingStore().placedBuildings.find((site) => site.id === props.id)?.fabPricing);
const tools = ref<HTMLElement>();
const catalog = ref<HTMLElement>();
let catalogTop: number | undefined;
const kinds: readonly Furnishing[] = props.dome
  ? domeChoices
  : (Object.keys(furniture) as Furnishing[]);
const cards = kinds.map((kind) => ({
  kind,
  label: furniture[kind].label,
  model: (scene: Scene) => createFurnishing(scene, kind),
}));
const scale = props.dome ? domeScale : 1;
const height = computed(() => (props.dome ? domeFloorY : (props.deck ?? floorY(0))));
const kind = ref<Furnishing>(),
  turn = ref(0),
  index = ref(-1),
  spot = ref<Position>();
const root = () => toRaw(window.scene)?.getTransformNodeByName('placed_' + props.id + '_root');
const settings = ref<AssetSettings>();
const finishId = computed(() => kind.value + '-' + JSON.stringify(settings.value ?? {}));
const previewModel = computed(() => {
  const asset = kind.value,
    choices = settings.value;
  return asset ? (scene: Scene) => createFurnishing(scene, asset, undefined, choices) : undefined;
});
const draft = computed<Item | undefined>(() =>
  kind.value && spot.value
    ? {
        kind: kind.value,
        turn: turn.value,
        ...spot.value,
        ...(settings.value ? { settings: { ...settings.value } } : {}),
      }
    : undefined
);
const trial = computed(() => {
  if (!draft.value) return;
  const next = editFurnishing(props.items, index.value, draft.value);
  return { next, error: props.issue(next) };
});
const moving = computed(() => index.value >= 0);
const unchanged = computed(() => {
  const old = props.items[index.value],
    item = draft.value;
  return (
    old &&
    item &&
    old.turn === item.turn &&
    old.x === item.x &&
    old.z === item.z &&
    JSON.stringify(old.settings) === JSON.stringify(item.settings)
  );
});
let ghost: TransformNode | undefined;
function hide() {
  ghost?.dispose();
  ghost = undefined;
}
watch([draft, kind], ([item]) => {
  const parent = root();
  if (!item || !parent) {
    hide();
    return;
  }
  if (!ghost || ghost.metadata.finishId !== finishId.value || ghost.isDisposed()) {
    hide();
    ghost = createFurnishing(parent.getScene(), item.kind, 'furniture-preview', item.settings);
    ghost.metadata = { finishId: finishId.value };
    ghost.parent = parent;
    ghost.scaling.setAll(scale);
    for (const mesh of ghost.getChildMeshes()) {
      mesh.metadata = { preview: true };
      mesh.isPickable = false;
      mesh.checkCollisions = false;
      mesh.visibility = 0.82;
    }
  }
  ghost.position.set(item.x, height.value + 0.055, item.z);
  ghost.rotation.y = (item.turn * Math.PI) / 2;
});
function project(x: number, z: number) {
  const building = root();
  if (!building) return;
  const p = Vector3.TransformCoordinates(
    new Vector3(x, height.value + 0.05, z),
    building.computeWorldMatrix()
  );
  return props.view.screenPoint(p, 0, p.y);
}
const marks = computed(() => {
  props.revision;
  const at = (p: Position) => project(p.x, p.z);
  const dots = props.dome
    ? domeSlots.flatMap((p) => {
        const v = at(p);
        return v && furnishingAt(props.items, p, scale) < 0 ? [v] : [];
      })
    : [];
  const placed = props.items.map(at);
  const item = draft.value;
  if (!item) return { dots, placed };
  const { w, d } = bounds(item);
  const polygon = [
    [-1, -1],
    [-1, 1],
    [1, 1],
    [1, -1],
  ]
    .map(([a, b]) => {
      const p = project(item.x + (a * w * scale) / 2, item.z + (b * d * scale) / 2);
      return p ? p.x + ',' + p.y : '';
    })
    .join(' ');
  return { dots, placed, polygon, center: at(item) };
});
let pressing: { id: number; x: number; y: number; selecting: boolean } | undefined;
let dragging = false;
// A small screen can scroll the actions off the top of the catalog. Reveal
// them when selecting a piece, without shifting a card under a drag.
watch(
  [kind, index],
  () => {
    if (kind.value && !dragging) tools.value?.scrollIntoView?.({ block: 'nearest' });
  },
  { flush: 'post' }
);
function cancel() {
  const active = !!kind.value;
  pressing = undefined;
  dragging = false;
  kind.value = undefined;
  settings.value = undefined;
  index.value = -1;
  turn.value = 0;
  spot.value = undefined;
  hide();
  // Removing the tools changes the height above the cards. Restore the same
  // visible row after the layout settles, including on browsers without scroll anchoring.
  const top = catalogTop;
  catalogTop = undefined;
  if (top !== undefined)
    void nextTick(() => {
      const grid = catalog.value;
      if (!grid || kind.value) return;
      grid.closest('footer')?.scrollBy(0, grid.getBoundingClientRect().top - top);
    });
  return active;
}
defineExpose({ cancel });
function select(which: Furnishing, existing = -1) {
  if (props.busy) return;
  if (!moving.value) catalogTop = catalog.value?.getBoundingClientRect().top;
  const previous = props.items[existing];
  if (previous || which !== kind.value || moving.value)
    settings.value = previous?.settings ? { ...previous.settings } : undefined;
  index.value = existing;
  spot.value = previous ? { x: previous.x, z: previous.z } : undefined;
  turn.value = previous?.turn ?? (kind.value === which ? turn.value : 0);
  kind.value = which;
}
function save() {
  if (props.busy || !trial.value || trial.value.error || unchanged.value) return;
  const next = trial.value.next;
  cancel();
  emit('save', next);
}
function remove() {
  if (!moving.value || props.busy) return;
  const next = editFurnishing(props.items, index.value);
  cancel();
  emit('save', next);
}
function location(x: number, y: number) {
  const parent = root();
  if (!parent || !props.surface.contains(document.elementFromPoint(x, y))) return;
  return localDeckPoint(props.view, parent, height.value, x, y);
}
function aim(p?: Position) {
  if (!p || !kind.value || Math.hypot(p.x, p.z) > (props.dome ? 3.1 : 15)) {
    spot.value = undefined;
    return;
  }
  const { x, z } = props.dome
    ? domeSnap(p)
    : { x: Math.round(p.x * 4) / 4, z: Math.round(p.z * 4) / 4 };
  if (spot.value?.x !== x || spot.value.z !== z) spot.value = { x, z };
}
function carry(which: Furnishing, e: CatalogDrag) {
  if (props.busy) return;
  if (e.phase === 'cancel') {
    cancel();
    return;
  }
  if (!dragging) {
    if (e.phase === 'drop') return;
    select(which);
    dragging = true;
  }
  aim(location(e.x, e.y));
  if (e.phase === 'drop') {
    dragging = false;
    if (!spot.value) cancel();
    else save();
  }
}
function press(e: PointerEvent) {
  if (e.button !== 0 || e.shiftKey || e.isPrimary === false || props.busy || dragging) return;
  const p = location(e.clientX, e.clientY);
  if (!p) return;
  const selecting = !kind.value;
  if (selecting) {
    const i = furnishingAt(props.items, p, scale);
    if (i < 0) return;
    select(props.items[i].kind, i);
  } else aim(p);
  e.stopPropagation();
  e.preventDefault();
  pressing = { id: e.pointerId, x: e.clientX, y: e.clientY, selecting };
  captureControlPointer(e, props.surface);
}
function move(e: PointerEvent) {
  if (
    !kind.value ||
    dragging ||
    e.shiftKey ||
    e.buttons > 1 ||
    (!pressing && (moving.value || e.buttons))
  )
    return;
  if (
    pressing &&
    (e.pointerId !== pressing.id ||
      (pressing.selecting && Math.hypot(e.clientX - pressing.x, e.clientY - pressing.y) < 5))
  )
    return;
  if (pressing) pressing.selecting = false;
  aim(location(e.clientX, e.clientY));
}
function release(e: PointerEvent) {
  if (!pressing || pressing.id !== e.pointerId) return;
  const { selecting } = pressing;
  pressing = undefined;
  if (e.type !== 'pointerup') {
    cancel();
    return;
  }
  if (selecting) return;
  aim(location(e.clientX, e.clientY));
  if (spot.value) save();
  else cancel();
}
onMounted(() => {
  const s = props.surface;
  s.addEventListener('pointerdown', press, true);
  s.addEventListener('pointermove', move, true);
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
    s.addEventListener(name, release, true);
});
onBeforeUnmount(() => {
  cancel();
  const s = props.surface;
  s.removeEventListener('pointerdown', press, true);
  s.removeEventListener('pointermove', move, true);
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
    s.removeEventListener(name, release, true);
});
</script>
<template>
  <Teleport :to="surface">
    <div class="guides" data-testid="furniture-guide" :class="{ invalid: trial?.error }">
      <svg aria-hidden="true">
        <g
          v-for="(p, i) of marks.dots"
          :key="'dot' + i"
          :transform="'translate(' + p.x + ' ' + p.y + ')'"
        >
          <circle r="13" stroke-dasharray="3 3" fill="#0c2738cc" stroke="#90ffde" />
          <path d="M-5 0h10M0 -5v10" stroke="#90ffde" stroke-width="1.8" />
        </g>
        <template v-for="(p, i) in marks.placed" :key="i">
          <circle v-if="p" :cx="p.x" :cy="p.y" r="4" fill="#99ebff" stroke="#102832" />
        </template>
        <polygon
          v-if="marks.polygon"
          :points="marks.polygon"
          stroke="currentColor"
          stroke-width="2.5"
          fill="currentColor"
          fill-opacity=".18"
        />
      </svg>
      <span
        v-if="marks.center && trial"
        :style="{ left: marks.center.x + 'px', top: marks.center.y + 'px' }"
        ><WorldBuildIcon :name="trial.error ? 'warning' : 'ready'" />{{
          trial.error || (kind && furniture[kind].label)
        }}</span
      >
    </div>
  </Teleport>
  <div class="tools" ref="tools" v-if="kind">
    <div class="sample"><BlueprintTurntable :preview-id="finishId" :model="previewModel" /></div>
    <strong>{{ furniture[kind].label }}</strong>
    <button
      type="button"
      aria-label="Rotate furniture"
      title="Rotate 90°"
      @click="turn = (turn + 1) % 4"
    >
      <WorldBuildIcon name="rotate" />
    </button>
    <button
      v-if="moving"
      type="button"
      aria-label="Remove furniture"
      title="Remove"
      @click="remove"
    >
      <WorldBuildIcon name="remove" />
    </button>
    <button
      v-if="moving"
      type="button"
      :disabled="unchanged || !trial || !!trial.error"
      aria-label="Apply furniture changes"
      title="Apply"
      @click="save"
    >
      <WorldBuildIcon name="save" />
    </button>
    <button type="button" aria-label="Cancel furniture placement" title="Cancel" @click="cancel">
      <WorldBuildIcon name="cancel" />
    </button>
  </div>
  <span class="hint" :class="{ invalid: trial?.error }">{{
    trial?.error ||
    (moving
      ? 'Tap a new spot or rotate'
      : kind
        ? dome
          ? 'Tap a marked spot'
          : 'Tap the floor to place'
        : 'Drag onto the floor or tap a piece to move')
  }}</span>
  <ResidentFabCost v-if="kind && !moving" :kind="kind" :site-id="id" />
  <AssetControls v-if="kind" v-model="settings" :spec="furnitureSpec[kind]" :disabled="busy" />
  <div v-show="!moving" ref="catalog" class="catalog" data-testid="furniture-catalog">
    <CatalogCard
      v-for="card in cards"
      :key="card.kind"
      :data-furnishing="card.kind"
      :model="card.model"
      :aria-label="card.label"
      :title="fabLabel(card.kind, pricing)"
      :preview-id="'furnishing-' + card.kind"
      :disabled="busy"
      :aria-pressed="kind === card.kind && !moving"
      @carry="carry(card.kind, $event)"
      @click="select(card.kind)"
      ><strong>{{ card.label }}</strong></CatalogCard
    >
  </div>
</template>
<style scoped>
.guides,
.guides svg:not(.build-icon) {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  overflow: hidden;
  color: #72ffca;
}
.guides.invalid,
.guides.invalid svg:not(.build-icon),
.hint.invalid {
  color: #ffaf88;
}
.guides span {
  display: flex;
  align-items: center;
  gap: 4px;
  position: absolute;
  transform: translate(-50%, calc(-100% - 36px));
  background: #092133f5;
  border-radius: 6px;
  padding: 4px 8px;
  font-size: 13px;
  max-width: 200px;
  border: 1px solid currentColor;
}
.catalog {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(104px, 100%), 1fr));
  gap: 7px;
}
.catalog .catalog-card {
  display: flex;
  flex-direction: column;
  padding: 0;
  min-width: 0;
  gap: 0;
  overflow: hidden;
  font-size: 13px;
  color: #dff7ff;
  background: #102f42;
  border: 1px solid #30566c;
  border-radius: 9px;
}
.catalog .catalog-card[aria-pressed='true'],
.catalog .catalog-card:hover {
  border-color: #9cebd8;
  background: #164559;
}
.catalog strong {
  padding: 7px 2px;
  overflow-wrap: anywhere;
}
.tools {
  scroll-margin-block-start: 58px;
  display: flex;
  gap: 4px;
  align-items: center;
  flex-wrap: wrap;
}
.sample {
  width: 52px;
  height: 52px;
  flex-shrink: 0;
}
.tools strong {
  margin-right: auto;
}
.tools button[aria-label] {
  min-width: 44px;
  min-height: 44px;
  padding-inline: 6px;
  display: grid;
  place-items: center;
}
.hint {
  font-size: 13px;
  color: #b9d8e9;
}
</style>

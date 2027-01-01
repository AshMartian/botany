<script setup lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import { computed, ref } from 'vue';
import { BAY, CORE, cell, roomNames } from '@/models/building/FloorPlan';
import {
  bayAt,
  blockedBays,
  cloneInterior,
  firstInterior,
  furniture,
  kits,
  layoutIssue,
  partitions,
  roomKit,
  wallFrom,
  type Interior,
  type Furnishing,
  type Position,
  type Kit,
  type Wall,
} from '@/models/building/InteriorLayout';
import AssetControls from './AssetControls.vue';
import { fabCosts, type FabPricing } from '@/models/building/ResidentFabs';
import { furnitureSpec } from '@/models/building/FurnitureSettings';
import type { AssetSettings } from '@/models/building/AssetSettings';
import PlanFurnishing from './PlanFurnishing.vue';
const props = defineProps<{
  floor: string;
  layout?: Interior;
  busy: boolean;
  colors: Record<string, string>;
  pricing?: FabPricing;
}>();
const emit = defineEmits<{ edit: [layout: Interior, bay?: number, room?: Kit] }>();
type Tool = 'move' | 'wall' | 'door' | 'erase' | 'item' | 'kit';
type Pick = { type: 'item' | 'wall'; index: number };
const tools = {
  move: {
    name: 'Move',
    icon: 'M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4m12-8 4 4-4 4',
  },
  wall: { name: 'Wall', icon: 'M4 19V6l15-3v13L4 19ZM8 18V5m8-1v13M4 22l16-3' },
  door: { name: 'Door', icon: 'M3 21V3h18v18M6 21V6h12v15M12 6v15M9 13v2m6-2v2' },
  erase: { name: 'Erase', icon: 'M4 13 14 3l7 7-10 10H8l-5-5Zm5-5 7 7m-5 5h10' },
};
const tool = ref<Tool>('move'),
  selected = ref<Pick>(),
  tab = ref<'objects' | 'kits'>('objects');
const kind = ref<Furnishing>('sofa'),
  turn = ref(0),
  kit = ref<Kit | 'empty'>('L');
const svg = ref<SVGSVGElement>(),
  hover = ref<Position>(),
  anchor = ref<Position>(),
  notice = ref('');
const drag = ref<{
  pointer: number;
  start: Position;
  picked?: Pick;
  edge?: string;
  completing: boolean;
}>();
const fixed = computed(() => partitions(props.floor).fixed);
const layout = computed(() => props.layout ?? firstInterior(props.floor));
const bays = computed(() =>
  [...props.floor].flatMap((room, i) => (room === '.' ? [] : [{ ...cell(i), room, i }]))
);
const board = computed(() => {
  // Keep a square drawing surface even for a long, narrow plan. Refit every level.
  const xs = bays.value.map((b) => b.x),
    zs = bays.value.map((b) => b.z);
  const w = Math.max(...xs) - Math.min(...xs),
    d = Math.max(...zs) - Math.min(...zs);
  const size = Math.max(w, d) + BAY + 1.65;
  return [Math.min(...xs) + (w - size) / 2, Math.min(...zs) + (d - size) / 2, size, size].join(' ');
});
const spot = (p: Position) => 'translate(' + p.x + ' ' + p.z + ')';
const orient = (w: Wall) => spot(w) + ' rotate(' + (w.axis === 'x' ? 0 : 90) + ')';
const snap = (p: Position, n = 1) => ({ x: Math.round(p.x * n) / n, z: Math.round(p.z * n) / n });
const selectedWall = computed(() =>
  selected.value?.type === 'wall' ? layout.value.walls[selected.value.index] : undefined
);
const selectedItem = computed(() =>
  selected.value?.type === 'item' ? layout.value.items[selected.value.index] : undefined
);
const activeBay = computed(() => (hover.value ? bayAt(hover.value) : -1));
const removeAt = (draft: Interior, pick: Pick) => {
  if (pick.type === 'item') draft.items.splice(pick.index, 1);
  else draft.walls.splice(pick.index, 1);
};
type Proposal = { draft: Interior; pick?: Pick; failure: string; bay?: number; room?: Kit };
function change(next: Tool) {
  tool.value = next;
  drag.value = undefined;
  hover.value = undefined;
  anchor.value = undefined;
  selected.value = undefined;
  notice.value = '';
}
function apply(proposal: Proposal) {
  if (props.busy) return;
  notice.value = proposal.failure;
  if (proposal.failure) return;
  emit('edit', proposal.draft, proposal.bay, proposal.room);
  selected.value = proposal.pick;
}
function propose(draft: Interior, pick?: Pick): Proposal {
  return { draft, pick, failure: layoutIssue(props.floor, draft) };
}
const preview = computed<Proposal | undefined>(() => {
  const p = hover.value;
  if (!p) return undefined;
  const draft = cloneInterior(layout.value);
  if (tool.value === 'kit') {
    const bay = activeBay.value;
    const replacement = roomKit(props.floor, layout.value, bay, kit.value);
    if (!replacement)
      return { draft, failure: 'Choose a clear room with space beside a solid wall.' };
    return { ...propose(replacement), bay, room: kit.value === 'empty' ? undefined : kit.value };
  }
  if (tool.value === 'item') {
    const index = draft.items.push({ ...snap(p, 4), kind: kind.value, turn: turn.value }) - 1;
    return propose(draft, { type: 'item', index });
  }
  if (tool.value === 'wall' && anchor.value) {
    const wall = wallFrom(anchor.value, snap(p));
    if (!wall.length) return undefined;
    const index = draft.walls.push(wall) - 1;
    return propose(draft, { type: 'wall', index });
  }
  const moving = drag.value;
  if (tool.value === 'move' && moving?.picked) {
    const pick = moving.picked;
    const delta = snap(
      { x: p.x - moving.start.x, z: p.z - moving.start.z },
      pick.type === 'wall' ? 1 : 4
    );
    if (!delta.x && !delta.z) return undefined;
    if (moving.edge && pick.type === 'wall') {
      const wall = draft.walls[pick.index];
      const offset = delta[wall.axis];
      if (!offset) return undefined;
      if (moving.edge === 'start') {
        const shift = Math.min(offset, wall.length - 1);
        wall[wall.axis] += shift;
        wall.length -= shift;
        if (wall.door !== undefined) wall.door -= shift;
      } else wall.length = Math.max(1, wall.length + offset);
    } else {
      const object = pick.type === 'wall' ? draft.walls[pick.index] : draft.items[pick.index];
      object.x += delta.x;
      object.z += delta.z;
    }
    return propose(draft, pick);
  }
  return undefined;
});
const scene = computed(() => preview.value?.draft ?? layout.value);
const blocked = computed(() =>
  preview.value?.failure ? new Set<number>() : blockedBays(props.floor, scene.value)
);
const marker = computed(() => preview.value?.pick ?? selected.value);
const highlight = computed(() => (preview.value?.failure ? '#ff946e' : '#7aefef'));
const focusTitle = computed(() => {
  if (selectedItem.value) return furniture[selectedItem.value.kind].label;
  if (selectedWall.value && selected.value) {
    const wall = scene.value.walls[selected.value.index];
    return wall.length + ' m ' + (wall.door ? 'wall + door' : 'wall');
  }
  if (tool.value === 'item') return furniture[kind.value].label;
  if (tool.value === 'wall' && anchor.value)
    return (preview.value?.draft.walls.at(-1)?.length ?? 0) + ' m';
  return '';
});
function price(parts: Furnishing[]) {
  const costs: Record<string, number> = {};
  const recipes = fabCosts(props.pricing);
  for (const part of parts) for (const [name, quantity] of Object.entries(recipes[part]))
    costs[name] = (costs[name] ?? 0) + quantity;
  return 'New pieces before reuse: ' + Object.entries(costs).map(([name, quantity]) => quantity + ' ' + name).join(' · ');
}
const tip = computed(() => {
  if (blocked.value.size) return 'Open a door or move furniture to reach the striped area.';
  const touch = window.matchMedia?.('(pointer: coarse)').matches;
  if (tool.value === 'item')
    return (
      price([kind.value]) +
      (touch ? ' · Tap to place. Use Rotate to turn.' : ' · Tap to place. R rotates.')
    );
  if (tool.value === 'kit')
    return kit.value === 'empty'
      ? 'Tap a bay to clear its furnishings.'
      : price(kits[kit.value]) + ' · Tap to replace a bay.';
  if (tool.value === 'wall')
    return anchor.value
      ? 'Tap the end point or release to finish.'
      : 'Drag a straight wall or tap two grid points.';
  if (tool.value === 'door') return 'Tap a wall at least 4 m long to add or remove a sliding door.';
  if (tool.value === 'erase')
    return 'Tap a wall or object to remove it. Lift and outer walls stay fixed.';
  if (selectedWall.value) return 'Drag the wall to move it, or pull either end to resize.';
  if (selected.value)
    return touch
      ? 'Drag to move. Furniture snaps every 25 cm.'
      : 'Drag to move. Use arrow keys for fine adjustments.';
  return 'Drag a wall or object to move it. Amber openings stay clear for transit.';
});
function locate(e: PointerEvent) {
  const matrix = svg.value?.getScreenCTM();
  if (!matrix) return;
  const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
  return { x: point.x, z: point.y };
}
function hit(e: PointerEvent): Pick | undefined {
  const target = (e.target as Element).closest<SVGElement>('[data-item],[data-wall]');
  if (!target) return;
  if (target.dataset.item !== undefined) return { type: 'item', index: +target.dataset.item };
  return { type: 'wall', index: Number(target.dataset.wall) };
}
function door(index: number, local?: Position) {
  const draft = cloneInterior(layout.value);
  const w = draft.walls[index];
  if (w.door !== undefined) delete w.door;
  else
    w.door = Math.max(
      2,
      Math.min(w.length - 2, Math.round(local ? local[w.axis] - w[w.axis] : w.length / 2))
    );
  apply(propose(draft, { type: 'wall', index }));
}
function remove(pick = selected.value) {
  if (!pick) return;
  const draft = cloneInterior(layout.value);
  removeAt(draft, pick);
  apply(propose(draft));
}
function restyle(settings?: AssetSettings) {
  if (selected.value?.type !== 'item') return;
  const draft = cloneInterior(layout.value);
  const item = draft.items[selected.value.index];
  if (JSON.stringify(item.settings) === JSON.stringify(settings)) return;
  if (settings) item.settings = settings;
  else delete item.settings;
  apply(propose(draft, selected.value));
}
function rotate() {
  if (tool.value === 'item') turn.value = (turn.value + 3) % 4;
  else if (selected.value?.type === 'item') {
    const draft = cloneInterior(layout.value),
      item = draft.items[selected.value.index];
    item.turn = (item.turn + 3) % 4;
    apply(propose(draft, selected.value));
  }
}
function key(e: KeyboardEvent) {
  if (props.busy || e.ctrlKey || e.metaKey || e.altKey) return;
  if (drag.value) return;
  if (e.code === 'KeyR') rotate();
  else if (e.key === 'Delete' || e.key === 'Backspace') remove();
  else if (e.key.startsWith('Arrow') && selected.value) {
    const draft = cloneInterior(layout.value);
    const item = selected.value.type === 'item';
    const obj = item ? draft.items[selected.value.index] : draft.walls[selected.value.index];
    const length = item ? 0.25 : 1;
    if (e.key === 'ArrowRight') obj.x += length;
    if (e.key === 'ArrowLeft') obj.x -= length;
    if (e.key === 'ArrowDown') obj.z += length;
    if (e.key === 'ArrowUp') obj.z -= length;
    apply(propose(draft, selected.value));
  } else return;
  e.preventDefault();
}
defineExpose({ key, reset: () => change('move') });
function down(e: PointerEvent) {
  if (props.busy || drag.value || e.button !== 0 || !e.isPrimary) return;
  const p = locate(e);
  if (!p) return;
  svg.value?.focus({ preventScroll: true });
  const picked = hit(e);
  notice.value = '';
  if (tool.value === 'door') {
    if (picked?.type === 'wall') door(picked.index, p);
    else notice.value = 'Choose an editable partition.';
    return;
  }
  if (tool.value === 'erase') {
    if (picked) remove(picked);
    else notice.value = 'Choose an editable partition or furnishing.';
    return;
  }
  const completing = !!anchor.value;
  if (tool.value === 'move') selected.value = picked;
  if (tool.value === 'wall') anchor.value ??= snap(p);
  hover.value = p;
  drag.value = {
    pointer: e.pointerId,
    start: p,
    picked,
    completing,
    edge: (e.target as SVGElement).dataset.edge,
  };
  captureControlPointer(e, svg.value);
}
function move(e: PointerEvent) {
  if (drag.value && drag.value.pointer !== e.pointerId) return;
  if (!drag.value && tool.value === 'move') return;
  hover.value = locate(e);
  if (!drag.value) notice.value = '';
}
function up(e: PointerEvent) {
  const stroke = drag.value;
  if (stroke?.pointer !== e.pointerId) return;
  hover.value = locate(e);
  const edit = preview.value;
  if (edit) {
    apply(edit);
    if (!edit.failure && (tool.value === 'kit' || tool.value === 'item')) tool.value = 'move';
    anchor.value = undefined;
  } else if (stroke.completing) anchor.value = undefined;
  drag.value = undefined;
  hover.value = undefined;
}
function clear(which: 'walls' | 'items') {
  change('move');
  const draft = cloneInterior(layout.value);
  draft[which] = [];
  apply(propose(draft));
}
</script>
<template>
  <div class="inside">
    <div class="drawing">
      <div class="toolstrip">
        <button v-for="(t, k) in tools" :key="k" :aria-pressed="tool === k" @click="change(k)">
          <svg viewBox="0 0 24 24"><path :d="t.icon" /></svg>{{ t.name }}
        </button>
      </div>
      <svg
        class="board"
        ref="svg"
        :viewBox="board"
        tabindex="0"
        role="application"
        aria-label="Overhead interior plan"
        data-testid="interior-plan"
        :class="{ draw: tool !== 'move' }"
        @pointerdown.prevent="down"
        @pointermove="move"
        @pointerup="up"
        @pointerleave="!drag && (hover = undefined)"
        @pointercancel="change('move')"
        @lostpointercapture="drag && change('move')"
        @contextmenu.prevent="change('move')"
      >
        <defs>
          <pattern id="design-grid" width="1" height="1" patternUnits="userSpaceOnUse">
            <path d="M0 1V0H1" stroke="#bddfea" stroke-width=".025" opacity=".32" fill="none" />
          </pattern>
          <pattern id="design-blocked" width=".37" height=".37" patternUnits="userSpaceOnUse">
            <path d="M0 .37 .37 0" stroke="#ff9067" stroke-width=".08" opacity=".54" />
          </pattern>
        </defs>
        <g v-for="bay in bays" :key="bay.i" :transform="spot(bay)" :data-room="bay.i">
          <rect
            x="-2"
            y="-2"
            width="4"
            height="4"
            :fill="colors[bay.room]"
            :fill-opacity="tool === 'kit' && activeBay === bay.i ? 0.44 : 0.19"
            :stroke="colors[bay.room]"
            stroke-opacity=".4"
            stroke-width=".04"
          />
          <rect x="-2" y="-2" width="4" height="4" fill="url(#design-grid)" />
          <rect
            v-if="blocked.has(bay.i)"
            x="-1.82"
            y="-1.82"
            width="3.64"
            height="3.64"
            fill="url(#design-blocked)"
            stroke="#ff956f"
            stroke-width=".05"
          />
          <template v-if="bay.i === CORE">
            <circle r="1.34" stroke="#497b88" stroke-width=".18" fill="#122935" />
            <circle r="1.27" stroke="#9be4ea" stroke-width=".045" fill="none" />
            <path
              d="M-.38-.16 0-.54 .38-.16M-.38 .02 0 .4 .38 .02"
              stroke="#adf4fa"
              stroke-width=".09"
              fill="none"
              transform="translate(0 -.19)"
            />
            <text
              text-anchor="middle"
              y=".76"
              fill="#bceef5"
              font-family="system-ui"
              font-size=".38"
              letter-spacing=".07"
            >
              LIFT
            </text>
          </template>
        </g>
        <g v-for="(w, i) in fixed" :key="'fixed' + i" :transform="orient(w)">
          <path d="M0 0h4" stroke="#a8c3cf" stroke-width=".18" stroke-linecap="square" />
          <g v-if="w.door">
            <path d="M1.1 0h1.8" stroke="#0f2733" stroke-width=".22" />
            <path d="M1.1 0h1.8" stroke="#f5b965" stroke-width=".073" stroke-dasharray=".2 .13" />
            <path d="M1.1-.2v.4M2.9-.2v.4" stroke-width=".115" stroke="#f5b965" />
          </g>
        </g>
        <g
          v-for="(w, i) in scene.walls"
          :key="'part' + i"
          :transform="orient(w)"
          :data-wall="i"
          :class="{ handle: tool === 'move' || tool === 'door' }"
        >
          <path :d="'M0 0h' + w.length" stroke="transparent" stroke-width=".66" />
          <path :d="'M0 0h' + w.length" stroke="#0b1926" stroke-width=".34" />
          <path
            :d="'M0 0h' + w.length"
            :stroke="marker?.type === 'wall' && marker.index === i ? highlight : '#a4d8e7'"
            stroke-width=".19"
          />
          <g v-if="w.door" :transform="'translate(' + w.door + ' 0)'">
            <path d="M-.92 0H.92" stroke="#102a36" stroke-width=".38" />
            <path
              d="M-.13 0h-.56l.18-.13M.13 0h.56L.51-.13"
              stroke="#a4d8e7"
              stroke-width=".064"
              fill="none"
            />
            <path d="M-.92-.19v.38M.92-.19v.38" stroke-width=".1" stroke="#a4d8e7" />
          </g>
          <g v-if="marker?.type === 'wall' && marker.index === i" :fill="highlight">
            <circle data-edge="start" fill="transparent" :r="Math.min(0.55, w.length * 0.3)" />
            <circle
              data-edge="end"
              fill="transparent"
              :cx="w.length"
              :r="Math.min(0.55, w.length * 0.3)"
            />
            <circle data-edge="start" class="grip" r=".18" />
            <circle data-edge="end" class="grip" :cx="w.length" r=".18" />
          </g>
        </g>
        <g
          v-for="(item, i) in scene.items"
          :key="'piece' + i"
          :transform="spot(item) + ' rotate(' + -item.turn * 90 + ')'"
          :data-item="i"
          :class="{ handle: tool === 'move' }"
        >
          <rect
            :x="-furniture[item.kind].w / 2 - 0.08"
            :y="-furniture[item.kind].d / 2 - 0.08"
            :width="furniture[item.kind].w + 0.16"
            :height="furniture[item.kind].d + 0.16"
            rx=".14"
            fill="#06142177"
            :stroke="marker?.type === 'item' && marker.index === i ? highlight : 'transparent'"
            stroke-width=".085"
          />
          <PlanFurnishing :kind="item.kind" :settings="item.settings" />
        </g>
        <circle
          v-if="tool === 'wall' && (hover || anchor)"
          v-bind="{ cx: snap(hover || anchor!).x, cy: snap(hover || anchor!).z }"
          r=".14"
          :fill="highlight"
          pointer-events="none"
        />
      </svg>
      <div class="scale"><span>1 m grid</span><span>0.25 m furniture snap</span></div>
    </div>
    <aside :class="{ editing: !!selectedItem }">
      <div class="switch">
        <button
          :aria-pressed="tab === 'objects'"
          @click="
            tab = 'objects';
            change('move');
          "
        >
          Objects
        </button>
        <button
          :aria-pressed="tab === 'kits'"
          @click="
            tab = 'kits';
            change('move');
          "
        >
          Room kits
        </button>
      </div>
      <div class="catalog" v-if="tab === 'objects'">
        <button
          v-for="(part, k) in furniture"
          :title="price([k])"
          :key="k"
          :aria-pressed="tool === 'item' && kind === k"
          @click="
            kind = k;
            turn = 0;
            change('item');
          "
        >
          <svg :viewBox="part.w > 2 ? '-1.7 -.68 3.4 1.36' : '-1 -.62 2 1.24'">
            <PlanFurnishing :kind="k" />
          </svg>
          {{ part.label }}
        </button>
      </div>
      <div class="catalog kits" v-else>
        <button
          v-for="(parts, k) in kits"
          :title="price(parts)"
          :key="k"
          :aria-pressed="tool === 'kit' && kit === k"
          @click="
            kit = k;
            change('kit');
          "
        >
          <svg viewBox="-1.9 -1.8 3.8 3.6">
            <g transform="translate(0 1)"><PlanFurnishing :kind="parts[0]" /></g>
            <g transform="translate(-1 -.95) rotate(180)"><PlanFurnishing :kind="parts[1]" /></g>
            <g transform="translate(1 -.95) rotate(180)"><PlanFurnishing :kind="parts[2]" /></g>
          </svg>
          {{ roomNames[k] }}
        </button>
        <button
          class="empty"
          :aria-pressed="tool === 'kit' && kit === 'empty'"
          @click="
            kit = 'empty';
            change('kit');
          "
        >
          Empty bay
        </button>
      </div>
      <div class="actions">
        <strong v-if="focusTitle">{{ focusTitle }}</strong>
        <button v-if="selectedItem || tool === 'item'" @click="rotate">Rotate</button>
        <button v-if="selectedWall" @click="door(selected!.index)">
          {{ selectedWall.door ? 'Remove door' : 'Add door' }}
        </button>
        <button v-if="selected" @click="remove()">Delete</button>
        <template v-if="!selected && tool === 'move'">
          <button @click="clear('walls')" :disabled="!layout.walls.length">Open plan</button>
          <button @click="clear('items')" :disabled="!layout.items.length">Clear objects</button>
        </template>
      </div>
      <AssetControls
        v-if="selectedItem"
        :spec="furnitureSpec[selectedItem.kind]"
        :model-value="selectedItem.settings"
        :disabled="busy"
        @update:model-value="restyle"
      />
      <p role="status" :class="{ warning: notice || preview?.failure || blocked.size }">
        {{ notice || preview?.failure || tip }}
      </p>
    </aside>
  </div>
</template>
<style scoped>
.inside {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 280px;
  gap: 20px;
  align-items: start;
}
.drawing,
.toolstrip,
.switch,
.actions,
.catalog {
  display: grid;
  gap: 7px;
  min-width: 0;
}
.toolstrip {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.toolstrip svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.board {
  display: block;
  width: 100%;
  aspect-ratio: 1;
  max-height: min(55dvh, 520px);
  touch-action: none;
  background: radial-gradient(ellipse at center, #112f3c, #071721);
  border: 1px solid #375664;
  border-radius: 10px;
  overflow: hidden;
  box-sizing: border-box;
  outline-offset: 2px;
}
.board:focus {
  outline: none;
}
.board:focus-visible {
  outline: 1px solid #8cdce8;
}
.board.draw {
  cursor: crosshair;
}
.grip {
  stroke: #0a1e2a;
  stroke-width: 0.055;
  cursor: crosshair;
}
.handle {
  cursor: grab;
}
.handle:hover {
  filter: brightness(1.25);
}
.scale {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  color: #92b1c2;
  font:
    11px ui-monospace,
    monospace;
}
aside {
  display: grid;
  gap: 9px;
  align-content: start;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
.switch,
.catalog {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
button {
  background: #192f3e;
  border: 1px solid #3c5968;
  color: #dfedf2;
  min-width: 0;
  cursor: pointer;
  border-radius: 7px;
  font: 500 13px system-ui;
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 6px;
  min-height: 37px;
  padding: 7px;
}
button:hover:enabled,
button[aria-pressed='true'] {
  border-color: #7adde9;
  background: #214b5a;
  color: #f0feff;
}
button[aria-pressed='true'] {
  box-shadow: inset 0 -2px #78e1ed;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
.catalog {
  max-height: clamp(124px, 31dvh, 320px);
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
/* Let the color and finish controls stay beside the board during a drag. */
.editing .catalog {
  max-height: clamp(72px, 15dvh, 160px);
}
@media (min-width: 591px) {
  aside {
    max-height: min(calc(55dvh + 68px), 588px);
    overflow-y: auto;
  }
}
.catalog button {
  flex-direction: column;
  min-height: 68px;
  padding: 6px;
  gap: 3px;
}
.catalog svg {
  width: 74px;
  height: 28px;
  pointer-events: none;
}
.kits button {
  min-height: 99px;
}
.kits .empty {
  min-height: 39px;
  grid-column: 1/-1;
}
.kits svg {
  height: 56px;
}
.actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.actions button {
  flex: 1;
  white-space: nowrap;
}
.actions strong {
  font-size: 12px;
  font-weight: 500;
  flex: auto;
  color: #a3ebf3;
}
p {
  margin: 0;
  line-height: 1.4;
  font-size: 13px;
  color: #b7d4e2;
}
.warning {
  color: #ffc196;
}
@media (max-width: 740px) {
  .inside {
    grid-template-columns: minmax(0, 1fr) 228px;
    gap: 10px;
  }
  button {
    font-size: 12px;
    padding: 5px;
  }
  .toolstrip svg {
    display: none;
  }
  .actions strong {
    flex-basis: 100%;
  }
}
@media (max-width: 590px) {
  .inside {
    grid-template-columns: 100%;
  }
  .catalog {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 5px;
  }
  .catalog button {
    font-size: 11px;
    min-height: 52px;
  }
  .catalog svg {
    width: 100%;
    max-width: 64px;
    height: 23px;
  }
  .kits svg {
    height: 44px;
  }

  aside {
    gap: 6px;
  }
  .board {
    max-height: min(40dvh, calc(100dvh - 490px));
    min-height: 215px;
  }
}
@media (max-height: 650px) and (min-width: 591px) {
  .catalog svg {
    width: 100%;
    height: 20px;
  }
  .toolstrip svg {
    display: none;
  }
}

@media (max-width: 590px) {
  .inside {
    gap: 6px;
  }
  .toolstrip button,
  .switch button,
  .actions button {
    min-height: 33px;
  }
  .catalog.kits .empty {
    min-height: 31px;
  }
  p {
    font-size: 12px;
    line-height: 1.35;
  }
  .scale {
    font-size: 10px;
  }
  .actions {
    flex-wrap: nowrap;
  }
  .actions strong {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .actions button {
    flex: 1 0 auto;
  }
}
@media (max-height: 650px) and (min-width: 591px) {
  .inside {
    grid-template-columns: minmax(0, 1.2fr) minmax(264px, 1fr);
    gap: 10px;
  }
  .catalog {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 5px;
  }
  .catalog button {
    min-height: 44px;
    padding: 4px 2px;
    font-size: 10px;
  }
  .actions button,
  .toolstrip button,
  .switch button {
    min-height: 31px;
    font-size: 12px;
    padding: 4px;
  }
  .scale {
    display: none;
  }
  .board {
    max-height: calc(100dvh - 190px);
  }
  .actions strong {
    flex-basis: auto;
  }
  aside {
    gap: 6px;
  }
  p {
    font-size: 12px;
  }
}
@media (max-height: 540px) and (min-width: 591px) {
  .board {
    max-height: max(170px, calc(100dvh - 166px));
  }
}
</style>

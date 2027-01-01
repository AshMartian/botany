<script setup lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import { computed, ref } from 'vue';
import {
  beltPath,
  compactPose,
  floorExtension,
  type FactoryExpansion,
  floorBounds,
  footprint,
  machinePose,
  type MachinePose,
} from '@/models/building/FactoryLayout';
import {
  bayCatalog,
  type BayKind,
  type FactoryBay,
  type FactoryBelt,
} from '@/models/machines/FactoryBays';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{
  bays: (FactoryBay | null)[];
  belts: FactoryBelt[];
  expanded: FactoryExpansion;
  index: number;
  count: number;
  pose: MachinePose;
  error: string;
  choice: BayKind;
  pending: boolean;
}>();
const emit = defineEmits<{ select: [i: number]; place: [pose: MachinePose]; move: [] }>();
const pad = ref<HTMLElement>();
const width = computed(() => 12.8 + 2 * floorExtension(props.expanded));
const height = 10.8;
const active = computed(() => !!props.bays[props.index]?.batches);
const initial = computed(() => machinePose(props.index, props.bays[props.index]));
const changed = computed(
  () =>
    initial.value.x !== props.pose.x ||
    initial.value.z !== props.pose.z ||
    initial.value.turn !== props.pose.turn
);
const machines = computed(() =>
  Array.from({ length: props.count }, (_, i) => ({
    i,
    kind: props.bays[i]?.kind,
    pose: i === props.index ? props.pose : machinePose(i, props.bays[i]),
  })).filter(({ i, kind }) => kind || i === props.index)
);
const paths = computed(() => {
  const slots = props.bays.slice();
  const bay = slots[props.index];
  if (bay) slots[props.index] = { ...bay, pose: props.pose };
  return props.belts.map((b) => ({
    points: beltPath(b.from, b.to, slots)
      .map((p) => p.x + ',' + p.z)
      .join(' '),
    fill: b.cargo?.progress,
    selected: b.from === props.index || b.to === props.index,
  }));
});
function position(p: MachinePose) {
  return {
    left: 50 + (100 * p.x) / width.value + '%',
    top: 50 + (100 * p.z) / height + '%',
    width: (200 * footprint) / width.value + '%',
    height: (200 * footprint) / height + '%',
  };
}
function place(x: number, z: number, snap = false) {
  if (active.value || props.pending) return;
  const max = floorBounds.maxX + floorExtension(props.expanded);
  x = Math.max(-max, Math.min(max, Math.round(x * 100) / 100));
  z = Math.max(floorBounds.minZ, Math.min(floorBounds.maxZ, Math.round(z * 100) / 100));
  if (snap) {
    const near = (v: number, targets: number[]) => targets.find((n) => Math.abs(n - v) < 0.14) ?? v;
    const others = machines.value.filter((m) => m.i !== props.index).map((m) => m.pose);
    x = near(
      x,
      others.map((p) => p.x)
    );
    z = near(
      z,
      others
        .flatMap((p) => [p.z - 2.4, p.z, p.z + 2.4])
        .filter((n) => n >= floorBounds.minZ && n <= floorBounds.maxZ)
    );
  }
  emit('place', { x, z, turn: props.pose.turn });
}
let drag: { id: number; x: number; y: number; machine: boolean } | undefined;
function end() {
  drag = undefined;
}
function down(e: PointerEvent) {
  if (props.pending || e.button !== 0 || drag) return;
  const target = (e.target as HTMLElement).closest<HTMLElement>('[data-slot]');
  if (target) emit('select', Number(target.dataset.slot));
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, machine: !!target };
  captureControlPointer(e, pad.value);
  if (!target) pointer(e);
}
function pointer(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.id || !pad.value) return;
  if (drag.machine && Math.hypot(drag.x - e.clientX, drag.y - e.clientY) < 4) return;
  const r = pad.value.getBoundingClientRect();
  place(
    ((e.clientX - r.left) / r.width - 0.5) * width.value,
    ((e.clientY - r.top) / r.height - 0.5) * height,
    true
  );
}
function keys(e: KeyboardEvent) {
  const step = e.shiftKey ? 0.5 : 0.1;
  const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
  const dz = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
  if (dx || dz) {
    e.preventDefault();
    e.stopPropagation();
    place(props.pose.x + dx, props.pose.z + dz);
  }
}
</script>
<template>
  <div class="designer">
    <div class="numbers" role="group" aria-label="Select bay">
      <button
        type="button"
        v-for="n in count"
        :key="n"
        :data-testid="'factory-bay-' + (n - 1)"
        :aria-pressed="index === n - 1"
        :title="bays[n - 1] ? bayCatalog[bays[n - 1]!.kind].name : 'Vacant bay'"
        :disabled="pending"
        :class="{ empty: !bays[n - 1] }"
        @click="emit('select', n - 1)"
      >
        {{ n }}
      </button>
    </div>
    <div
      ref="pad"
      class="pad"
      tabindex="0"
      aria-label="Factory floor. Use arrow keys to move the selected machine."
      data-testid="factory-floor"
      :style="{
        aspectRatio: width + '/' + height,
        backgroundSize: 100 / width + '% ' + 100 / height + '%',
      }"
      @pointerdown="down"
      @pointermove="pointer"
      @pointerup="end"
      @pointercancel="end"
      @lostpointercapture="end"
      @keydown="keys"
    >
      <div
        class="aisle"
        :style="{ width: (100 * 2 * (floorBounds.minX - footprint)) / width + '%' }"
      >
        <span>Buffer</span><span>↑ Entry</span>
      </div>
      <svg :viewBox="[-width / 2, -height / 2, width, height].join(' ')" aria-hidden="true">
        <g
          v-for="(path, i) in paths"
          :key="i"
          fill="none"
          stroke-linejoin="round"
          stroke-linecap="round"
        >
          <polyline
            :points="path.points"
            stroke-width=".17"
            :stroke="path.selected ? '#e3b370' : '#65869a'"
          />
          <polyline
            v-if="path.fill != null"
            :points="path.points"
            pathLength="1"
            stroke="#fff5d0"
            stroke-width=".29"
            stroke-dasharray=".025 1"
            :stroke-dashoffset="-path.fill"
          />
        </g>
      </svg>
      <button
        v-for="m in machines"
        type="button"
        :key="m.i"
        :data-slot="m.i"
        :data-testid="'factory-floor-bay-' + m.i"
        :aria-label="'Bay ' + (m.i + 1) + ' ' + bayCatalog[m.kind ?? choice].name"
        :class="{ ghost: !m.kind, invalid: m.i === index && error }"
        :style="position(m.pose)"
        :aria-pressed="index === m.i"
        :disabled="pending"
        @click="emit('select', m.i)"
      >
        <WorldBuildIcon :name="m.kind ?? choice" />{{ m.i + 1 }}
        <i :style="{ transform: 'rotate(' + -90 * m.pose.turn + 'deg)' }"></i>
      </button>
    </div>
    <small v-if="active">Stop this order before moving the machine.</small>
    <template v-else>
      <small>Drag or tap to position · arrow keys for fine adjustment</small>
      <div class="tools">
        <button
          type="button"
          data-testid="factory-rotate"
          :disabled="pending"
          @click="emit('place', { ...pose, turn: (pose.turn + 1) % 4 })"
        >
          <WorldBuildIcon name="rotate" />Rotate
        </button>
        <button
          type="button"
          data-testid="factory-compact"
          :disabled="pending"
          @click="emit('place', compactPose(index))"
        >
          Compact
        </button>
        <button type="button" :disabled="pending || !changed" @click="emit('place', initial)">
          Reset
        </button>
      </div>
      <small :class="{ warn: error }" role="status">{{
        error ||
        'X ' + pose.x.toFixed(2) + ' · Z ' + pose.z.toFixed(2) + ' m · ' + pose.turn * 90 + '°'
      }}</small>
      <button
        v-if="bays[index]"
        type="button"
        class="move"
        data-testid="factory-move"
        :disabled="pending || !!error || !changed"
        @click="emit('move')"
      >
        Save position
      </button>
    </template>
  </div>
</template>
<style scoped>
.designer {
  display: grid;
  gap: 6px;
  min-width: 0;
}
.designer button {
  font: inherit;
  background: #143043;
  border: 1px solid #45697e;
  min-width: 0;
  min-height: 38px;
  padding: 4px;
  border-radius: 5px;
  color: inherit;
  cursor: pointer;
}
.designer .numbers button[aria-pressed='true'],
.designer .pad button[aria-pressed='true'],
.designer > button.move {
  color: #052432;
  background: #82e5f5;
  border-color: #97f5ff;
  --build-icon-color: currentColor;
}
.designer button:hover:not(:disabled) {
  border-color: #97f5ff;
}
.designer :focus-visible {
  outline: 2px solid #ffcb80;
}
.designer button:disabled {
  opacity: 0.55;
  cursor: default;
}
.numbers,
.tools {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}
.numbers {
  flex-wrap: nowrap;
  overflow-x: auto;
  max-width: 100%;
}
.numbers button {
  flex: 0 0 44px;
  min-height: 44px;
}
.tools button {
  flex: 1 1 auto;
}
.numbers button.empty,
.pad button.ghost {
  border-style: dashed;
}
.pad {
  position: relative;
  width: 100%;
  background-color: #123343;
  background-image:
    linear-gradient(#9cdfff15 1px, transparent 1px),
    linear-gradient(90deg, #9cdfff15 1px, transparent 1px);
  background-position: center;
  border-radius: 5px;
  box-shadow: inset 0 0 0 3px #41637a;
  cursor: crosshair;
  touch-action: none;
  user-select: none;
}
.pad svg {
  width: 100%;
  height: 100%;
  position: absolute;
  pointer-events: none;
}
.aisle {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  inset-block: 3px;
  background: repeating-linear-gradient(-45deg, #091d2b, #091d2b 4px, #0d2636 4px, #0d2636 8px);
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  text-align: center;
  padding-block: 4px;
  font-size: 10px;
  text-transform: uppercase;
  color: #afd1de;
}
.designer .pad button {
  display: flex;
  align-items: center;
  justify-content: center;
  position: absolute;
  transform: translate(-50%, -50%);
  min-height: 0;
  gap: 2px;
  padding: 0;
  background: #255165;
  border-color: #7f9daf;
  cursor: grab;
  font-weight: bold;
}
.designer .pad button[aria-pressed='true'] {
  background: #84e9f6;
  border-color: white;
  z-index: 1;
  --build-icon-color: currentColor;
}
.designer .pad button.invalid {
  background: #ffb393;
  border-color: #ffd6c4;
}
.pad button :deep(svg.build-icon) {
  position: static;
  width: 15px;
  height: 15px;
}
.pad i {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.pad i:after {
  content: '';
  position: absolute;
  bottom: 2px;
  left: calc(50% - 5px);
  border: 5px solid transparent;
  border-bottom: 0;
  border-top-color: currentColor;
}
.designer small {
  font-size: 12px;
  color: #b6d4e3;
}
.designer .warn {
  color: #ffbc99;
}
</style>

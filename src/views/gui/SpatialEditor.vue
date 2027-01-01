<script setup lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import type { SpatialPoint } from './SpatialPoint';
import { computed, ref, watch, onMounted, onBeforeUnmount, toRaw } from 'vue';
import { Vector3 } from '@babylonjs/core';
import WorldBuildIcon from './WorldBuildIcon.vue';
import type { ConstructionView } from '@/services/ConstructionView';
import { layoutLabels } from '@/services/DroneLabels';
import { droneGlow } from '@/services/DroneHighlight';
const props = defineProps<{
  site: { id: string; blueprintId: string; position: { x: number; y: number; z: number } };
  view: ConstructionView;
  surface: HTMLElement;
  revision: number;
  points: readonly SpatialPoint[];
  title: string;
  modelValue?: string;
  draggable?: boolean;
  inspector?: boolean;
  backLabel?: string;
  clearRadius?: number;
  labels?: 'auto' | 'all' | 'none';
}>();
const emit = defineEmits<{
  'update:modelValue': [id: string];
  select: [id: string];
  highlight: [id: string];
  drop: [from: string, to: string];
  back: [];
}>();
const panel = ref<HTMLElement>();
const lit = ref('');
const tick = ref(0);
const lookup = (id: string) => props.points.find((p) => p.id === id);
let timer: number | undefined;
let dispose: (() => void) | undefined;
let resize: ResizeObserver | undefined;
onMounted(() => {
  if (props.site.blueprintId === 'hauler_01') timer = window.setInterval(() => tick.value++, 66);
  if (typeof ResizeObserver !== 'undefined') {
    resize = new ResizeObserver(() => tick.value++);
    const footer = panel.value?.closest('footer');
    if (footer) resize.observe(footer);
    const toolbar = props.surface.parentElement?.querySelector('.world-toolbar header');
    if (toolbar) resize.observe(toolbar);
  }
});
onBeforeUnmount(() => {
  clearInterval(timer);
  resize?.disconnect();
  dispose?.();
});
watch(
  () => (props.modelValue === '' ? props.points.find((p) => !p.disabled)?.id : undefined),
  (id) => {
    if (id) emit('update:modelValue', id);
  },
  { immediate: true }
);
function mark(id = '', reveal = false) {
  if (lit.value === id) return;
  lit.value = id;
  emit('highlight', id);
  if (!id) return;
  if (reveal)
    Array.from(panel.value?.querySelectorAll<HTMLElement>('[data-spatial-row]') ?? [])
      .find((el) => el.dataset.spatialRow === id)
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}
// A refit can replace the mesh under a stationary pointer.
watch(
  () => ({ id: lit.value, meshes: lookup(lit.value)?.meshes?.map((m) => toRaw(m)) }),
  ({ id, meshes }, prev) => {
    if (
      id === prev.id &&
      meshes?.length === prev.meshes?.length &&
      (!meshes || meshes.every((m, i) => m === prev.meshes?.[i]))
    )
      return;
    dispose?.();
    dispose = undefined;
    if (id && window.scene && (!meshes || meshes.length))
      dispose = droneGlow(window.scene, props.site.id, undefined, undefined, meshes);
  }
);
watch(
  () => props.points,
  () => {
    if (lit.value && !lookup(lit.value)) mark();
  }
);
const frame = computed(() => {
  tick.value;
  props.revision;
  const width = props.view.viewportWidth;
  const h = innerHeight;
  const stack = width >= innerWidth - 2;
  const world = props.surface.parentElement;
  const footer = panel.value?.closest('footer');
  const sideInspector = world?.classList.contains('has-inspector');
  const top = Math.max(
    (world?.querySelector('.world-toolbar header')?.getBoundingClientRect().bottom || 72) + 6,
    stack && sideInspector && footer?.classList.contains('minimized')
      ? footer.getBoundingClientRect().bottom + 6
      : 0
  );
  // A collapsed side inspector leaves the scene below its header available.
  // Only legacy bottom docks bound the scene by their top edge.
  const bottom =
    stack && !sideInspector ? (footer?.getBoundingClientRect().top || h * 0.48) - 6 : h - 72;
  const compact = width < 520;
  const height = compact || window.matchMedia?.('(pointer: coarse)').matches ? 44 : 32;
  const matrix = toRaw(window.scene)
    ?.getTransformNodeByName('placed_' + props.site.id + '_root')
    ?.computeWorldMatrix(true);
  const project = (p: SpatialPoint, dx = 0) => {
    const v = new Vector3(p.x + dx, p.y ?? (p.world ? props.site.position.y : 0.7), p.z);
    const pos = p.world
      ? v
      : matrix
        ? Vector3.TransformCoordinates(v, matrix)
        : v.add(new Vector3(props.site.position.x, props.site.position.y, props.site.position.z));
    return props.view.screenPoint(pos, 0, pos.y);
  };
  const markers = props.points.flatMap((point) => {
    const anchor = project(point);
    if (!anchor || anchor.x < 0 || anchor.x > width || anchor.y < 0 || anchor.y > h) return [];
    const edge = project(point, point.radius ?? 0.65);
    const r = edge ? Math.max(8, Math.hypot(edge.x - anchor.x, edge.y - anchor.y)) : 17;
    return [
      {
        point,
        id: point.id,
        x: anchor.x,
        y: anchor.y,
        rx: r,
        ry: r,
        width: Math.min(width - 14, compact ? 130 : 166, 45 + 8 * point.label.length),
      },
    ];
  });
  const dense = markers.length > (compact ? 5 : 7);
  // A full port list already provides every action. Don't repeat it in a
  // narrow strip below the panel where the projected buttons would overlap.
  const tightPorts =
    stack && sideInspector && !props.inspector && compact &&
    bottom - top < Math.ceil(markers.length / 2) * (height + 6);
  const shown =
    props.labels === 'none' || bottom - top < height
      ? []
      : markers.filter((m) =>
          tightPorts
            ? m.id === props.modelValue
            : !dense || props.labels === 'all' || m.id === props.modelValue || m.id === lit.value
        );
  let footprint;
  if (props.clearRadius) {
    const centre = { id: '', label: '', x: 0, z: 0, y: 0.7 };
    const anchor = project(centre);
    if (anchor) {
      const extent = [
        project(centre, props.clearRadius),
        project({ ...centre, z: props.clearRadius }),
      ];
      const radius = Math.max(
        28,
        ...extent.map((edge) => (edge ? Math.hypot(edge.x - anchor.x, edge.y - anchor.y) : 0))
      );
      footprint = { x: anchor.x, y: anchor.y, rx: radius, ry: radius };
    }
  }
  const labels = layoutLabels(shown, width, top, bottom, height, footprint);
  return { markers, shown, labels, width };
});
const drag = ref<{
  pointer: number;
  from: string;
  x: number;
  y: number;
  to: string;
  moved: boolean;
}>();
let suppress = false;
function press(e: PointerEvent, p: SpatialPoint) {
  if (e.button !== 0 || e.shiftKey) return;
  e.stopPropagation();
  suppress = false;
  if (!props.draggable || p.disabled) return;
  captureControlPointer(e);
  drag.value = {
    pointer: e.pointerId,
    from: p.id,
    x: e.clientX,
    y: e.clientY,
    to: '',
    moved: false,
  };
}
function move(e: PointerEvent) {
  const d = drag.value;
  if (!d || e.pointerId !== d.pointer) return;
  if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
  d.moved = true;
  const el = document
    .elementFromPoint(e.clientX, e.clientY)
    ?.closest<HTMLElement>('[data-spatial-hit],[data-spatial-point]');
  const id = el?.dataset.spatialHit ?? el?.dataset.spatialPoint ?? '';
  d.to = lookup(id)?.disabled ? '' : id;
  mark(d.to, true);
}
function release(e: PointerEvent) {
  const d = drag.value;
  if (!d || e.pointerId !== d.pointer) return;
  drag.value = undefined;
  if (!d.moved) return;
  suppress = true;
  if (d.to && d.from !== d.to) emit('drop', d.from, d.to);
  mark();
}
function select(p: SpatialPoint, e: MouseEvent) {
  if (p.disabled || (suppress && e.detail)) return;
  emit('update:modelValue', p.id);
  emit('select', p.id);
}
</script>
<template>
  <!-- The terrain cancels touchend for camera gestures. Let taps on scene
       controls generate their normal click without reaching that listener. -->
  <Teleport :to="surface">
    <div
      class="plan"
      data-testid="spatial-overlay"
      :style="{ width: frame.width + 'px' }"
      @pointermove="move"
      @pointerup="release"
      @touchend.stop
      @pointercancel="drag = undefined"
    >
      <svg aria-hidden="true">
        <g
          v-for="m in frame.markers"
          :key="m.id"
          :class="{ lit: lit === m.id, chosen: modelValue === m.id }"
        >
          <circle
            class="hit"
            :data-spatial-hit="m.id"
            :cx="m.x"
            :cy="m.y"
            :r="m.rx"
            @pointerdown="press($event, m.point)"
            @mouseenter="mark(m.id, true)"
            @mouseleave="!drag && mark()"
            @click.stop="select(m.point, $event)"
          />
          <circle :cx="m.x" :cy="m.y" r="4" fill="currentColor" stroke="#112731" />
        </g>
        <line
          v-for="[id, t] of frame.labels"
          :key="id"
          :x1="t.anchor.x"
          :y1="t.anchor.y"
          :x2="t.end.x"
          :y2="t.end.y"
          :stroke="lit === id ? '#7fffd8' : '#a8daeb'"
        />
      </svg>
      <button
        v-for="m in frame.shown"
        :key="m.id"
        type="button"
        :data-spatial-point="m.id"
        :data-room="m.point.room"
        :style="{ ...frame.labels.get(m.id)?.style, maxWidth: m.width + 'px' }"
        :aria-pressed="modelValue === m.id"
        :aria-label="m.point.label"
        :title="m.point.label"
        :class="{ lit: lit === m.id }"
        :aria-disabled="m.point.disabled"
        @pointerdown="press($event, m.point)"
        @mouseenter="mark(m.id, true)"
        @mouseleave="!drag && mark()"
        @focus="mark(m.id, true)"
        @blur="mark()"
        @click.stop="select(m.point, $event)"
      >
        <WorldBuildIcon :name="m.point.icon ?? 'pin'" /><span>{{ m.point.label }}</span>
      </button>
    </div>
  </Teleport>
  <section
    ref="panel"
    class="editor"
    :class="{ 'inspector-body': inspector }"
    data-testid="spatial-editor"
    :aria-label="title"
  >
    <div v-if="!inspector" class="bar">
      <button type="button" :aria-label="backLabel ?? 'Back to machine'" @click="$emit('back')">
        <WorldBuildIcon name="back" /></button
      ><strong>{{ title }}</strong
      ><slot name="actions" />
    </div>
    <template v-if="!inspector"><slot name="before" /></template>
    <div v-if="points.length && !inspector" class="rows" :class="{ dense: points.length > 6 }">
      <button
        v-for="p in points"
        :key="p.id"
        type="button"
        :data-spatial-row="p.id"
        :aria-pressed="modelValue === p.id"
        :aria-disabled="p.disabled"
        :class="{ lit: lit === p.id }"
        @mouseenter="mark(p.id)"
        @mouseleave="mark()"
        @focus="mark(p.id)"
        @blur="mark()"
        @click="
          suppress = false;
          select(p, $event);
        "
      >
        <slot name="row" :point="p"
          ><WorldBuildIcon :name="p.icon ?? 'pin'" /><span
            >{{ p.label }}<small v-if="p.detail">{{ p.detail }}</small></span
          ></slot
        >
      </button>
    </div>
    <slot :point="lookup(modelValue ?? '')" />
  </section>
</template>
<style scoped>
.plan,
.plan > svg {
  position: absolute;
  inset: 0;
  height: 100%;
  width: 100%;
  pointer-events: none;
  overflow: hidden;
  color: #9aedfc;
}
.hit {
  pointer-events: all;
  cursor: pointer;
  fill: transparent;
  touch-action: none;
}
.lit .hit,
.chosen .hit {
  stroke: #83edff;
  stroke-width: 1.5;
  fill: #79e4fb25;
}
.lit .hit {
  stroke: #7fffc9;
  fill: #73ffe040;
}
.plan button[data-spatial-point] {
  position: absolute;
  transform: translate(-50%, -50%);
  display: flex;
  align-items: center;
  pointer-events: auto;
  touch-action: none;
  padding: 3px 6px;
  min-height: 30px;
  font-size: 12px;
  background: #081d2df5;
  color: #e2f8ff;
  border: 1px solid #76b5c6;
  gap: 4px;
  box-shadow: 0 2px 6px #0007;
  white-space: nowrap;
}
.plan button span {
  overflow: hidden;
  text-overflow: ellipsis;
}
.plan button :deep(svg) {
  width: 16px;
  height: 16px;
}
.editor {
  display: grid;
  gap: 10px;
  padding: 12px;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  grid-template-columns: minmax(0, 1fr);
  font-size: 14px;
  color: #e2f8ff;
  text-align: left;
}
.editor.inspector-body {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  padding: 0;
  overflow: hidden;
}
.bar,
.rows {
  display: flex;
  gap: 6px;
  align-items: center;
  flex-wrap: wrap;
}
.bar strong {
  margin-right: auto;
}
@media (orientation: landscape) and (min-height: 480px) {
  .editor .bar {
    position: sticky;
    top: 0;
    z-index: 2;
    background: #0c202c;
    padding-block: 4px;
  }
  .editor :deep(button) {
    scroll-margin-block-start: 56px;
  }
}
.editor .rows button {
  min-width: 0;
  flex: 1 0 40%;
  justify-content: flex-start;
  text-align: left;
  overflow-wrap: anywhere;
}
.rows.dense {
  max-height: 144px;
  overflow: auto;
  padding: 3px;
  scrollbar-width: thin;
}
@media (min-width: 821px) and (min-height: 700px) {
  .rows.dense {
    max-height: 244px;
  }
}
.rows small {
  display: block;
  color: #afcad9;
}
.editor .bar :deep(button),
.editor .rows button {
  min-height: 44px;
  min-width: 44px;
}
.plan button[aria-disabled='true'],
.rows button[aria-disabled='true'] {
  opacity: 0.55;
  cursor: default;
}
.plan button[data-spatial-point][aria-pressed='true'],
.editor .rows button[aria-pressed='true'] {
  background: #154559;
  border-color: #74dfea;
}
.plan button[data-spatial-point].lit,
.editor .rows button.lit {
  outline: 2px solid #7fffd8;
  background: #155364;
  color: #edfffd;
}
@media (pointer: coarse), (max-width: 820px) {
  .plan button[data-spatial-point] {
    min-height: 44px;
    min-width: 44px;
  }
}
</style>

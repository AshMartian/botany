<script setup lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import { computed, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue';
import type { ConstructionView } from '@/services/ConstructionView';
import { activePlacement } from '@/services/BuildingPlacementService';
import { grabHeading, turnToDegrees, wholeDegrees } from '@/services/PlacementRotation';

type Point = { x: number; y: number };
const props = defineProps<{
  view: ConstructionView;
  disabled: boolean;
  exclusions?: Array<{left:number;right:number;top:number;bottom:number}>;
  heading: {
    center: Point;
    direction: Point;
    pivot: { x: number; z: number };
    height?: number;
    yaw: number;
    radius: number;
  };
}>();
const emit = defineEmits<{ turning: [active: boolean] }>();
const drag = shallowRef<{
  id: number;
  target: SVGElement;
  offset: number;
  initial: number;
  height: number;
  service: NonNullable<ReturnType<typeof activePlacement>>;
  mesh: ReturnType<NonNullable<ReturnType<typeof activePlacement>>['getGhostMesh']>;
  angle: NonNullable<ReturnType<typeof grabHeading>>;
}>();

// Keep touch targets out from under the toolbar and collapsible inspector.
// Measure when the controls resize, never in the pointermove path.
const root = shallowRef<SVGGElement>();
const panels = shallowRef<DOMRect[]>([]);
let observer: ResizeObserver | undefined;
onMounted(() => {
  const controls = root.value
    ?.closest('.world')
    ?.querySelectorAll('.world-toolbar header, .navigation, .command-panel');
  if (!controls?.length) return;
  const measure = () => {
    panels.value = Array.from(controls, (el) => el.getBoundingClientRect());
  };
  observer = new ResizeObserver(measure);
  controls.forEach((el) => observer?.observe(el));
  measure();
});
onBeforeUnmount(() => observer?.disconnect());
function clear(x: number, y: number, r = 23) {
  return (
    x >= r &&
    x <= props.view.viewportWidth - r &&
    y >= r &&
    y <= innerHeight - r &&
    !(props.exclusions ?? []).some(p => x > p.left-r && x < p.right+r && y > p.top-r && y < p.bottom+r) &&
    !panels.value.some(
      (p) => x > p.left - r && x < p.right + r && y > p.top - r && y < p.bottom + r
    )
  );
}

// Extend the projected radius so even a small junction has room for a finger.
function grip(direction: Point, offset: number) {
  const { center } = props.heading;
  const x = direction.x - center.x,
    y = direction.y - center.y;
  const length = Math.max(props.exclusions?.length ? 70 : 46, Math.hypot(x, y) + 16);
  const a = Math.atan2(y, x);
  const cx = center.x + Math.cos(a) * length,
    cy = center.y + Math.sin(a) * length;
  return {
    cx,
    cy,
    direction,
    offset,
    angle: (a * 180) / Math.PI + 90,
    coversLabel: y > 0 && Math.abs(cx - center.x) < 73,
  };
}
const front = computed(() => grip(props.heading.direction, 0));
const dial = computed(() => {
  const { pivot, height, yaw, radius } = props.heading;
  // Once grabbed, keep the same point on the ring until release.
  const held = drag.value;
  if (held ? !held.offset : clear(front.value.cx, front.value.cy)) return front.value;
  for (const offset of held ? [held.offset] : [Math.PI / 2, -Math.PI / 2, Math.PI]) {
    const end = props.view.screenPoint(
      {
        x: pivot.x + radius * Math.sin(yaw + offset),
        z: pivot.z + radius * Math.cos(yaw + offset),
      },
      0.15,
      height
    );
    if (!end) continue;
    const candidate = grip(end, offset);
    if (held || clear(candidate.cx, candidate.cy)) return candidate;
  }
  return front.value;
});
const readout = computed(() => {
  const { cx, cy } = dial.value;
  const [dx, dy] = [
    [0, -44],
    [52, 0],
    [-52, 0],
    [0, 44],
  ].find(([x, y]) => clear(cx + x, cy + y, 24)) ?? [0, -44];
  return `translate(${cx + dx},${cy + dy})`;
});
let frame = 0;
let pending: number | undefined;
function begin(event: PointerEvent) {
  if (event.button !== 0 || props.disabled || drag.value || !event.isPrimary) return;
  const service = activePlacement();
  const { pivot, radius, height, yaw } = props.heading;
  const mesh = service?.getGhostMesh();
  if (!mesh || !service || height === undefined) return;
  const level = height + 0.15;
  const start = props.view.plane(event.clientX, event.clientY, level);
  const angle = start && grabHeading(pivot, start, yaw, radius);
  if (!angle) return;
  event.preventDefault();
  event.stopPropagation();
  const target = event.currentTarget as SVGElement;
  captureControlPointer(event, target);
  drag.value = {
    id: event.pointerId,
    offset: dial.value.offset,
    target,
    initial: yaw,
    height: level,
    service,
    mesh,
    angle,
  };
  emit('turning', true);
  window.addEventListener('blur', cancel);
}

function apply() {
  frame = 0;
  const current = drag.value;
  if (!current || pending === undefined || current.service.getGhostMesh() !== current.mesh) return;
  const delta = turnToDegrees(current.service.placementYaw, pending);
  pending = undefined;
  if (Math.abs(delta) > 1e-8) current.service.rotateGhost(delta);
}
function move(event: PointerEvent) {
  const current = drag.value;
  if (!current || current.id !== event.pointerId) return;
  event.stopPropagation();
  const point = props.view.plane(event.clientX, event.clientY, current.height);
  const degrees = point && current.angle(point);
  if (degrees === undefined) return;
  pending = degrees;
  if (!frame) frame = requestAnimationFrame(apply);
}
function finish(event?: PointerEvent, revert = false) {
  const current = drag.value;
  if (!current || (event && event.pointerId !== current.id)) return;
  event?.stopPropagation();
  if (event && !revert) move(event);
  cancelAnimationFrame(frame);
  frame = 0;
  if (!revert) apply();
  else if (current.service.getGhostMesh() === current.mesh) {
    const delta = current.initial - current.service.placementYaw;
    if (Math.abs(delta) > 1e-8) current.service.rotateGhost(delta);
  }
  pending = undefined;
  drag.value = undefined;
  window.removeEventListener('blur', cancel);
  if (current.target.hasPointerCapture(current.id))
    current.target.releasePointerCapture(current.id);
  emit('turning', false);
}
function cancel() {
  finish(undefined, true);
}
watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) cancel();
  }
);
onBeforeUnmount(cancel);
</script>

<template>
  <g ref="root" class="heading" :class="{ turning: drag, 'over-label': dial.coversLabel }">
    <line
      :x1="dial.direction.x"
      :y1="dial.direction.y"
      :x2="dial.cx"
      :y2="dial.cy"
      stroke="#081c26"
      stroke-width="5"
    />
    <line
      :x1="dial.direction.x"
      :y1="dial.direction.y"
      :x2="dial.cx"
      :y2="dial.cy"
      stroke="currentColor"
      stroke-width="2"
    />
    <path
      v-if="dial.offset"
      :transform="`translate(${heading.direction.x},${heading.direction.y}) rotate(${front.angle})`"
      d="M-5 0 L0 -7 L5 0 Z"
      fill="currentColor"
      stroke="#081c26"
    />
    <g
      class="grip"
      :class="{ enabled: !disabled }"
      :transform="`translate(${dial.cx},${dial.cy})`"
      data-testid="rotation-handle"
      :data-angle="wholeDegrees(heading.yaw)"
      @pointerdown="begin"
      @pointermove="move"
      @pointerup="finish"
      @pointercancel="finish($event, true)"
      @lostpointercapture="finish($event, true)"
    >
      <title>Drag to rotate in 1° steps</title>
      <circle r="23" fill="transparent" />
      <circle class="knob" r="14" fill="#0a2532" stroke="currentColor" stroke-width="2" />
      <g :transform="`rotate(${dial.angle})`">
        <path v-if="!dial.offset" d="M-4 -18 L0 -23 L4 -18 Z" fill="currentColor" />
        <path
          d="M-8 1Q0 -5 8 1M-5 -4L-8 1L-3 3M5 -4L8 1L3 3"
          fill="none"
          stroke="currentColor"
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="1.8"
        />
      </g>
    </g>
    <g v-if="drag" :transform="readout">
      <rect x="-24" y="-12" width="48" height="24" fill="#071c27" rx="6" />
      <text text-anchor="middle" y="4" fill="white">{{ wholeDegrees(heading.yaw) }}°</text>
    </g>
  </g>
</template>

<style scoped>
.grip.enabled {
  pointer-events: all;
  cursor: grab;
  touch-action: none;
}
.grip:not(.enabled) {
  opacity: 0.5;
}
.grip.enabled:hover .knob,
.turning .knob {
  fill: #235162;
}
.turning .grip {
  cursor: grabbing;
  color: #fff;
}
:global(.footprint > .heading:is(.over-label, .turning) + g) {
  visibility: hidden;
}
</style>

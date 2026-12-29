<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue';
import type { ConstructionView } from '@/services/ConstructionView';
import { activePlacement } from '@/services/BuildingPlacementService';
import { grabHeading, turnToDegrees, wholeDegrees } from '@/services/PlacementRotation';

type Point = { x: number; y: number };
const props = defineProps<{
  view: ConstructionView;
  disabled: boolean;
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
  initial: number;
  height: number;
  service: NonNullable<ReturnType<typeof activePlacement>>;
  mesh: ReturnType<NonNullable<ReturnType<typeof activePlacement>>['getGhostMesh']>;
  angle: NonNullable<ReturnType<typeof grabHeading>>;
}>();

// Offset along the projected radius. Even a small junction needs a grip
// outside the model; the ground-plane bearing is the same along this line.
const dial = computed(() => {
  const { center, direction } = props.heading;
  const x = direction.x - center.x,
    y = direction.y - center.y;
  const distance = Math.hypot(x, y);
  const length = Math.max(46, distance + 16);
  const a = Math.atan2(y, x);
  const cx = center.x + Math.cos(a) * length,
    cy = center.y + Math.sin(a) * length;
  return {
    cx,
    cy,
    angle: (a * 180) / Math.PI + 90,
    // Keep the lower distance caption and the grab target distinct.
    coversLabel: y > 0 && Math.abs(cx - center.x) < 73,
  };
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
  target.setPointerCapture(event.pointerId);
  drag.value = { id: event.pointerId, target, initial: yaw, height: level, service, mesh, angle };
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
  <g class="heading" :class="{ turning: drag, 'over-label': dial.coversLabel }">
    <line
      :x1="heading.direction.x"
      :y1="heading.direction.y"
      :x2="dial.cx"
      :y2="dial.cy"
      stroke="#081c26"
      stroke-width="5"
    />
    <line
      :x1="heading.direction.x"
      :y1="heading.direction.y"
      :x2="dial.cx"
      :y2="dial.cy"
      stroke="currentColor"
      stroke-width="2"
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
        <path d="M-4 -18 L0 -23 L4 -18 Z" fill="currentColor" />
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
    <g v-if="drag" :transform="`translate(${dial.cx},${dial.cy - 44})`">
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
.heading:is(.over-label, .turning) + g {
  visibility: hidden;
}
</style>

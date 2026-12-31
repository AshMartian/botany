<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { rotationYaw } from '@/models/building/FoundationFootprint';
import { aimFloodlight, floodlightPose } from '@/models/building/FloodlightModel';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import { useFloodlightStore } from '@/stores/floodlightStore';
import type { ConstructionView } from '@/services/ConstructionView';

const props = defineProps<{
  site: PlacedBuildingData;
  camera: ConstructionView;
  revision: number;
}>();
const editor = useFloodlightStore();
const pose = computed(() => floodlightPose(editor.settings(props.site)));
const points = computed(() => {
  props.revision;
  const p = props.site.position,
    yaw = rotationYaw(props.site.rotation);
  const co = Math.cos(yaw),
    si = Math.sin(yaw);
  function screen(v: { x: number; y: number; z: number }) {
    return props.camera.screenPoint(
      { x: p.x + v.x * co + v.z * si, z: p.z + v.z * co - v.x * si },
      v.y,
      p.y
    );
  }
  const head = screen(pose.value.origin),
    aim = screen(pose.value.aim);
  if (head && aim) return { head, aim };
});
const drag = ref<{ id: number; x: number; y: number; changed: boolean }>();
function begin(e: PointerEvent) {
  if (editor.pending || !e.isPrimary || e.button !== 0) return;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  drag.value = { id: e.pointerId, x: e.clientX, y: e.clientY, changed: false };
}
function update(e: PointerEvent) {
  const d = drag.value;
  if (
    !d ||
    e.pointerId !== d.id ||
    (!d.changed && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4)
  )
    return;
  const p = props.site.position,
    yaw = rotationYaw(props.site.rotation);
  const target = props.camera.plane(e.clientX, e.clientY, p.y);
  if (!target) return;
  const dx = target.x - p.x,
    dz = target.z - p.z;
  d.changed = true;
  editor.preview(
    props.site,
    aimFloodlight(dx * Math.cos(yaw) - dz * Math.sin(yaw), dx * Math.sin(yaw) + dz * Math.cos(yaw))
  );
}
function end(e: PointerEvent) {
  if (drag.value?.id !== e.pointerId) return;
  update(e);
  const changed = drag.value.changed;
  drag.value = undefined;
  if (changed) void editor.apply(props.site);
}
function cancel() {
  if (!drag.value) return;
  drag.value = undefined;
  editor.cancel(props.site.id);
}
function key(e: KeyboardEvent) {
  if (e.key === 'Escape' && drag.value) {
    e.preventDefault();
    e.stopImmediatePropagation();
    cancel();
  }
}
window.addEventListener('keydown', key, true);
window.addEventListener('blur', cancel);
onBeforeUnmount(() => {
  cancel();
  window.removeEventListener('keydown', key, true);
  window.removeEventListener('blur', cancel);
});
</script>
<template>
  <div
    v-if="points"
    class="aim"
    :data-aiming="drag ? true : undefined"
    :style="{ width: camera.viewportWidth + 'px' }"
  >
    <svg width="100%" height="100%" aria-hidden="true">
      <line
        :x1="points.head.x"
        :y1="points.head.y"
        :x2="points.aim.x"
        :y2="points.aim.y"
        stroke-dasharray="4 4"
      />
      <ellipse
        :cx="points.aim.x"
        :cy="points.aim.y"
        rx="12"
        ry="8"
        :fill="editor.settings(site).color"
        fill-opacity=".35"
      />
      <circle :cx="points.aim.x" :cy="points.aim.y" r="2" fill="white" />
    </svg>
    <button
      type="button"
      data-testid="aim-floodlight"
      title="Drag to aim the floodlight"
      aria-label="Aim floodlight"
      :disabled="editor.pending"
      :style="{ left: points.head.x + 'px', top: points.head.y + 'px' }"
      @pointerdown.stop.prevent="begin"
      @pointermove.stop="update"
      @pointerup.stop="end"
      @pointercancel.stop="cancel"
      @lostpointercapture="cancel"
      @click.stop="
        !$event.detail &&
        editor.apply(site, { yaw: ((editor.settings(site).yaw + 195) % 360) - 180 })
      "
    >
      <svg viewBox="0 0 36 36" width="36" height="36" aria-hidden="true">
        <circle cx="18" cy="18" r="13" />
        <path d="M13 7l5 -5 5 5M13 29l5 5 5-5M7 13l-5 5 5 5M29 13l5 5 -5 5" />
      </svg>
    </button>
  </div>
</template>
<style scoped>
.aim {
  position: absolute;
  inset: 0;
  z-index: 2;
  overflow: hidden;
  pointer-events: none;
}
svg {
  fill: none;
  stroke: #93f2ff;
  stroke-width: 2;
  pointer-events: none;
  filter: drop-shadow(0 1px 2px #052338);
}
.aim button {
  position: absolute;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  width: 44px;
  height: 44px;
  padding: 0;
  background: #06243466;
  border: 1px solid #94eafd;
  display: grid;
  place-items: center;
  touch-action: none;
  pointer-events: auto;
  cursor: grab;
}
.aim button:active {
  cursor: grabbing;
  background: #14374699;
}
</style>

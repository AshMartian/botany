<script setup lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import { onBeforeUnmount, ref, watchEffect } from 'vue';
import { rotationYaw } from '@/models/building/FoundationFootprint';
import { type BeamControl, createFloodlightGizmo } from '@/services/FloodlightGizmo';
import { aimFloodlight } from '@/models/building/FloodlightModel';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import { useFloodlightStore } from '@/stores/floodlightStore';
import type { ConstructionView } from '@/services/ConstructionView';

const props = defineProps<{
  site: PlacedBuildingData;
  camera: ConstructionView;
  control?: BeamControl & { x: number; y: number };
}>();
const editor = useFloodlightStore();
const gizmo = createFloodlightGizmo(window.scene);
const hover = ref(false);
const focused = ref(false);
const drag = ref<{ id: number; x: number; y: number; changed: boolean }>();
watchEffect(() => {
  gizmo.update(props.control, window.innerHeight, !!drag.value || hover.value || focused.value);
});
function begin(e: PointerEvent) {
  if (editor.pending || !e.isPrimary || e.button !== 0) return;
  captureControlPointer(e);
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
  gizmo.dispose();
  window.removeEventListener('keydown', key, true);
  window.removeEventListener('blur', cancel);
});
</script>
<template>
  <!-- The scene draws the handle. Only focus, touch and pointer capture live here. -->
  <button
    v-show="control"
    type="button"
    class="aim-hit"
    :data-aiming="drag ? true : undefined"
    data-testid="aim-floodlight"
    aria-label="Aim floodlight"
    :disabled="editor.pending"
    :style="{ left: control?.x + 'px', top: control?.y + 'px' }"
    @focus="focused = true"
    @blur="focused = false"
    @pointerenter="hover = true"
    @pointerleave="hover = false"
    @contextmenu.prevent
    @pointerdown.stop.prevent="begin"
    @pointermove.stop="update"
    @pointerup.stop="end"
    @pointercancel.stop="cancel"
    @lostpointercapture="cancel"
    @click.stop="
      !$event.detail && editor.apply(site, { yaw: ((editor.settings(site).yaw + 195) % 360) - 180 })
    "
  />
</template>
<style scoped>
button.aim-hit[data-testid] {
  position: absolute;
  z-index: 2;
  transform: translate(-50%, -50%);
  width: 44px;
  height: 44px;
  padding: 0;
  border: none;
  background: transparent;
  box-shadow: none;
  border-radius: 50%;
  touch-action: none;
  cursor: grab;
  -webkit-tap-highlight-color: transparent;
}
button.aim-hit[data-aiming] {
  cursor: grabbing;
}
button.aim-hit:focus-visible {
  outline: 2px dashed #fff;
  outline-offset: 1px;
}
</style>

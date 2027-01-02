<script setup lang="ts">
import { nextTick, onMounted, onBeforeUnmount, ref, watch, watchEffect } from 'vue';
import { captureControlPointer } from '@/services/ControlPointer';
import {
  createElevationGizmo,
  type ElevationAnchor,
  type ElevationDirection,
  type ControlRect,
} from '@/services/ElevationGizmo';
const props = withDefaults(
  defineProps<{
    anchor?: ElevationAnchor;
    value: number;
    disabled?: boolean;
    step?: number;
    label: string;
    overlay?: boolean;
  }>(),
  { step: 0.1 }
);
const emit = defineEmits<{
  change: [value: number, snap: boolean];
  editing: [active: boolean];
  cancel: [];
  project: [points: Array<{ direction: ElevationDirection; x: number; y: number }>];
}>();
const hover = ref<ElevationDirection>();
const drag = ref<{
  id: number;
  direction: ElevationDirection;
  y: number;
  start: number;
  moved: boolean;
}>();
const panels = ref<ControlRect[]>([]);
let observer: ResizeObserver | undefined;
let layoutObserver: MutationObserver | undefined;
const observed = new Set<Element>();
function measurePanels() {
  const controls = [
    ...document.querySelectorAll(
      '.world-toolbar header,.navigation,.command-panel,.gameplay-action-dock,.pin.handle,#top_bar,.guidance-hud,.hotbar-container,.touch-actions,#controller_box_move,[data-testid=field-survey] .readout,.deck-map'
    ),
  ];
  panels.value = controls
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0)
    .map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom }));
  // The minimap is drawn in Babylon's canvas GUI. Its existing CSS layout
  // boundary also protects world controls from that non-DOM overlay.
  const mapBottom = parseFloat(document.body.style.getPropertyValue('--minimap-bottom'));
  if (props.overlay && Number.isFinite(mapBottom) && mapBottom > 0)
    panels.value.push({ left: 0, right: innerWidth, top: 0, bottom: mapBottom });
  for (const el of controls)
    if (!observed.has(el)) {
      observed.add(el);
      observer?.observe(el);
      if (el.matches('.pin.handle'))
        layoutObserver?.observe(el, { attributes: true, attributeFilter: ['style', 'class'] });
    }
}
onMounted(() => {
  if (typeof ResizeObserver !== 'undefined') observer = new ResizeObserver(measurePanels);
  if (typeof MutationObserver !== 'undefined') {
    layoutObserver = new MutationObserver(measurePanels);
    if (props.overlay)
      layoutObserver.observe(document.body, { attributes: true, attributeFilter: ['style'] });
  }
  measurePanels();
  window.addEventListener('resize', measurePanels);
});
watch(
  () => props.anchor,
  () => nextTick(measurePanels)
);
const points = ref<Array<{ direction: ElevationDirection; x: number; y: number }>>([]);
const gizmo = createElevationGizmo(window.scene, (next) => {
  if (
    next.length !== points.value.length ||
    next.some(
      (p, i) =>
        p.direction !== points.value[i]?.direction ||
        Math.abs(p.x - points.value[i].x) > 0.1 ||
        Math.abs(p.y - points.value[i].y) > 0.1
    )
  ) {
    points.value = next;
    emit('project', next);
  }
});
watchEffect(() => {
  gizmo.update(props.anchor, hover.value, drag.value?.direction, !props.disabled, panels.value);
});
function begin(event: PointerEvent, direction: ElevationDirection) {
  if (props.disabled || !event.isPrimary || event.button !== 0) return;
  captureControlPointer(event);
  drag.value = {
    id: event.pointerId,
    direction,
    y: event.clientY,
    start: props.value,
    moved: false,
  };
  emit('editing', true);
}
function move(event: PointerEvent) {
  const d = drag.value;
  if (!d || d.id !== event.pointerId || (!d.moved && Math.abs(event.clientY - d.y) < 4)) return;
  d.moved = true;
  const step = event.shiftKey ? 0.01 : props.step;
  const delta = Math.round((d.y - event.clientY) / 12) * step;
  emit('change', +(d.start + delta).toFixed(3), !event.altKey);
}
function end(event: PointerEvent) {
  const d = drag.value;
  if (!d || d.id !== event.pointerId) return;
  move(event);
  if (!d.moved) emit('change', +(d.start + d.direction * props.step).toFixed(3), false);
  drag.value = undefined;
  emit('editing', false);
}
function cancel() {
  if (!drag.value) return;
  emit('change', drag.value.start, false);
  emit('cancel');
  drag.value = undefined;
  emit('editing', false);
}
function key(event: KeyboardEvent) {
  if (!drag.value || ['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
  // The grip owns the draft until release. Do not let a simultaneous build,
  // movement or editor shortcut commit it or transfer the active target.
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.key === 'Escape') cancel();
}
window.addEventListener('keydown', key, true);
window.addEventListener('blur', cancel);
onBeforeUnmount(() => {
  cancel();
  observer?.disconnect();
  layoutObserver?.disconnect();
  window.removeEventListener('resize', measurePanels);
  gizmo.dispose();
  window.removeEventListener('keydown', key, true);
  window.removeEventListener('blur', cancel);
});
</script>
<template>
  <button
    v-for="point in points"
    v-show="anchor"
    :key="point.direction"
    type="button"
    class="height-hit"
    :class="{ grabbing: drag?.direction === point.direction, overlay }"
    :data-elevating="drag ? true : undefined"
    :data-testid="point.direction > 0 ? 'height-handle-up' : 'height-handle-down'"
    :aria-label="(point.direction > 0 ? 'Raise ' : 'Lower ') + label"
    :title="(point.direction > 0 ? 'Raise ' : 'Lower ') + label + ' · drag to adjust'"
    :disabled="disabled"
    :style="{ left: point.x + 'px', top: point.y + 'px' }"
    @focus="hover = point.direction"
    @blur="hover = undefined"
    @pointerenter="hover = point.direction"
    @pointerleave="hover = undefined"
    @contextmenu.prevent
    @pointerdown.stop.prevent="begin($event, point.direction)"
    @pointermove.stop="move"
    @pointerup.stop="end"
    @pointercancel.stop="cancel"
    @lostpointercapture="cancel"
    @click.stop="
      !$event.detail && emit('change', +(value + point.direction * step).toFixed(3), false)
    "
    @keydown.page-up.stop.prevent="emit('change', +(value + step).toFixed(3), true)"
    @keydown.page-down.stop.prevent="emit('change', +(value - step).toFixed(3), true)"
  />
</template>
<style scoped>
.height-hit[data-testid] {
  position: absolute;
  z-index: 3;
  transform: translate(-50%, -50%);
  width: 44px;
  height: 44px;
  min-width: 44px;
  min-height: 44px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  box-shadow: none;
  touch-action: none;
  cursor: grab;
  -webkit-tap-highlight-color: transparent;
}
.height-hit.overlay {
  position: fixed;
  z-index: 104;
}
.height-hit.grabbing {
  cursor: grabbing;
}
.height-hit:focus-visible {
  outline: 2px dashed #fff;
  outline-offset: 2px;
}
</style>

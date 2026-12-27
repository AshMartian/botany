<script setup lang="ts">
import { ref, onBeforeUnmount } from 'vue';
import type { IBuildObject } from '@/models/building/BuildObject';
import type { PreviewModel } from '@/services/BlueprintTurntable';
import BlueprintTurntable from './BlueprintTurntable.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import type { CatalogDrag } from './CatalogDrag';

defineProps<{ blueprint?: IBuildObject; previewId?: string; model?: PreviewModel }>();
const emit = defineEmits<{ carry: [event: CatalogDrag]; click: [event: MouseEvent] }>();
const carrying = ref(false);
let pointer: { id: number; x: number; y: number; scrollable: boolean } | undefined;
let suppress = false;
function press(e: PointerEvent) {
  if (pointer || e.button !== 0 || e.isPrimary === false) return;
  suppress = false;
  pointer = {
    id: e.pointerId,
    x: e.clientX,
    y: e.clientY,
    scrollable: e.pointerType === 'touch' && !(e.target as Element).closest('.handle'),
  };
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  window.addEventListener('blur', cancel);
  window.addEventListener('keydown', escape, true);
}
function move(e: PointerEvent) {
  if (!pointer || pointer.id !== e.pointerId) return;
  if (
    !carrying.value &&
    Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y) < (e.pointerType === 'touch' ? 10 : 6)
  )
    return;
  // Keep vertical swipes native. The grip accepts a drag in any direction.
  if (
    !carrying.value &&
    pointer.scrollable &&
    Math.abs(e.clientY - pointer.y) > Math.abs(e.clientX - pointer.x)
  ) {
    cancel();
    return;
  }
  carrying.value = true;
  emit('carry', { phase: 'move', x: e.clientX, y: e.clientY });
}
function finish(e?: PointerEvent) {
  if (!pointer || (e && pointer.id !== e.pointerId)) return;
  const start = pointer;
  pointer = undefined;
  window.removeEventListener('blur', cancel);
  window.removeEventListener('keydown', escape, true);
  if (!carrying.value) return;
  carrying.value = false;
  suppress = true;
  emit('carry', {
    phase: e?.type === 'pointerup' ? 'drop' : 'cancel',
    x: e?.clientX ?? start.x,
    y: e?.clientY ?? start.y,
  });
}
function cancel() {
  finish();
}
function escape(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !carrying.value) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  cancel();
}
function choose(e: MouseEvent) {
  if (suppress && e.detail) return;
  emit('click', e);
}
onBeforeUnmount(cancel);
</script>
<template>
  <button
    type="button"
    class="catalog-card"
    :class="{ carrying }"
    @pointerdown="press"
    @pointermove="move"
    @pointerup="finish"
    @pointercancel="finish"
    @lostpointercapture="finish"
    @dragstart.prevent
    @click.stop="choose"
  >
    <span class="stage"
      ><BlueprintTurntable :blueprint="blueprint" :preview-id="previewId" :model="model"
    /></span>
    <span class="handle" title="Drag into the world" aria-hidden="true"
      ><WorldBuildIcon name="pan"
    /></span>
    <slot />
  </button>
</template>
<style scoped>
.catalog-card {
  position: relative;
  cursor: grab;
  user-select: none;
  -webkit-touch-callout: none;
  touch-action: pan-y;
}
.catalog-card.carrying {
  cursor: grabbing;
}
.stage {
  flex: none;
  width: 100%;
  aspect-ratio: 1.53;
  display: block;
  background:
    radial-gradient(ellipse at center bottom, #3e5e7050, #1c354650 70%),
    repeating-linear-gradient(0deg, #93c3de0c 0 1px, transparent 1px 22px),
    repeating-linear-gradient(90deg, #93c3de0c 0 1px, transparent 1px 22px);
}
.handle {
  position: absolute;
  top: 0;
  right: 0;
  width: 44px;
  height: 44px;
  display: none;
  align-items: center;
  justify-content: center;
  color: #c9f5ff;
  touch-action: none;
}
.handle :deep(.build-icon) {
  background: #091d29de;
  border: 1px solid #49697c;
  border-radius: 7px;
  padding: 4px;
  box-sizing: content-box;
  width: 16px;
  height: 16px;
}
@media (pointer: coarse), (hover: none) {
  .handle {
    display: flex;
  }
}
</style>

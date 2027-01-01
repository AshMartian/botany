<script setup lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import WorldBuildIcon from './WorldBuildIcon.vue';
import type { FoundationFootprint } from '@/models/building/FoundationFootprint';
const props = defineProps<{ shape: FoundationFootprint }>();
const emit = defineEmits<{ (e: 'change', shape: FoundationFootprint): void }>();
function resize(e: PointerEvent) {
  const svg = e.currentTarget as SVGSVGElement;
  if (e.type === 'pointerdown' && e.button === 0) captureControlPointer(e, svg);
  if (!svg.hasPointerCapture(e.pointerId)) return;
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
  emit('change', { ...props.shape, width: p.x / 10, depth: p.y / 10 });
}
</script>
<template>
  <div class="pad">
    <svg
      viewBox="-8 -8 200 200"
      @pointerdown.prevent="resize"
      @pointermove="resize"
      aria-label="Drag to size the foundation"
    >
      <defs>
        <pattern id="deck-meter" patternUnits="userSpaceOnUse" width="10" height="10">
          <path d="M0 10V0H10" fill="none" stroke="#3c6076" />
        </pattern>
      </defs>
      <rect width="180" height="180" fill="url(#deck-meter)" />
      <rect
        :width="shape.width * 10"
        :height="shape.depth * 10"
        :rx="shape.shape === 'round' ? shape.width * 5 : 1"
        :ry="shape.shape === 'round' ? shape.depth * 5 : 1"
        stroke="#66e4ff"
        fill="#279bb94f"
      />
      <path
        :d="'M' + shape.width * 10 + ' 0V' + shape.depth * 10 + 'H0'"
        stroke-dasharray="3 3"
        stroke="#ccf6ff"
        fill="none"
      />
      <circle :cx="shape.width * 10" :cy="shape.depth * 10" r="6" fill="#ffb064" />
    </svg>
    <div>
      <strong>{{ shape.width }} × {{ shape.depth }} m</strong>
      <p>Tap the grid or drag the corner. Each square is 1 m.</p>
      <button type="button" @click="emit('change', { shape: 'rectangle', width: 12, depth: 8 })">
        <WorldBuildIcon name="terrain" />
        12 × 8 yard
      </button>
      <button type="button" @click="emit('change', { shape: 'round', width: 9, depth: 9 })">
        <WorldBuildIcon name="shapes" />
        9 m circle
      </button>
    </div>
  </div>
</template>
<style scoped>
.pad {
  display: grid;
  grid-template-columns: 55% 1fr;
  gap: 8px;
  align-items: center;
  font: 14px/1.4 system-ui;
  margin: 8px 0;
}
.pad > svg {
  width: 100%;
  touch-action: none;
  background: #0a1927;
  cursor: nwse-resize;
  border-radius: 7px;
}
strong {
  color: #8ee8ff;
}
p {
  margin: 4px 0;
}
button {
  display: block;
  font: inherit;
  color: #e2f2ff;
  background: #15283a;
  border: 1px solid #49718d;
  border-radius: 6px;
  cursor: pointer;
  min-height: 44px;
  width: 100%;
  margin: 4px 0;
}
</style>

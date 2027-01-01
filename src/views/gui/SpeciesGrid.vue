<script setup lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import {
  Camera,
  Color3,
  Color4,
  DirectionalLight,
  Engine,
  FreeCamera,
  HemisphericLight,
  Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { onMounted, onBeforeUnmount, ref, watch } from 'vue';
import type { Species } from '@/models/biology/Botany';
import { plantLabel } from '@/models/biology/FlowerGenes';
import { buildSpecimen } from '@/models/biology/Specimen';
import { setSurfaceQuality } from '@/models/scene/SurfaceMaterials';

const props = defineProps<{ items: Species[]; selected: string; night: boolean }>();
const emit = defineEmits<{ select: [key: string] }>();
const surface = ref<HTMLCanvasElement>();
const unavailable = ref(false);
const yaw = ref(0);
let drag: { id: number; x: number; angle: number } | undefined;
function down(e: PointerEvent, key: string) {
  if (e.button !== 0) return;
  emit('select', key);
  drag = { id: e.pointerId, x: e.clientX, angle: key === props.selected ? yaw.value : 0 };
  captureControlPointer(e);
}
function move(e: PointerEvent) {
  if (drag?.id === e.pointerId) yaw.value = drag.angle + (e.clientX - drag.x) * 0.023;
}
let dispose: (() => void) | undefined;
// A single on-demand renderer for the visible page, with no canvas or
// animation loop per species. Only the selected specimen turns on drag.
onMounted(() => {
  const canvas = surface.value;
  if (!canvas || typeof WebGLRenderingContext === 'undefined') {
    unavailable.value = true;
    return;
  }
  let engine: Engine;
  try {
    engine = new Engine(canvas, true, { alpha: true, preserveDrawingBuffer: true, stencil: false });
  } catch {
    unavailable.value = true;
    return;
  }
  const scene = new Scene(engine, { virtual: true });
  scene.clearColor = new Color4(0, 0, 0, 0);
  setSurfaceQuality(scene, 'high');
  const camera = new FreeCamera('Herbarium', new Vector3(0, 0, 2600), scene);
  camera.setTarget(Vector3.Zero());
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.maxZ = 6000;
  const ambient = new HemisphericLight('Sky', new Vector3(0.3, 1, 0.4), scene);
  ambient.groundColor = new Color3(0.39, 0.43, 0.48);
  const sun = new DirectionalLight('Sun', new Vector3(0.38, -0.85, -0.5), scene);
  sun.diffuse = new Color3(1, 0.87, 0.69);
  const edge = new DirectionalLight('Rim', new Vector3(-0.5, -0.35, 0.65), scene);
  edge.diffuse = new Color3(0.5, 0.87, 1);
  const models = new Map<string, { node: TransformNode; radius: number; height: number }>();
  let frame = 0,
    layout = true,
    waiting = 0;
  function draw() {
    frame = 0;
    const outer = canvas?.parentElement;
    if (!outer || !canvas) return;
    if (layout) {
      const bounds = canvas.getBoundingClientRect();
      if (bounds.width < 1 || bounds.height < 1) return;
      layout = false;
      const d = Math.min(2, window.devicePixelRatio || 1);
      engine.setSize(Math.round(bounds.width * d), Math.round(bounds.height * d));
      camera.orthoLeft = -bounds.width / 2;
      camera.orthoRight = bounds.width / 2;
      camera.orthoTop = bounds.height / 2;
      camera.orthoBottom = -bounds.height / 2;
      for (const [key, m] of models)
        if (!props.items.some((e) => e.genes.key === key)) {
          m.node.dispose();
          models.delete(key);
        }
      const windows = outer.querySelectorAll('.stage');
      props.items.forEach(({ genes }, i) => {
        const slot = windows[i]?.getBoundingClientRect();
        if (!slot) return;
        let m = models.get(genes.key);
        if (!m) {
          const node = new TransformNode(genes.key, scene);
          buildSpecimen(node, genes, 1, false, undefined, undefined, 1);
          const { min, max } = node.getHierarchyBoundingVectors(true);
          m = {
            node,
            radius: Math.max(Math.abs(min.x), Math.abs(max.x), Math.abs(min.z), Math.abs(max.z)),
            height: max.y - min.y,
          };
          models.set(genes.key, m);
        }
        const k = Math.min(
          (0.88 * slot.height) / (m.height + m.radius * 0.18),
          (0.46 * slot.width) / m.radius
        );
        m.node.scaling.setAll(k);
        m.node.position.set(
          bounds.width / 2 - (slot.left - bounds.left + slot.width / 2),
          bounds.height / 2 -
            (slot.bottom - bounds.top) +
            (genes.pioneer === 'moss' ? 0.24 : 0.07) * slot.height,
          0
        );
        m.node.rotation.x = genes.pioneer === 'moss' ? 0.36 : 0.16;
      });
    }
    ambient.intensity = props.night ? 0.13 : 0.93;
    sun.intensity = props.night ? 0.12 : 1.7;
    edge.intensity = props.night ? 0.52 : 1.21;
    for (const [key, m] of models) m.node.rotation.y = key === props.selected ? yaw.value : 0;
    if (!scene.isReady()) {
      waiting ||= performance.now();
      if (performance.now() - waiting > 12000) {
        unavailable.value = true;
        return;
      }
      request();
      return;
    }
    waiting = 0;
    scene.render();
  }
  function request() {
    if (!frame) frame = requestAnimationFrame(draw);
  }
  function resize() {
    layout = true;
    request();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  watch(() => props.items.map((e) => e.genes.key).join(','), resize, { flush: 'post' });
  watch(
    () => props.selected,
    () => {
      yaw.value = 0;
      request();
    }
  );
  watch([yaw, () => props.night], request);
  request();
  dispose = () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    scene.dispose();
    engine.dispose();
  };
});
onBeforeUnmount(() => dispose?.());
</script>
<template>
  <div class="grid" :class="{ night }">
    <canvas ref="surface" aria-hidden="true"></canvas>
    <button
      v-for="{ genes } in items"
      :key="genes.key"
      type="button"
      :aria-pressed="selected === genes.key"
      @pointerdown="down($event, genes.key)"
      @pointermove="move"
      @lostpointercapture="drag = undefined"
      @click="emit('select', genes.key)"
      @keydown.left.prevent="
        emit('select', genes.key);
        yaw -= 0.42;
      "
      @keydown.right.prevent="
        emit('select', genes.key);
        yaw += 0.42;
      "
    >
      <span class="tag">G{{ genes.generation }}</span
      ><span
        v-if="genes.art?.glow"
        class="light"
        :style="{ color: genes.art.glow.color || '#73ffcb' }"
        aria-label="Bioluminescent"
        >✦</span
      >
      <span class="stage"><span v-if="unavailable">3D unavailable</span></span>
      <b>{{ genes.name }}</b
      ><small>{{ plantLabel(genes) }}</small>
    </button>
  </div>
</template>
<style scoped>
.grid {
  position: relative;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  grid-auto-rows: clamp(168px, 28vh, 257px);
  gap: 10px;
}
canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 1;
}
.grid button {
  min-width: 0;
  position: relative;
  border: 1px solid #324a49;
  border-radius: 13px;
  display: flex;
  flex-direction: column;
  text-align: left;
  color: #f4f4df;
  background: radial-gradient(ellipse at 50% 52%, #234b43, #142d2c 65%, #112624);
  font: inherit;
  cursor: grab;
  padding: 8px 12px 11px;
  touch-action: pan-y;
  user-select: none;
}
.grid.night button {
  background: radial-gradient(ellipse at 50% 60%, #102331, #070f18);
}
button[aria-pressed='true'] {
  border-color: #8febbc;
  box-shadow: inset 0 0 0 1px #8febbc66;
}
button:hover {
  border-color: #8febbc;
}
button:active {
  cursor: grabbing;
}
.stage {
  flex: 1;
  min-height: 0;
  position: relative;
  display: grid;
  width: 100%;
  place-items: center;
  color: #a6bab7;
  font-size: 12px;
}
.stage::before {
  content: '';
  position: absolute;
  bottom: 1%;
  width: 73%;
  height: 12%;
  border-radius: 50%;
  background: radial-gradient(ellipse, #050d0ca6, transparent 68%);
  border: 1px solid #88c3ad32;
}
b {
  font-size: 14px;
  line-height: 22px;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
small {
  font-size: 12px;
  color: #96b6ae;
  text-transform: capitalize;
}
.tag,
.light {
  position: absolute;
  top: 10px;
  left: 11px;
  color: #abc4bb;
  font:
    11px ui-monospace,
    monospace;
}
.light {
  left: auto;
  right: 11px;
  font-size: 16px;
  text-shadow: 0 0 9px currentColor;
}
@media (max-width: 650px) {
  .grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-auto-rows: 171px;
    gap: 7px;
  }
  .grid button {
    padding: 7px 9px;
  }
  b {
    font-size: 13px;
  }
}
</style>

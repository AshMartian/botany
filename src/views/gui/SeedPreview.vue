<script setup lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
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
import { setSurfaceQuality } from '@/models/scene/SurfaceMaterials';
import PlantLimits from './PlantLimits.vue';
import { canFruit } from '@/models/biology/PlantClimate';
import { buildSpecimen } from '@/models/biology/Specimen';
import type { FlowerGenes } from '@/models/biology/FlowerGenes';

const props = defineProps<{ genes: FlowerGenes }>();
const canvas = ref<HTMLCanvasElement>();
const night = ref(false);
const age = ref(82),
  yaw = ref(0);
const stages = [
  ['Sprout', 0],
  ['Leaves', 30],
  ['Bud', 58],
  ['Bloom', 82],
  ['Seeds', 100],
] as const;
const stage = computed(() =>
  age.value < 17
    ? 'Sprout'
    : age.value < 46
      ? 'Leaves'
      : age.value < 65
        ? 'Bud'
        : age.value < 90
          ? 'Bloom'
          : 'Seeds'
);
const displayStage = computed(() =>
  stage.value === 'Seeds' && canFruit(props.genes) ? 'Fruit' : stage.value
);
const fallback = ref(false);
let drag: { pointer: number; left: number; angle: number } | undefined;
function begin(e: PointerEvent) {
  if (e.button !== 0 || !canvas.value) return;
  drag = { pointer: e.pointerId, left: e.clientX, angle: yaw.value };
  captureControlPointer(e, canvas.value);
}
function move(e: PointerEvent) {
  if (drag?.pointer === e.pointerId) yaw.value = drag.angle + (e.clientX - drag.left) * 0.022;
}
let release: (() => void) | undefined;
onMounted(() => {
  const surface = canvas.value;
  if (!surface || typeof WebGLRenderingContext === 'undefined') {
    fallback.value = true;
    return;
  }
  // An isolated virtual scene leaves the active game scene and camera untouched.
  // Only a change of seed or age rebuilds geometry. Rotations reuse its buffer.
  let engine: Engine;
  try {
    engine = new Engine(surface, true, {
      alpha: true,
      preserveDrawingBuffer: true,
      stencil: false,
    });
  } catch {
    fallback.value = true;
    return;
  }
  // Babylon initially resizes to the current CSS box. Keep a modest fixed
  // supersampled buffer, even when the HUD is zoomed or still being laid out.
  engine.setSize(564, 340);
  const ratio = surface.width / surface.height;
  const scene = new Scene(engine, { virtual: true });
  setSurfaceQuality(scene, 'high');
  scene.clearColor = new Color4(0, 0, 0, 0);
  const camera = new FreeCamera('seed viewer', new Vector3(0, 2.7, 5), scene);
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.minZ = 0.05;
  const sky = new HemisphericLight('softbox', new Vector3(0.26, 1, 0.32), scene);
  sky.groundColor = new Color3(0.53, 0.58, 0.49);
  sky.intensity = 0.87;
  const sun = new DirectionalLight('petal highlights', new Vector3(0.4, -0.7, -0.59), scene);
  sun.diffuse = new Color3(1, 0.91, 0.78);
  sun.intensity = 2.05;
  const rim = new DirectionalLight('rim', new Vector3(-0.6, -0.3, 0.77), scene);
  rim.diffuse = new Color3(0.47, 0.85, 1);
  rim.intensity = 1.45;
  const turntable = new TransformNode('hybrid', scene);
  let specimen: TransformNode | undefined,
    frame = 0,
    dirty = true,
    waitingSince = 0;
  function draw() {
    frame = 0;
    if (dirty) {
      dirty = false;
      specimen?.dispose();
      turntable.rotation.y = 0;
      turntable.computeWorldMatrix(true);
      specimen = buildSpecimen(
        turntable,
        props.genes,
        age.value / 100,
        false,
        undefined,
        undefined,
        Math.max(0, (age.value - 82) / 18)
      );
      const { min, max } = specimen.getHierarchyBoundingVectors(true);
      const height = max.y - min.y;
      const radius = Math.max(Math.abs(min.x), Math.abs(max.x), Math.abs(min.z), Math.abs(max.z));
      // Preserve the change in size across the dial range. Magnify early stages.
      const half = Math.max(
        0.22,
        (0.44 * height) / props.genes.size + 0.25,
        0.57 * height + 0.22 * radius
      );
      // Anchor the roots on the plate as height and growth change. In this
      // projection 0.82 * half puts them 88% down the viewport.
      const center = props.genes.pioneer === 'moss' ? half * 0.49 : 0.82 * half;
      camera.orthoTop = half;
      camera.orthoBottom = -half;
      camera.orthoLeft = -half * ratio;
      camera.orthoRight = -camera.orthoLeft;
      camera.position.set(0, center + (props.genes.pioneer === 'moss' ? 3.2 : 1.94), 5);
      camera.setTarget(new Vector3(0, center, 0));
    }
    const dim = night.value && props.genes.art?.glow;
    sky.intensity = dim ? 0.12 : 0.83;
    sun.intensity = dim ? 0.1 : 1.82;
    rim.intensity = dim ? 0.37 : 1.23;
    turntable.rotation.y = yaw.value;
    if (!scene.isReady()) {
      waitingSince ||= performance.now();
      if (performance.now() - waitingSince > 10000) {
        release?.();
        release = undefined;
        fallback.value = true;
        return;
      }
      frame = requestAnimationFrame(draw);
      return;
    }
    waitingSince = 0;
    scene.render();
  }
  function request() {
    if (!frame) frame = requestAnimationFrame(draw);
  }
  const stopSeed = watch([() => props.genes.key, age], () => {
    dirty = true;
    request();
  });
  const stopRotation = watch([yaw, night], request);
  request();
  release = () => {
    stopSeed();
    stopRotation();
    cancelAnimationFrame(frame);
    scene.dispose();
    engine.dispose();
  };
});
onBeforeUnmount(() => release?.());
</script>
<template>
  <div class="specimen">
    <div class="window" :class="{ night: night && genes.art?.glow }">
      <div class="plate" :class="{ cushion: genes.pioneer === 'moss' }"></div>
      <canvas
        v-if="!fallback"
        ref="canvas"
        width="564"
        height="340"
        tabindex="0"
        :aria-label="
          '3D preview of ' +
          genes.name +
          ' at ' +
          displayStage +
          '. Drag or use arrow keys to rotate.'
        "
        @pointerdown="begin"
        @pointermove="move"
        @lostpointercapture="drag = undefined"
        @keydown.left.prevent="yaw -= 0.31"
        @keydown.right.prevent="yaw += 0.31"
      />
      <span v-else class="offline">3D preview unavailable</span>
      <button
        class="preview-light"
        type="button"
        v-if="genes.art?.glow"
        aria-label="Night preview"
        :aria-pressed="night"
        @click="night = !night"
      >
        {{ night ? 'Night' : 'Day' }}
      </button>
      <span class="gen">Gen {{ genes.generation }}</span>
      <span class="phase">{{ displayStage }}</span>
      <button
        class="turn left"
        type="button"
        aria-label="Rotate left"
        :disabled="fallback"
        @click="yaw -= 0.52"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          aria-hidden="true"
        >
          <path d="M7 5 2 10l5 5M3 10c4-4 18-2 18 3 0 3-5 5-10 5" />
        </svg>
      </button>
      <button
        class="turn right"
        type="button"
        aria-label="Rotate right"
        :disabled="fallback"
        @click="yaw += 0.52"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          aria-hidden="true"
        >
          <path d="m17 5 5 5-5 5m4-5C17 6 3 8 3 13c0 3 5 5 10 5" />
        </svg>
      </button>
    </div>
    <div class="species">
      <i :style="{ background: 'hsl(' + genes.hue + ' 76% 66%)' }"></i>{{ genes.name }}
    </div>
    <div class="scrub">
      <input
        v-model.number="age"
        type="range"
        aria-label="Growth stage"
        :aria-valuetext="displayStage + ' · ' + age + '%'"
        min="0"
        max="100"
        step="1"
      />
      <div class="stages">
        <button
          v-for="[label, progress] in stages"
          :key="label"
          :aria-pressed="stage === label"
          type="button"
          @click="age = progress"
        >
          {{ label === 'Seeds' && canFruit(genes) ? 'Fruit' : label }}
        </button>
      </div>
    </div>
    <PlantLimits :genes="genes" />
  </div>
</template>
<style scoped>
.specimen .window.night {
  background: #06151e;
}
.specimen .window .preview-light {
  position: absolute;
  right: 8px;
  bottom: 6px;
  color: #bdffe8;
  background: #0b2125b8;
  border: 1px solid #53867d;
  border-radius: 6px;
  padding: 4px 8px;
  font-size: 12px;
  z-index: 2;
}

.specimen {
  position: relative;
  overflow: hidden;
  border: 1px solid #335956;
  border-radius: 9px;
  background: #081e24;
  color: #e8fff6;
}
.window {
  position: relative;
  isolation: isolate;
  background:
    radial-gradient(ellipse at 50% 64%, #30554788, #0d292d88 64%, #0b1c24),
    linear-gradient(#8cf5cd0b 1px, transparent 1px),
    linear-gradient(90deg, #8cf5cd0b 1px, transparent 1px);
  background-size:
    auto,
    21px 21px,
    21px 21px;
  aspect-ratio: 564 / 340;
  min-height: 130px;
}
canvas {
  display: block;
  width: 100%;
  height: auto;
  touch-action: none;
  cursor: grab;
}
canvas:active {
  cursor: grabbing;
}
.plate {
  position: absolute;
  inset: auto 19% 4%;
  height: 13%;
  z-index: -1;
  border-radius: 50%;
  background: radial-gradient(ellipse, #021714c2, #91dfbd12 71%);
  border: 1px solid #8ce5be47;
}
.plate.cushion {
  bottom: 8%;
  height: 35%;
  inset-inline: 22%;
}
.gen,
.phase {
  position: absolute;
  pointer-events: none;
  top: 8px;
  font-size: 11px;
  color: #c0d9d3;
  font-variant-numeric: tabular-nums;
}
.gen {
  left: 9px;
}
.phase {
  right: 9px;
  color: #f1d49e;
}
.specimen button {
  display: grid;
  place-items: center;
  background: none;
  border: 0;
  border-radius: 5px;
  color: #c0dad5;
  font: inherit;
  min-height: 26px;
  cursor: pointer;
  padding: 2px;
}
.specimen .turn {
  position: absolute;
  top: 48%;
  width: 32px;
  height: 34px;
  background: #13313599;
  color: #a0ebd0;
}
.turn svg {
  width: 21px;
}
.left {
  left: 5px;
}
.right {
  right: 5px;
}
.specimen button:not(:disabled):hover {
  background: #234e47;
  color: #fff;
}
.specimen :focus-visible {
  outline: 2px solid #ffda96;
  outline-offset: -2px;
}
.species {
  padding: 5px 8px 2px;
  font-weight: 650;
  text-align: center;
  overflow-wrap: anywhere;
}
.species i {
  display: inline-block;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  margin-right: 6px;
}
.scrub {
  display: grid;
  gap: 0;
  padding: 0 7px 3px;
}
.scrub input {
  width: 100%;
  height: 23px;
  margin: 0;
  accent-color: #91eaca;
  cursor: pointer;
}
.stages {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 2px;
}
.stages button {
  font-size: 12px;
}
.stages button[aria-pressed='true'] {
  color: #8ef4ca;
  font-weight: 700;
}
.offline {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: #c8ddda;
}
</style>

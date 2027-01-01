<template>
  <canvas
    ref="canvas"
    width="360"
    height="480"
    aria-label="Terr-A equipment preview"
    title="Drag to rotate Terr-A · Click to turn"
    @pointerdown="beginTurn"
    @pointermove="turn"
    @pointerup="endTurn"
    @pointercancel="cancelTurn"
  />
</template>
<script setup lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import { ref, onMounted, onBeforeUnmount, watch } from 'vue';
import {
  Camera,
  Color4,
  FreeCamera,
  Mesh,
  Quaternion,
  RenderTargetTexture,
  Vector3,
} from '@babylonjs/core';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useTerraUiStore } from '@/stores/terraUiStore';
const canvas = ref<HTMLCanvasElement>();
const inventory = useInventoryStore();
const terra = useTerraUiStore();
const angle = ref(terra.previewAngle);
watch(angle, (value) => {
  terra.previewAngle = value;
});
const gaze = ref({ x: 0, y: 0 });
let drag: { id: number; x: number; start: number; moved: boolean } | undefined;
function beginTurn(e: PointerEvent) {
  if (e.button !== 0) return;
  drag = { id: e.pointerId, x: e.clientX, start: angle.value, moved: false };
  captureControlPointer(e, canvas.value);
}
function turn(e: PointerEvent) {
  if (!drag || drag.id !== e.pointerId) return;
  drag.moved ||= Math.abs(e.clientX - drag.x) > 4;
  angle.value = drag.start + (e.clientX - drag.x) * 0.015;
}
function endTurn(e: PointerEvent) {
  if (!drag || drag.id !== e.pointerId) return;
  if (!drag.moved) angle.value += Math.PI / 2;
  cancelTurn();
}
function cancelTurn() {
  drag = undefined;
}
function look(e: PointerEvent) {
  if (drag || !canvas.value) return;
  const r = canvas.value.getBoundingClientRect();
  gaze.value = {
    x: Math.max(-1, Math.min(1, (e.clientX - r.left - r.width / 2) / (innerWidth / 2))),
    y: Math.max(-1, Math.min(1, (e.clientY - r.top - r.height * 0.2) / (innerHeight / 2))),
  };
}
let release: (() => void) | undefined;

// One offscreen pass of the player's actual six skinned surfaces when fittings
// change. Reuse the scene lights and skeleton without moving the play camera.
onMounted(() => {
  window.addEventListener('pointermove', look);
  const scene = window.scene;
  if (!scene || scene.isDisposed || !canvas.value) return;
  const { width, height } = canvas.value;
  const camera = new FreeCamera('Equipment portrait', Vector3.Zero(), scene);
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.orthoTop = 1.03;
  camera.orthoBottom = -1.03;
  camera.orthoLeft = -0.7725;
  camera.orthoRight = 0.7725;
  camera.minZ = 0.1;
  const target = new RenderTargetTexture('Equipment portrait', { width, height }, scene, false);
  target.activeCamera = camera;
  target.clearColor = new Color4(0, 0, 0, 0);
  target.renderParticles = false;
  target.renderSprites = false;
  const ctx = canvas.value.getContext('2d');
  let dirty = true;
  let version = 0;
  let lastFrame = 0;
  const stop = watch(
    () => [
      angle.value,
      gaze.value.x,
      gaze.value.y,
      ...Object.values(inventory.loadout).map((item) => item.id),
    ],
    () => {
      dirty = true;
    }
  );
  const event = scene.onAfterRenderObservable.add(() => {
    if (!dirty || !ctx || performance.now() - lastFrame < 50) return;
    lastFrame = performance.now();
    const root = scene.meshes.find((m) => m.name.startsWith('characterRoot_'));
    const body = scene.meshes.find((m) => m.name.startsWith('characterBody_'));
    const meshes = scene.meshes.filter(
      (m): m is Mesh => m instanceof Mesh && !!m.skeleton && m.name.startsWith('Terr-A ')
    );
    if (!root || !body || !meshes.length) return;
    const center = root.position.add(new Vector3(0, 0.93, 0));
    const orbit = body.rotation.y + angle.value;
    camera.position
      .copyFromFloats(3 * Math.sin(orbit), 0.38, 3 * Math.cos(orbit))
      .addInPlace(center);
    camera.setTarget(center);
    target.renderList = meshes;
    // The first pass can compile a separate set of material shaders.
    // Discard partial frames until every shell layer actually drew.
    const drawn = new Set<Mesh>();
    const observers = meshes.map((mesh) => mesh.onAfterRenderObservable.add(() => drawn.add(mesh)));
    const skeleton = meshes[0].skeleton!;
    const head = skeleton.bones.find((b) => b.name.endsWith(':Head'))?.getTransformNode();
    const saved = head?.rotationQuaternion?.clone();
    if (head && saved) {
      head.rotationQuaternion = saved.multiply(
        Quaternion.RotationYawPitchRoll(gaze.value.x * 0.45, gaze.value.y * 0.25, 0)
      );
      head.computeWorldMatrix(true);
      skeleton.prepare(true);
    }
    try {
      target.render();
    } finally {
      if (head && saved) {
        head.rotationQuaternion = saved;
        head.computeWorldMatrix(true);
        skeleton.prepare(true);
      }
      meshes.forEach((mesh, i) => mesh.onAfterRenderObservable.remove(observers[i]));
    }
    if (drawn.size !== meshes.length) return;
    dirty = false;
    const request = ++version;
    void target.readPixels()?.then((data) => {
      if (!data || request !== version) return;
      const result = ctx.createImageData(width, height);
      const pixels = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      for (let y = 0; y < height; y++) {
        const offset = (height - 1 - y) * width * 4;
        result.data.set(pixels.subarray(offset, offset + width * 4), y * width * 4);
      }
      ctx.putImageData(result, 0, 0);
    });
  });
  release = () => {
    version++;
    stop();
    scene.onAfterRenderObservable.remove(event);
    target.dispose();
    camera.dispose();
  };
});
onBeforeUnmount(() => {
  window.removeEventListener('pointermove', look);
  release?.();
});
</script>

<style scoped>
canvas {
  touch-action: none;
  cursor: grab;
}
canvas:active {
  cursor: grabbing;
}
</style>

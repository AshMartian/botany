<template>
  <canvas
    ref="canvas"
    width="360"
    height="480"
    aria-label="Terr-A equipment preview"
    title="Turn Terr-A"
    @click="reverse = !reverse"
  />
</template>
<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, watch } from 'vue';
import { Camera, Color4, FreeCamera, Mesh, RenderTargetTexture, Vector3 } from '@babylonjs/core';
import { useInventoryStore } from '@/stores/inventoryStore';
const canvas = ref<HTMLCanvasElement>();
const inventory = useInventoryStore();
const reverse = ref(false);
let release: (() => void) | undefined;

// One offscreen pass of the player's actual six skinned surfaces when fittings
// change. Reuse the scene lights and skeleton without moving the play camera.
onMounted(() => {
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
  const stop = watch(
    () => [reverse.value, ...Object.values(inventory.loadout).map((item) => item.id)],
    () => {
      dirty = true;
    }
  );
  const event = scene.onAfterRenderObservable.add(() => {
    if (!dirty || !ctx) return;
    const root = scene.meshes.find((m) => m.name.startsWith('characterRoot_'));
    const body = scene.meshes.find((m) => m.name.startsWith('characterBody_'));
    const meshes = scene.meshes.filter(
      (m): m is Mesh => m instanceof Mesh && !!m.skeleton && m.name.startsWith('Terr-A ')
    );
    if (!root || !body || !meshes.length) return;
    const center = root.position.add(new Vector3(0, 0.93, 0));
    const angle = body.rotation.y + (reverse.value ? Math.PI - 0.63 : 0.86);
    camera.position
      .copyFromFloats(3 * Math.sin(angle), 0.38, 3 * Math.cos(angle))
      .addInPlace(center);
    camera.setTarget(center);
    target.renderList = meshes;
    // The first pass can compile a separate set of material shaders.
    // Discard partial frames until every shell layer actually drew.
    const drawn = new Set<Mesh>();
    const observers = meshes.map((mesh) => mesh.onAfterRenderObservable.add(() => drawn.add(mesh)));
    try {
      target.render();
    } finally {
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
onBeforeUnmount(() => release?.());
</script>

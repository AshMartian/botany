<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { frameMenuCamera } from '@/services/MenuCamera';
import { useBuildingStore } from '@/stores/buildingStore';
import { CameraDrag } from '@/models/playerSelf/ControllerJoystick';
import { rememberHandledPointer } from './HandledTouchClick';
import { droneMenuCamera } from './hubNavigation';

const emit = defineEmits<{ tap: [] }>();
const surface = ref<HTMLElement>();
let drag: CameraDrag | undefined;
let resetLens: (() => void) | undefined;
function frame() {
  resetLens?.();
  resetLens = undefined;
  if (innerWidth > 540 || useBuildingStore().worldBuild) return;
  const edge = surface.value?.nextElementSibling?.getBoundingClientRect().top;
  const camera = window.camera?.babylonCamera;
  if (camera && edge) resetLens = frameMenuCamera(camera, 0, edge);
}
onMounted(() => {
  if (!surface.value) return;
  frame();
  window.addEventListener('resize', frame);
  drag = new CameraDrag(surface.value, undefined, undefined, {
    droneOrbit: (dx, dy) => droneMenuCamera.value?.move(dx, dy, false),
    dronePan: (dx, dy) => droneMenuCamera.value?.move(dx, dy, true),
    get controls() { return droneMenuCamera.value?.controls; },
    tap: (event) => {
      // Dismissing the catalog can expose a different action under the finger.
      rememberHandledPointer(event.pointerId, event.clientX, event.clientY, event.pointerType);
      emit('tap');
    },
  });
});
onBeforeUnmount(() => {
  window.removeEventListener('resize', frame);
  resetLens?.();
  drag?.dispose();
  droneMenuCamera.value?.controls.reset();
});
</script>

<template>
  <div
    ref="surface"
    class="menu-camera"
    data-testid="menu-camera"
    aria-hidden="true"
    @wheel.prevent="droneMenuCamera?.controls.wheel($event)"
    @contextmenu.prevent
    @auxclick.prevent
  ></div>
</template>

<style scoped>
.menu-camera {
  position: fixed;
  inset: 0;
  touch-action: none;
  cursor: grab;
}
.menu-camera:active {
  cursor: grabbing;
}
</style>

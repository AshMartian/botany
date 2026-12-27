<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue';
import { getBlueprintIcon } from '@/models/inventory/ItemIconRegistry';
import type { IBuildObject } from '@/models/building/BuildObject';
import { showBlueprint, type PreviewModel } from '@/services/BlueprintTurntable';

const props = defineProps<{ blueprint?: IBuildObject; previewId?: string; model?: PreviewModel }>();
const canvas = ref<HTMLCanvasElement>();
const visible = ref(false);
let observe: IntersectionObserver | undefined;
let stop: (() => void) | undefined;

onMounted(() => {
  const card = canvas.value;
  if (!card) return;
  if (typeof IntersectionObserver !== 'undefined') {
    observe = new IntersectionObserver(([entry]) => {
      visible.value = entry.isIntersecting;
    });
    observe.observe(card);
  } else visible.value = true;
  // A stock refresh may recreate the configured plan object without changing its geometry.
  const shape = () =>
    props.blueprint
      ? JSON.stringify([
          props.blueprint.id,
          props.blueprint.foundationFootprint,
          props.blueprint.floorPlan,
        ])
      : props.previewId;
  stop = watch(
    [visible, shape],
    ([show, key], previous, cleanup) => {
      if (previous[1] !== key) {
        card.dataset.preview = 'loading';
        if (previous[1]) card.getContext('2d')?.clearRect(0, 0, card.width, card.height);
      }
      const source = props.blueprint ?? props.model;
      if (!show || !source) return;
      const release = showBlueprint(card, toRaw(source));
      if (release) cleanup(release);
    },
    { immediate: true }
  );
});
onBeforeUnmount(() => {
  observe?.disconnect();
  stop?.();
});
</script>
<template>
  <canvas
    class="blueprint-turntable"
    :style="
      blueprint ? { '--thumbnail': 'url(' + getBlueprintIcon(blueprint.id) + ')' } : undefined
    "
    ref="canvas"
    aria-hidden="true"
  />
</template>
<style scoped>
.blueprint-turntable {
  display: block;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.blueprint-turntable:not([data-preview='ready']) {
  mix-blend-mode: screen;
  background: var(--thumbnail) center / auto 87% no-repeat;
}
</style>

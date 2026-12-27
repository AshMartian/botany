<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue';
import { getBlueprintIcon } from '@/models/inventory/ItemIconRegistry';
import type { IBuildObject } from '@/models/building/BuildObject';
import { showBlueprint } from '@/services/BlueprintTurntable';

const props = defineProps<{ blueprint: IBuildObject }>();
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
    JSON.stringify([
      props.blueprint.id,
      props.blueprint.foundationFootprint,
      props.blueprint.floorPlan,
    ]);
  stop = watch(
    [visible, shape],
    ([show, key], previous, cleanup) => {
      if (previous[1] !== key) {
        card.dataset.preview = 'loading';
        if (previous[1]) card.getContext('2d')?.clearRect(0, 0, card.width, card.height);
      }
      if (!show) return;
      const release = showBlueprint(card, toRaw(props.blueprint));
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
    :style="{ '--thumbnail': 'url(' + getBlueprintIcon(blueprint.id) + ')' }"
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

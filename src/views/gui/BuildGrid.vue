<script setup lang="ts">
import { watch } from 'vue';
import { buildGrid } from '@/services/BuildGrid';
import type { Point2 } from '@/models/machines/Spatial';
import { useColonyStore } from '@/stores/colonyStore';
import { useBuildViewStore } from '@/stores/buildViewStore';
const props = defineProps<{ home: Point2; water?: boolean }>();
const colony = useColonyStore(),
  view = useBuildViewStore();
watch(
  [
    () =>
      view.grid !== 'off' &&
      (!props.water || view.grid === 'snap') &&
      !colony.data.waterFrameBroken,
    () => props.home.x,
    () => props.home.z,
    () => colony.data.waterFrame?.origin.x,
    () => colony.data.waterFrame?.origin.z,
  ],
  ([enabled], _, cleanup) => {
    if (!enabled) return;
    const grid = buildGrid(window.scene, props.home, colony.waterContext());
    const refresh = () => grid.update(view.grid === 'snap', props.water);
    const stop = watch([() => view.grid, () => props.water], refresh, { immediate: true });
    const timer = window.setInterval(refresh, 750);
    cleanup(() => {
      stop();
      clearInterval(timer);
      grid.dispose();
    });
  },
  { immediate: true }
);
</script>
<template><span hidden aria-hidden="true" /></template>

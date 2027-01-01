<script setup lang="ts">
import { computed, shallowRef, watch, watchEffect } from 'vue';
import { constructionIce } from '@/services/ConstructionIce';
import { CELL, MAX_LENS_LITRES, survey } from '@/models/machines/Irrigation';
import type { Point2 } from '@/models/machines/Spatial';
import { useDroneLayersStore } from '@/stores/droneLayersStore';
import { useColonyStore } from '@/stores/colonyStore';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{
  home: Point2;
  reach: number;
  focus?: string;
  project: (point: Point2) => { x: number; y: number } | undefined;
}>();
const colony = useColonyStore();
const layers = useDroneLayersStore();
const cells = shallowRef<ReturnType<typeof constructionIce>['cells']>([]);
// The footprint identifies the selected cell. Rank alternatives only on
// survey changes, not on each camera movement.
const candidates = computed(() =>
  cells.value
    .filter((cell) => cell.resource.key !== props.focus)
    .map((cell) => ({ cell, ...survey(cell.resource, colony.data.spent) }))
    .sort((a, b) => b.left - a.left)
);
// Prefer the centre of the visible part of each lens. Omit thin slivers and
// never intercept a tap on a reading, it belongs to the ground underneath.
const labels = computed(() => {
  const result: { x: number; y: number; key: string; amount: string }[] = [];
  for (const { cell, left, key } of candidates.value) {
    const dx = cell.x - props.home.x,
      dz = cell.z - props.home.z;
    const scale = Math.min(1, (props.reach - 2.2) / Math.hypot(dx, dz));
    if (Math.max(Math.abs(dx), Math.abs(dz)) * (1 - scale) > CELL / 2 - 1.6) continue;
    const point = { x: props.home.x + dx * scale, z: props.home.z + dz * scale };
    const p = props.project(point);
    if (!p || result.some((other) => Math.abs(other.x - p.x) < 61 && Math.abs(other.y - p.y) < 26))
      continue;
    result.push({ x: p.x, y: p.y, key, amount: left > 0 ? Number(left.toFixed(1)) + ' L' : 'Dry' });
    if (result.length === 3) break;
  }
  return result;
});
watch(
  [
    () => layers.water && !colony.data.waterFrameBroken,
    () => props.home,
    () => props.reach,
    () => colony.data.waterFrame?.origin.x,
    () => colony.data.waterFrame?.origin.z,
  ],
  ([enabled], _, cleanup) => {
    if (!enabled) return;
    const overlay = constructionIce(window.scene, props.home, props.reach, colony.waterContext());
    cells.value = overlay.cells;
    const stop = watchEffect(() => overlay.update(colony.data.spent, props.focus));
    cleanup(() => {
      cells.value = [];
      stop();
      overlay.dispose();
    });
  },
  { immediate: true }
);
</script>
<template>
  <span
    v-for="label in labels"
    :key="label.key"
    class="ice-reading"
    :style="{ left: label.x + 'px', top: label.y + 'px' }"
  >
    <svg aria-hidden="true" viewBox="0 0 16 20" width="10" height="13">
      <path fill="#83eaff" d="M8 1C7 4 1 10 1 12a7 7 0 0 0 14 0C15 10 9 4 8 1Z" />
    </svg>
    {{ label.amount }}
  </span>
  <button
    class="ice-key"
    data-testid="ice-map"
    aria-label="Buried ice map"
    :aria-pressed="layers.water && !colony.data.waterFrameBroken"
    :disabled="colony.data.waterFrameBroken"
    @click="layers.setLayer('water', !layers.water)"
  >
    <WorldBuildIcon name="survey" />
    <span v-if="colony.data.waterFrameBroken">Ice survey unavailable</span>
    <template v-else>
      <b>Buried ice</b>
      <span v-if="layers.water" class="scale">Dry<i />{{ MAX_LENS_LITRES }} L</span>
      <span v-else>Off</span>
    </template>
  </button>
</template>
<style scoped>
.ice-reading {
  pointer-events: none;
  position: absolute;
  transform: translate(-50%, -50%);
  display: flex;
  align-items: center;
  gap: 4px;
  border-radius: 12px;
  background: #041e37c9;
  border: 1px solid #b0eaff66;
  padding: 3px 7px;
  color: #edffff;
  font: 600 11px/1.25 system-ui;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.ice-key.ice-key {
  position: absolute;
  top: var(--panel-top);
  left: max(8px, env(safe-area-inset-left));
  background: #081e30ed;
  color: #d6f8ff;
  font-size: 12px;
  gap: 8px;
  padding: 5px 10px;
  min-height: 44px;
}
.scale {
  display: flex;
  gap: 5px;
  align-items: center;
  font-variant-numeric: tabular-nums;
}
.scale i {
  width: clamp(46px, 7vw, 92px);
  height: 8px;
  border: 1px solid #7abbef77;
  border-radius: 6px;
  background: linear-gradient(90deg, #052bc4, #0af0ff);
}
/* The phone toolbar wraps to two 44px rows. */
@media (max-width: 580px) and (orientation: portrait) {
  .ice-key.ice-key {
    top: calc(max(6px, env(safe-area-inset-top)) + 118px);
  }
}
@media (max-width: 540px) {
  .ice-key.ice-key {
    gap: 5px;
    padding-inline: 6px;
  }
  .ice-key .build-icon {
    display: none;
  }
}
</style>

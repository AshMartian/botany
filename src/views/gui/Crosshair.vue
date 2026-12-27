<template>
  <div class="crosshair-container">
    <div class="crosshair">+</div>
    <CrosshairTooltip :placement="!!placementError" />
    <div v-if="placementError" class="placement-error" role="alert" data-testid="placement-reason">
      <p>{{ placementError }}</p>
      <small v-if="storagePlacement"
        >Keep Storage Zones outside Terr-C’s active excavation area. Place them beside the work
        area, not inside it.</small
      >
    </div>
  </div>
</template>

<script lang="ts">
import { useBuildingStore } from '@/stores/buildingStore';
import { defineComponent, computed } from 'vue';
import CrosshairTooltip from './CrosshairTooltip.vue';

export default defineComponent({
  name: 'GameCrosshair',
  setup() {
    return {
      placementError: computed(() => useBuildingStore().placementError),
      storagePlacement: computed(
        () =>
          useBuildingStore().isPlacing &&
          useBuildingStore().selectedBlueprintId === 'storage_depot_01'
      ),
    };
  },
  components: {
    CrosshairTooltip,
  },
});
</script>

<style lang="scss" scoped>
.crosshair-container {
  position: fixed;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  z-index: 100;
  pointer-events: none;
}

.placement-error {
  width: min(calc(100vw - 24px), 430px);
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  box-sizing: border-box;
  bottom: calc(100% + 14px);
  margin: 0;
  background: #381e17ed;
  color: #ffe3c5;
  padding: 12px;
  border: 1px solid #ba8a62;
  font:
    13px/1.5 Arial,
    sans-serif;
  text-transform: none;
  letter-spacing: normal;
  overflow-wrap: anywhere;
}
.placement-error p {
  margin: 0;
}
.placement-error small {
  display: block;
  margin-top: 6px;
  font-size: 12px;
  line-height: 1.4;
}

.crosshair {
  color: white;
  font-size: 24px;
  text-shadow: 0 0 2px rgba(0, 0, 0, 0.5);
  line-height: 1;
  user-select: none;
}
</style>

<script setup lang="ts">
import { computed } from 'vue';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import type { LineKind } from '@/models/building/SitePlan';
import { buildingConnections } from '@/models/machines/BuildingCapabilities';
import WorldBuildIcon from './WorldBuildIcon.vue';
const props = defineProps<{ site: PlacedBuildingData }>();
defineEmits<{ connect: [kind: LineKind, source: boolean, item?: string] }>();
const ports = computed(() => buildingConnections(props.site));
</script>
<template>
  <section aria-label="Building connections">
    <slot />
    <p>
      Choose an inlet or outlet, then connect it in the world. Stock stays in its current buffer
      until transported.
    </p>
    <div class="ports">
      <button
        v-for="(port, index) in ports"
        :key="index"
        @click="$emit('connect', port.kind, port.source, port.item)"
      >
        <WorldBuildIcon :name="port.kind" />{{ port.label }}
      </button>
    </div>
  </section>
</template>
<style scoped>
.ports {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
p {
  color: #b4ccd8;
  line-height: 1.4;
}
button {
  min-width: 44px;
  min-height: 44px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px;
  white-space: normal;
}
svg {
  width: 20px;
  flex: none;
}
</style>

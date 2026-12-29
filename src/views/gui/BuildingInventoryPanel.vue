<script setup lang="ts">
import { computed } from 'vue';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import {
  useBuildingInspectorStore,
  type InventoryInspectorDraft,
} from '@/stores/buildingInspectorStore';
import { PRODUCTION_BLUEPRINTS, bufferCapacity } from '@/models/machines/Production';
import StorageTransfer from './StorageTransfer.vue';
import UtilityPanel from './UtilityPanel.vue';
import { provideInventoryDock } from './inventoryDock';
provideInventoryDock(() => false);
const props = defineProps<{ site: PlacedBuildingData }>();
const inspector = useBuildingInspectorStore();
const draft = computed(() => inspector.session(props.site.id).inventory);
function updateDraft(patch: Partial<InventoryInspectorDraft>) {
  Object.assign(draft.value, patch);
}
const supported = computed(
  () =>
    (PRODUCTION_BLUEPRINTS as readonly string[]).includes(props.site.blueprintId) &&
    (bufferCapacity(props.site.blueprintId) > 0 || props.site.blueprintId === 'hauler_01')
);
</script>
<template>
  <section class="building-inventory" aria-label="Building inventory">
    <UtilityPanel v-if="site.blueprintId === 'water_tank_01'" :key="site.id" :site-id="site.id" />
    <StorageTransfer
      v-else-if="supported"
      :key="site.id"
      :site="site"
      compact
      :draft="draft"
      @draft-change="updateDraft"
    />
    <p v-else>
      This structure has no item inventory. Use its operation and connection controls for available
      services.
    </p>
  </section>
</template>
<style scoped>
.building-inventory {
  min-width: 0;
}
@media (min-height: 600px) {
  .building-inventory :deep(.depot:not(.docked) .inventory-shelf .pack-grid) {
    max-height: min(42dvh, 340px);
  }
}
@media (max-width: 600px) {
  .building-inventory :deep(.positioned ul) { max-width: 156px; }
  .building-inventory :deep(.racks) {
    grid-template-columns: minmax(0, 1fr);
  }
}
p {
  margin: 0;
  color: #bfd5df;
  line-height: 1.5;
}
</style>

<script setup lang="ts">
import { computed } from 'vue';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import { useBuildingInspectorStore } from '@/stores/buildingInspectorStore';
import CraftCatalog from './CraftCatalog.vue';
const props = withDefaults(defineProps<{ site: PlacedBuildingData; active?: boolean }>(), {
  active: true,
});
const inspector = useBuildingInspectorStore();
const draft = computed(() => inspector.session(props.site.id).craft);
</script>
<template>
  <CraftCatalog
    v-if="site.blueprintId === 'replicator_01'"
    v-model:selected="draft.recipe"
    v-model:batches="draft.batches"
    :owner="site.id"
    :station-id="site.id"
    :enabled="active"
  />
  <p v-else class="building-craft-unavailable">
    Manual crafting is available at a Replicator. Use Operate for this building’s powered work.
  </p>
</template>
<style scoped>
.building-craft-unavailable {
  margin: 0;
  color: #d9eff8;
  font: 14px/1.5 system-ui;
}
</style>

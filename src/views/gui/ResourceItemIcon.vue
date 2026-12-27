<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { materialId } from '@/models/machines/MaterialAccess';
import { productionItem } from '@/models/machines/Production';
import { FALLBACK_ITEM_ICON, getItemIconByName } from '@/models/inventory/ItemIconRegistry';
const props = defineProps<{ item: string; decorative?: boolean }>();
// productionItem constructs the same resource/component classes as inventory grants.
// Never infer a filename: some item classes supply SVGs or customized icon paths.
const definition = computed(() => {
  try {
    return productionItem(materialId(props.item));
  } catch {
    return { id: props.item, name: props.item, iconPath: getItemIconByName(props.item) };
  }
});
const failed = ref(false);
watch(
  () => props.item,
  () => {
    failed.value = false;
  }
);
</script>
<template>
  <img
    class="resource-item-icon"
    :src="failed ? FALLBACK_ITEM_ICON : definition.iconPath"
    :alt="decorative ? '' : definition.name"
    :data-item-id="definition.id"
    decoding="async"
    @error="failed = true"
  />
</template>
<style scoped>
.resource-item-icon {
  display: block;
  width: 38px;
  height: 38px;
  flex: none;
  object-fit: contain;
  border-radius: 6px;
  background: #091a25;
}
</style>

<script setup lang="ts">
import type { MissingInput } from '@/models/machines/AutomationFlow';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import ResourceItemIcon from './ResourceItemIcon.vue';

defineProps<{ label: string; missing: MissingInput[] }>();
</script>

<template>
  <span class="shortage">
    <span v-for="(input, i) in missing" :key="input.itemId" class="ingredient">
      <span v-if="i">{{ input.alternative ? 'or' : '+' }}</span>
      <ResourceItemIcon :item="input.itemId" decorative />
      <span>{{ i ? input.quantity + ' ' + getItemDisplayName(input.itemId) : label }}</span>
    </span>
  </span>
</template>

<style scoped>
.shortage,
.ingredient {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.shortage {
  flex-wrap: wrap;
  column-gap: 6px;
}
.resource-item-icon {
  width: 22px;
  height: 22px;
}
</style>

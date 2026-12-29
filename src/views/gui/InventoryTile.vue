<script setup lang="ts">
import ResourceItemIcon from './ResourceItemIcon.vue';
import { FALLBACK_ITEM_ICON } from '@/models/inventory/ItemIconRegistry';
defineProps<{ id: string; name: string; quantity: number; icon?: string; decorative?: boolean }>();
</script>
<template>
  <span class="item-image-container" :class="{ decorative }">
    <img
      v-if="icon"
      :data-item-id="id"
      draggable="false"
      :src="icon"
      :alt="decorative ? '' : name"
      class="item-image"
      @error="
        (e) => {
          const image = e.target as HTMLImageElement;
          if (image.getAttribute('src') !== FALLBACK_ITEM_ICON) image.src = FALLBACK_ITEM_ICON;
        }
      "
    />
    <ResourceItemIcon
      v-else
      class="item-image"
      :item="id"
      :decorative="decorative"
      draggable="false"
    />
    <span v-if="quantity > 1 || decorative" class="item-quantity">{{ quantity }}</span>
    <slot />
  </span>
</template>
<style scoped>
.item-image-container {
  width: 100%;
  height: 100%;
  display: flex;
  justify-content: center;
  align-items: center;
  position: relative;
  z-index: 2;
  transform: translateZ(0);
}
.decorative {
  pointer-events: none;
}
.item-image {
  max-width: 80%;
  max-height: 80%;
  filter: drop-shadow(0 2px 4px #0008);
  user-select: none;
}
.item-image-container.decorative .item-image {
  width: 80%;
  height: 80%;
  object-fit: contain;
}
.item-quantity {
  position: absolute;
  top: 2px;
  left: 2px;
  background: #04101be6;
  color: white;
  font: 600 11px/16px system-ui;
  min-width: 16px;
  border-radius: 6px;
  text-align: center;
  padding: 0 3px;
  font-variant-numeric: tabular-nums;
}
</style>

<script setup lang="ts">
import { useTerrCControlStore } from '@/stores/terrCControlStore';
defineProps<{ id: string }>();
const control = useTerrCControlStore();
</script>
<template>
  <button
    type="button"
    data-testid="drive-terr-c"
    :aria-pressed="control.activeId === id"
    @click="control.open(id)"
  >
    Drive
  </button>
</template>
<style scoped>
button {
  white-space: nowrap;
  min-width: 60px;
  flex-shrink: 0;
}
</style>

<script setup lang="ts">
import WorldBuildIcon from './WorldBuildIcon.vue';
defineProps<{ kit: boolean; movable: boolean; locked: boolean }>();
defineEmits<{ repeat: []; move: [] }>();
</script>

<template>
  <div class="site-actions-row" role="group" aria-label="Construction actions">
    <button type="button" data-testid="place-another" :disabled="locked" @click="$emit('repeat')">
      <WorldBuildIcon name="place" />{{ kit ? 'Place kit' : 'Place another' }}
    </button>
    <button
      v-if="movable"
      type="button"
      data-testid="move-structure"
      :disabled="locked"
      @click="$emit('move')"
    >
      <WorldBuildIcon name="move" />Move
    </button>
  </div>
</template>

<style scoped>
.site-actions-row {
  display: flex;
  gap: 6px;
  padding: 5px 8px;
  border-top: 1px solid #365163;
}
.site-actions-row > button {
  flex: 1 0 auto;
  min-height: 44px;
}
</style>

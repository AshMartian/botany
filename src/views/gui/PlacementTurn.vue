<script setup lang="ts">
import WorldBuildIcon from './WorldBuildIcon.vue';
defineProps<{ disabled: boolean }>();
defineEmits<{ turn: [delta?: number] }>();
</script>
<template>
  <button type="button" :disabled="disabled" @click="$emit('turn')">
    <WorldBuildIcon name="rotate" />
    Rotate
  </button>
</template>

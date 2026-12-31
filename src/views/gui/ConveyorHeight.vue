<script setup lang="ts">
defineProps<{ index: number; height: number; ground: boolean; disabled: boolean }>();
defineEmits<{ height: [value?: number]; remove: [] }>();
</script>

<template>
  <div class="bend-height" role="group" :aria-label="'Bend ' + (index + 1) + ' height'">
    <output aria-live="polite"
      >Height {{ index + 1 }}<br />{{ ground ? 'Ground' : height.toFixed(2) + ' m' }}</output
    >
    <button
      type="button"
      :disabled="disabled"
      aria-label="Lower bend by 0.5 m"
      @click="$emit('height', height - 0.5)"
    >
      −0.5
    </button>
    <button
      type="button"
      :disabled="disabled"
      aria-label="Raise bend by 0.5 m"
      @click="$emit('height', height + 0.5)"
    >
      +0.5
    </button>
    <button type="button" :disabled="disabled || ground" @click="$emit('height')">Ground</button>
    <button type="button" :disabled="disabled" aria-label="Remove bend" @click="$emit('remove')">
      Remove
    </button>
  </div>
</template>

<style scoped>
.bend-height {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  font-size: 14px;
}
.bend-height output {
  min-width: 74px;
  flex: 1;
  color: #bae2ea;
  font-variant-numeric: tabular-nums;
}
.bend-height button[type='button'] {
  min-width: 44px;
  flex: 0 0 auto;
  padding-inline: 6px;
}
</style>

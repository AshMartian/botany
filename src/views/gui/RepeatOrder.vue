<script setup lang="ts">
defineProps<{ modelValue: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>();
</script>
<template>
  <label class="repeat-order">
    <input
      type="checkbox"
      :checked="modelValue"
      @change="emit('update:modelValue', ($event.target as HTMLInputElement).checked)"
    />
    Repeat while supplied
  </label>
</template>
<style scoped>
.repeat-order {
  grid-column: 1/-1;
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  min-height: 36px;
  font: 13px/1.4 system-ui;
  color: #c8e5ef;
}
.repeat-order input[type='checkbox'] {
  width: 18px;
  min-height: 18px;
  height: 18px;
  margin: 0;
  accent-color: #82e5c4;
  cursor: pointer;
}
</style>

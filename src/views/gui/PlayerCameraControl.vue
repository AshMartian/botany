<script setup lang="ts">
import { useAppStore } from '@/stores/appStore';
import { usePlayerCameraStore } from '@/stores/playerCameraStore';
import IconSelect, { type IconSelectOption, type IconSelectValue } from './IconSelect.vue';

const camera = usePlayerCameraStore();
const app = useAppStore();
const options: IconSelectOption[] = [
  { value: 'third-person', label: 'Third person', icon: 'portrait' },
  { value: 'first-person', label: 'First person', icon: 'helmet' },
];
function choose(value: IconSelectValue) {
  if (value === 'first-person' || value === 'third-person') void camera.setMode(value);
}
</script>

<template>
  <div class="player-camera-setting">
    <IconSelect
      label="Player camera"
      :model-value="camera.mode"
      :options="options"
      :busy="camera.saving"
      @update:model-value="choose"
    />
    <p v-if="camera.storageMessage" role="alert">{{ camera.storageMessage }}</p>
    <small v-else-if="!app.isMobile" class="shortcut"><kbd>V</kbd> Switch view on foot</small>
  </div>
</template>

<style scoped>
.player-camera-setting {
  margin-bottom: 20px;
}
.shortcut {
  display: block;
  margin-top: 6px;
  color: #acd2e2;
  font-size: 12px;
}
p {
  margin: 6px 0 0;
  color: #ffd1be;
  font-size: 14px;
}
</style>

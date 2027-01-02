<script setup lang="ts">
import IconSelect from './IconSelect.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import { useBuildViewStore } from '@/stores/buildViewStore';
defineProps<{ altitude: number }>();
const view = useBuildViewStore();
const options = [
  {
    value: 'off',
    label: 'Off',
    icon: 'cancel' as const,
    description: 'Free placement · no guides',
  },
  {
    value: 'guides',
    label: 'Guides',
    icon: 'grid' as const,
    description: '12 m cells · free placement',
  },
  {
    value: 'snap',
    label: 'Snap 3 m',
    icon: 'grid' as const,
    description: '12 m cells · 3 m subdivisions',
  },
];
</script>
<template>
  <IconSelect
    class="build-view"
    :model-value="view.grid"
    label="Build grid"
    :options="options"
    :busy="view.saving"
    :aria-label="'View · Build grid · ' + options.find((o) => o.value === view.grid)?.label"
    data-testid="build-grid-mode"
    @update:model-value="view.choose"
  >
    <template #trigger>
      <WorldBuildIcon :name="view.saving ? 'clock' : 'grid'" />
      <small>{{
        view.saving ? '…' : view.grid === 'snap' ? '3 m' : view.grid === 'off' ? 'Off' : '12 m'
      }}</small>
    </template>
    <template #footer>
      <p class="camera-reference">
        {{ altitude }} m altitude. Pan: WASD, arrows, right drag or two fingers. Orbit: middle drag
        or twist. Zoom: scroll or pinch. Terr-A follows.
      </p>
    </template>
  </IconSelect>
  <span v-if="view.saving" class="save-notice" role="status">Saving grid…</span>
  <span v-if="view.error" class="view-error" role="alert">{{ view.error }}</span>
</template>
<style scoped>
.build-view {
  flex: none;
  gap: 0;
}
.build-view :deep(.select-label) {
  display: none;
}
.build-view :deep(.select-trigger) {
  display: flex;
  flex-direction: column;
  gap: 0;
  color: inherit;
}
.build-view small {
  font-size: 14px;
  line-height: 16px;
}
.save-notice {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.camera-reference {
  font-size: 12px;
  line-height: 1.5;
  color: #b1c8ce;
  margin: 8px 12px;
}
.view-error {
  position: absolute;
  bottom: 100%;
  left: 0;
  max-width: 280px;
  padding: 8px;
  background: #102532;
  color: #ffd093;
}
</style>

<script setup lang="ts">
import ResourceItemIcon from './ResourceItemIcon.vue';
import type { WorldAction } from '@/stores/playerStore';
defineProps<{
  action: Pick<WorldAction, 'text' | 'displayText' | 'resourceItemId' | 'resourceDelta'>;
}>();
</script>
<template>
  <span class="action-label" :class="{ 'resource-label': action.resourceItemId }">
    <span>{{ action.displayText ?? action.text }}</span>
    <span v-if="action.resourceItemId" class="resource-token">
      <ResourceItemIcon
        :item="action.resourceItemId"
        decorative
        class="action-resource-icon"
        :title="action.text"
        :draggable="false"
      />
      <span
        v-if="action.resourceDelta"
        class="resource-quantity"
        :class="{ cost: action.resourceDelta < 0 }"
        :data-delta="action.resourceDelta"
        aria-hidden="true"
      >
        {{ action.resourceDelta > 0 ? '+' : '−' }}{{ Math.abs(action.resourceDelta) }}
      </span>
    </span>
  </span>
</template>
<style scoped>
.resource-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  max-width: 100%;
}
.resource-label > span:first-child {
  white-space: nowrap;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.resource-label :deep(.action-resource-icon) {
  display: inline-block;
  width: 24px;
  height: 24px;
  border-radius: 4px;
  vertical-align: middle;
}
.resource-token {
  position: relative;
  display: inline-flex;
  flex: none;
  margin-right: 7px;
}
.resource-quantity {
  position: absolute;
  top: -7px;
  right: -7px;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  min-width: 18px;
  height: 18px;
  padding: 0 3px;
  border-radius: 999px;
  background: #91edb6;
  color: #082b19;
  box-shadow: 0 0 0 1.5px #0b2230;
  font: 750 9px/1 system-ui;
  font-variant-numeric: tabular-nums;
}
.resource-quantity.cost {
  background: #ffd18a;
  color: #422709;
}
</style>

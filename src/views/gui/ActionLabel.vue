<script setup lang="ts">
import ResourceItemIcon from './ResourceItemIcon.vue';
import type { WorldAction } from '@/stores/playerStore';
import { computed, ref, watch } from 'vue';
import { resourceFeedback, resourceFeedbackKey } from '@/services/ActionFeedback';
const props = defineProps<{
  action: Pick<
    WorldAction,
    | 'key'
    | 'targetId'
    | 'text'
    | 'displayText'
    | 'resourceItemId'
    | 'resourceDelta'
    | 'resourceIntent'
  >;
}>();
const completion = computed(() => resourceFeedback.get(resourceFeedbackKey(props.action)));
const delta = computed(() => completion.value?.delta ?? props.action.resourceDelta);
const pulseOffset = ref(0);
watch(
  () => completion.value?.sequence,
  () => {
    pulseOffset.value = completion.value
      ? Math.max(0, Date.now() - completion.value.completedAt)
      : 0;
  },
  { immediate: true }
);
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
        v-if="delta"
        :key="completion ? 'completed-' + completion.sequence : 'preview'"
        class="resource-quantity"
        :class="{ cost: delta < 0, completed: !!completion }"
        :data-delta="delta"
        :data-phase="completion ? 'completed' : 'preview'"
        :data-sequence="completion?.sequence"
        :style="{ '--pulse-offset': -pulseOffset + 'ms' }"
        :title="
          (completion ? 'Completed: ' : 'Expected: ') + (delta > 0 ? '+' : '−') + Math.abs(delta)
        "
        aria-hidden="true"
      >
        {{ delta > 0 ? '+' : '−' }}{{ Math.abs(delta) }}
      </span>
    </span>
  </span>
</template>
<style scoped>
.resource-label {
  display: inline-flex;
  align-items: center;
  gap: clamp(8px, 1.2vw, 18px);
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
  --badge-glow: #91edb660;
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
  opacity: 0.8;
}
.resource-quantity.cost {
  --badge-glow: #ffd18a60;
  background: #ffd18a;
  color: #422709;
}
.resource-quantity.completed {
  opacity: 1;
  animation: resource-completed 450ms ease-out var(--pulse-offset, 0ms);
}
@keyframes resource-completed {
  0% {
    transform: scale(0.85);
  }
  40% {
    transform: scale(1.3);
    box-shadow:
      0 0 0 1.5px #0b2230,
      0 0 0 6px var(--badge-glow);
  }
  100% {
    transform: scale(1);
  }
}
@media (min-width: 641px) {
  .resource-label {
    width: 100%;
    justify-content: space-between;
  }
  .resource-label :deep(.action-resource-icon) {
    width: 30px;
    height: 30px;
  }
  .resource-quantity {
    min-width: 20px;
    height: 20px;
    font-size: 10px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .resource-quantity.completed {
    animation: none;
    outline: 2px solid currentColor;
    outline-offset: 1px;
  }
}
</style>

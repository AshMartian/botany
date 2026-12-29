<script setup lang="ts">
import type { WorldAction } from '@/stores/playerStore';
import { actionFeedback, actionCooldown, actionIdentity } from '@/services/ActionFeedback';
import { computed, ref, watch } from 'vue';
const props = defineProps<{
  action: Pick<WorldAction, 'key' | 'text' | 'targetId' | 'cooldown'>;
}>();
const feedback = computed(() => actionCooldown(props.action));
const elapsedAtMount = ref(0);
watch(
  () => feedback.value.sequence + ':' + feedback.value.durationMs,
  () => {
    elapsedAtMount.value = Math.max(0, feedback.value.durationMs - feedback.value.remainingMs);
  },
  { immediate: true }
);
</script>
<template>
  <span class="action-feedback" aria-hidden="true">
    <span
      v-if="feedback.remainingMs > 0"
      :key="'fill-' + feedback.sequence"
      class="action-cooldown-fill"
      :style="{
        '--cooldown-duration': feedback.durationMs + 'ms',
        '--cooldown-offset': -elapsedAtMount + 'ms',
        '--cooldown-progress': 1 - feedback.remainingMs / feedback.durationMs,
      }"
    />
    <span
      v-if="
        actionFeedback.identity === actionIdentity(action) &&
        actionFeedback.remainingMs > actionFeedback.durationMs - 320
      "
      :key="'glow-' + actionFeedback.sequence"
      class="action-executed-glow"
    />
  </span>
</template>
<style scoped>
.action-feedback {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  overflow: hidden;
  pointer-events: none;
}
.action-cooldown-fill {
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, #72f4dd24, #a7fff14d);
  border-right: 1px solid #bcfff39c;
  transform-origin: left;
  animation: action-cooldown var(--cooldown-duration) linear var(--cooldown-offset) both;
}
.action-executed-glow {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  animation: action-executed 320ms ease-out both;
}
@keyframes action-executed {
  from {
    background: #9bffdf66;
    box-shadow:
      inset 0 0 0 2px #caffec,
      inset 0 0 18px #96ffe2a0;
  }
  to {
    background: transparent;
    box-shadow: inset 0 0 0 0 transparent;
  }
}
@keyframes action-cooldown {
  from {
    transform: scaleX(0);
  }
  to {
    transform: scaleX(1);
  }
}
@media (prefers-reduced-motion: reduce) {
  .action-cooldown-fill {
    animation: none;
    transform: scaleX(var(--cooldown-progress));
  }
  .action-executed-glow {
    animation-duration: 100ms;
  }
}
</style>

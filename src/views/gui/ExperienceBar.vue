<script setup lang="ts">
import { computed } from 'vue';
import { useColonyStore } from '@/stores/colonyStore';
import { useGuidanceStore } from '@/stores/guidanceStore';

const colony = useColonyStore(),
  guidance = useGuidanceStore();
const progress = computed(() => colony.progress);
const label = computed(
  () =>
    `Level ${colony.level} · ${progress.value.current} / ${progress.value.required} XP toward level ${colony.level + 1}`
);
</script>
<template>
  <button
    class="experience no_focus_game"
    data-testid="xp-bar"
    :aria-label="'Open progression. ' + label"
    @pointerdown.stop
    @click.stop="guidance.openProgress()"
  >
    <span
      class="xp-track"
      role="progressbar"
      aria-label="Level experience"
      :aria-valuenow="progress.current"
      :aria-valuemax="progress.required"
      aria-valuemin="0"
    >
      <span
        class="fill"
        :style="{ width: (100 * progress.current) / progress.required + '%' }"
      ></span>
      <i v-for="n in 10" :key="n" :style="{ right: (10 - n) * 10 + '%' }"></i>
    </span>
    <span role="tooltip">{{ label }}</span>
  </button>
</template>
<style scoped>
.experience {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 109;
  width: 100%;
  height: 14px;
  background: transparent;
  padding: 0;
  border: 0;
  cursor: pointer;
  display: block;
  color: #e0f8ff;
  font:
    12px/1.4 system-ui,
    sans-serif;
}
.xp-track {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: 6px;
  background: #596570;
  box-shadow: 0 -1px 4px #07172580;
  overflow: hidden;
}
/* The strip stays tappable across the screen. Its larger target sits beside the tools. */
@media (pointer: coarse) {
  .experience {
    left: auto;
    right: var(--belt-edge);
    width: 44px;
    height: 44px;
    bottom: env(safe-area-inset-bottom);
  }
  .experience::before {
    content: '';
    position: fixed;
    left: 0;
    right: 0;
    bottom: env(safe-area-inset-bottom);
    height: 12px;
  }
  .experience .xp-track {
    position: fixed;
    bottom: env(safe-area-inset-bottom);
  }
  .experience [role='tooltip'] {
    position: fixed;
    bottom: calc(var(--belt-bottom) + 60px);
  }
}
.fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  background: #72dfff;
}
i {
  position: absolute;
  height: 100%;
  width: 2px;
  background: #0a2030;
  opacity: 0.5;
}
[role='tooltip'] {
  display: none;
  position: absolute;
  left: 50%;
  bottom: 13px;
  transform: translateX(-50%);
  border-radius: 7px;
  padding: 7px 12px;
  background: #0c2334;
  border: 1px solid #6099b3;
  white-space: nowrap;
  pointer-events: none;
}
.experience:hover [role='tooltip'],
.experience:focus-visible [role='tooltip'] {
  display: block;
}
@media (prefers-reduced-motion: no-preference) {
  .fill {
    transition: width 0.3s ease-out;
  }
}
</style>

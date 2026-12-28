<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { useColonyStore } from '@/stores/colonyStore';
import { resourceReceipt } from '@/services/ActionFeedback';
import ResourceItemIcon from './ResourceItemIcon.vue';

const colony = useColonyStore();
type Flare = { id: number; value: number; item?: string };
const xp = ref<Flare[]>([]);
const resources = ref<Flare[]>([]);
const timers = new Set<ReturnType<typeof setTimeout>>();
let sequence = 0;
function add(list: typeof xp, value: number, item?: string) {
  const flare = { id: ++sequence, value, item };
  list.value = [...list.value.slice(-7), flare];
  const timer = setTimeout(() => {
    list.value = list.value.filter((entry) => entry.id !== flare.id);
    timers.delete(timer);
  }, 2000);
  timers.add(timer);
}
watch(() => colony.lifetimeXP, (current, previous) => {
  if (current > previous) add(xp, current - previous);
}, { flush: 'sync' });
watch(() => resourceReceipt.sequence, () => {
  const receipt = resourceReceipt.action;
  if (receipt?.resourceItemId && (receipt.resourceDelta ?? 0) > 0)
    add(resources, receipt.resourceDelta!, receipt.resourceItemId);
}, { flush: 'sync' });
onBeforeUnmount(() => timers.forEach(clearTimeout));
</script>

<template>
  <div class="reward-flare" aria-hidden="true" data-testid="reward-flare">
    <div v-for="entry in xp" :key="'xp' + entry.id" class="xp-flare" data-testid="xp-flare">+{{ entry.value }} XP</div>
    <div v-for="entry in resources" :key="'resource' + entry.id" class="resource-flight" data-testid="resource-flare">
      <div class="resource-arc"><ResourceItemIcon :item="entry.item!" decorative /></div>
    </div>
  </div>
</template>

<style scoped>
.reward-flare { position: fixed; inset: 0; z-index: 150; pointer-events: none; overflow: hidden; }
.xp-flare {
  position: absolute; left: max(24px, env(safe-area-inset-left)); bottom: max(12px, env(safe-area-inset-bottom));
  color: #a7ffd8; font: 800 clamp(20px, 3vw, 28px)/1 system-ui, sans-serif;
  text-shadow: 0 2px 5px #09272b, 0 0 14px #41dba9; animation: xp-rise 2s ease-out both;
}
.resource-flight {
  position: absolute; top: 46%; right: clamp(100px, 17vw, 250px);
  animation: fly-right 1.65s ease-in both;
}
.resource-arc { animation: fly-down 1.65s cubic-bezier(.35, 0, .8, .5) both; }
.resource-arc :deep(.resource-item-icon) {
  width: clamp(64px, 9vw, 96px); height: clamp(64px, 9vw, 96px); background: transparent;
  filter: drop-shadow(0 4px 10px #001b26) drop-shadow(0 0 12px #83eddfaa);
}
@keyframes xp-rise { 0% { opacity: 0; transform: translateY(22px); } 15% { opacity: 1; } 70% { opacity: 1; } 100% { opacity: 0; transform: translateY(-100px); } }
@keyframes fly-right { 0% { opacity: 0; transform: translateX(0) scale(.8); } 20% { opacity: 1; } 75% { opacity: 1; } 100% { opacity: 0; transform: translateX(clamp(65px, 12vw, 190px)) scale(.35); } }
@keyframes fly-down { from { transform: translateY(0); } to { transform: translateY(calc(50dvh - 60px - env(safe-area-inset-bottom))); } }
@media (prefers-reduced-motion: reduce) {
  .xp-flare { animation-name: reduced-flare; }
  .resource-flight { animation-name: reduced-flare; }
  .resource-arc { animation: none; }
  @keyframes reduced-flare { 0%, 100% { opacity: 0; } 20%, 75% { opacity: 1; } }
}
</style>

<script setup lang="ts">
import { ref, watchPostEffect } from 'vue';
import type { blockedFlowHint } from '@/models/machines/ConnectionReadout';
import FlowShortage from './FlowShortage.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{
  hint: NonNullable<ReturnType<typeof blockedFlowHint>>;
  target: string;
  revision: number;
  open: boolean;
  summaryShown: boolean;
}>();
const panel = ref<HTMLElement>();

// Leave every hit target in place. Measure after the name expands and try the
// four sides of the pin, then the edges of the map in a crowded viewport.
watchPostEffect(() => {
  props.revision;
  props.hint;
  const el = panel.value;
  const world = el?.closest('.world');
  if (!el || !world) return;
  const target = props.open
    ? world.querySelector('[data-flow="' + CSS.escape(props.target) + '"]')
    : world.querySelector('.surface .pin.lit');
  const flowButton = world.querySelector('.flow-toggle')?.getBoundingClientRect();
  const box =
    target?.getBoundingClientRect() ??
    flowButton ??
    world.querySelector('.flow-dock')?.getBoundingClientRect();
  if (!box) return;
  const gap = 9;
  const top =
    (world.querySelector('.world-toolbar header')?.getBoundingClientRect().bottom ?? 0) + gap;
  const { width, height } = el.getBoundingClientRect();
  const middle = (box.left + box.right - width) / 2;
  const center = (box.top + box.bottom - height) / 2;
  const right = innerWidth - width - gap,
    bottom = innerHeight - height - gap;
  const obstacles = Array.from(
    world.querySelectorAll(
      '.pin:not(.muted), .leaders g:not(.muted) circle, .flow-card, .flow-toggle, .flow-dock, .command-panel, .navigation'
    ),
    (node) => node.getBoundingClientRect()
  ).filter((r) => r.width && r.height);
  let best = Infinity;
  for (const [left, y] of [
    [middle, box.top - height - gap],
    [middle, box.bottom + gap],
    [box.left - width - gap, center],
    [box.right + gap, center],
    // A wrapped endpoint name may no longer fit between the toolbar and Flow.
    [middle, flowButton ? flowButton.bottom + gap : top],
    [middle, top],
    [gap, top],
    [right, top],
    [gap, bottom],
    [right, bottom],
  ]) {
    const x = Math.max(gap, Math.min(right, left)),
      t = Math.max(top, Math.min(bottom, y));
    let score = Math.hypot(x - middle, t - center);
    for (const r of obstacles) {
      const dx = Math.min(x + width, r.right + 5) - Math.max(x, r.left - 5);
      const dy = Math.min(t + height, r.bottom + 5) - Math.max(t, r.top - 5);
      if (dx > 0 && dy > 0) score += dx * dy * 10;
    }
    if (score >= best) continue;
    best = score;
    el.style.left = x + 'px';
    el.style.top = t + 'px';
  }
});
</script>
<template>
  <div ref="panel" id="drone-blockage" role="tooltip" :data-target="target">
    <strong>
      <WorldBuildIcon name="warning" />
      <FlowShortage v-if="hint.missing" :label="hint.label" :missing="hint.missing" />
      <template v-else>{{
        summaryShown ? hint.context || hint.detail || hint.label : hint.label
      }}</template>
      <small v-if="hint.more">+{{ hint.more }} more</small>
    </strong>
    <div v-if="hint.context && (!summaryShown || hint.missing)" class="context">
      {{ hint.context }}
    </div>
    <div v-if="hint.detail && (!summaryShown || hint.missing || hint.context)">
      {{ hint.detail }}
    </div>
  </div>
</template>
<style scoped>
#drone-blockage {
  position: absolute;
  pointer-events: none;
  z-index: 4;
  box-sizing: border-box;
  width: max-content;
  max-width: min(322px, calc(100vw - 18px));
  padding: 8px 11px;
  border: 1px solid #bd8b57;
  border-left: 3px solid #ffb076;
  border-radius: 8px;
  color: #ecf4f7;
  background: #0c202ef7;
  box-shadow: 0 2px 9px #0006;
  font-size: 13px;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
#drone-blockage strong {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #ffb076;
  --build-icon-color: currentColor;
}
strong :deep(.build-icon) {
  width: 16px;
  height: 16px;
  flex: none;
}
small {
  margin-left: auto;
  white-space: nowrap;
}
.context {
  color: #b9d1e1;
}
</style>

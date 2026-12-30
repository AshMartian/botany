<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, ref, watch } from 'vue';
import { useProductionStore } from '@/stores/productionStore';
import { progress, stages, labSeconds, discoveryXP } from '@/models/biology/Botany';
const Atlas = defineAsyncComponent(() => import('./BotanicalAtlas.vue'));
const props = defineProps<{ id: string }>();
const store = useProductionStore();
const stats = computed(() => progress(store.data.biology));
const count = computed(() => Object.keys(store.data.biology?.botany?.species ?? {}).length);
const opened = ref(false),
  notice = ref('');
let clear: number | undefined;
watch(
  () => stats.value.xp,
  (xp, last) => {
    const previous = stages.filter((s) => s.xp <= last).length;
    const gain = xp - last;
    const level = stats.value.level;
    if (gain <= 0 || (gain < discoveryXP && level === previous)) return;
    notice.value =
      '+' +
      gain +
      ' Bio XP · ' +
      (level > previous
        ? 'Level ' + level + ' · ' + stats.value.stage.label + ' unlocked'
        : 'New species');
    window.clearTimeout(clear);
    clear = window.setTimeout(() => (notice.value = ''), 4400);
  }
);
onBeforeUnmount(() => window.clearTimeout(clear));
</script>
<template>
  <section class="bio-xp" aria-label="Bio level">
    <div class="row">
      <strong>Bio level {{ stats.level }}</strong
      ><span>{{ stats.xp }} {{ stats.next ? '/ ' + stats.next.xp : '' }} XP</span>
    </div>
    <div
      role="progressbar"
      aria-label="Bio XP"
      :aria-valuenow="stats.xp"
      :aria-valuemax="stats.next?.xp ?? stats.xp"
    >
      <i :style="{ width: stats.fraction * 100 + '%' }" />
    </div>
    <div class="next">{{ stats.next ? 'Next · ' + stats.next.label : 'All traits unlocked' }}</div>
    <details>
      <summary>Level rewards</summary>
      <div class="help">
        +{{ discoveryXP }} XP per new species. Each powered lab with a researcher earns 1 XP every
        {{ labSeconds }} seconds. Outdoor planting unlocks at Bio 1 for pioneers, 3 for flowers and
        fungi, 5 for vines and 7 for trees.
      </div>
      <div
        v-for="(stage, i) in stages"
        :key="i"
        class="row reward"
        :class="{ earned: stats.level > i || i <= stats.controls }"
      >
        <span>{{ i + 1 }} &nbsp; {{ stage.label }}</span
        ><span>{{ stats.level > i || i <= stats.controls ? '✓' : stage.xp + ' XP' }}</span>
      </div>
    </details>
    <button class="book" type="button" @click="opened = true">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M12 6C8 3 5 4 2 4v15c3-1 6-1 10 1 4-2 7-2 10-1V4c-3 0-6-1-10 2v14M5 8l4 1M5 12l4 1m6-4 4-1m-4 5 4-1"
        />
      </svg>
      Botanical encyclopedia <span>{{ count }} ›</span>
    </button>
    <Atlas v-if="opened" :id="props.id" @close="opened = false" />
    <Teleport to="body"
      ><div v-if="notice" class="bio-award" :key="notice" role="status">
        ✦ &nbsp;{{ notice }}
      </div></Teleport
    >
  </section>
</template>
<style scoped>
.bio-xp {
  padding: 12px;
  margin: 9px 0 12px;
  border: 1px solid #40665d;
  border-radius: 12px;
  background: linear-gradient(130deg, #183533, #102427);
  font: 13px/1.4 system-ui;
  color: #dcf7ec;
}
.row,
.bio-xp .book {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
}
strong {
  font-size: 15px;
  color: #a3f5cd;
}
.row > span:last-child {
  font-variant-numeric: tabular-nums;
  color: #bfe6db;
}
[role='progressbar'] {
  background: #061d1e;
  border-radius: 5px;
  height: 6px;
  overflow: hidden;
  margin: 8px 0;
}
i {
  display: block;
  height: 100%;
  background: linear-gradient(90deg, #40ae90, #c5ff96);
  transition: width 0.45s ease;
}
.next,
.help,
.reward {
  font-size: 12px;
}
details {
  margin-top: 5px;
}
summary {
  color: #99c9bc;
  cursor: pointer;
  font-size: 12px;
}
.help {
  margin: 7px 0;
  color: #bfd8ce;
}
.reward {
  padding: 3px 0;
  color: #91aba9;
}
.earned {
  color: #96f1c4;
}
.bio-xp .book {
  background: #203f3d;
  border: 1px solid #558878;
  font: 600 13px/1.3 system-ui;
  color: #d6ffee;
  border-radius: 8px;
  padding: 10px;
  width: 100%;
  cursor: pointer;
  justify-content: start;
  margin-top: 10px;
}
.book span {
  margin-left: auto;
  color: #9eedcd;
}
.book svg {
  width: 17px;
  height: 17px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
}
.book:hover {
  background: #2c544a;
}
.bio-award {
  position: fixed;
  top: max(7vh, 32px);
  left: 50%;
  transform: translateX(-50%);
  pointer-events: none;
  z-index: 100000;
  background: #10342ef7;
  border: 1px solid #a3eabc;
  padding: 14px 22px;
  color: #caffcf;
  font: 600 16px/1.4 system-ui;
  border-radius: 12px;
  box-shadow:
    0 14px 48px #0006,
    0 0 22px #aaffb026;
  width: max-content;
  max-width: 90vw;
  text-align: center;
}
@media (prefers-reduced-motion: no-preference) {
  .bio-award {
    animation: arrival 0.34s ease-out both;
  }
  @keyframes arrival {
    from {
      opacity: 0;
      transform: translate(-50%, 14px) scale(0.94);
    }
  }
}
</style>

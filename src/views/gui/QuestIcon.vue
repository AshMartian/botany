<script setup lang="ts">
import { computed } from 'vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
const props = defineProps<{ id: string }>();
const items: Record<string, string> = {
  'borer-cutter-disc': 'cutter_disc',
  'borer-crawler-drive': 'crawler_drive',
  'borer-guidance-array': 'guidance_array',
  'borer-kit': 'borer_kit',
};
const symbol = computed(() => {
  const id = props.id;
  if (id === 'first-wire') return 'wire';
  if (id === 'grid-reserve') return 'power';
  if (id === 'borer-workshop') return 'power';
  if (id === 'borer-auto') return 'survey';
  if (id === 'borer-freight') return 'rover';
  if (/^borer-|^ore-|excavation|field-tools/.test(id))
    return id === 'ore-survey' ? 'survey' : 'auger';

  if (/water|ice-access|polar|refill/.test(id)) return 'ice';
  if (/^replace:|service|recycling/.test(id)) return 'build';
  if (/housing|recreation/.test(id)) return 'home';
  if (/arrival/.test(id)) return 'portrait';
  if (/logistics|trade/.test(id)) return 'rover';
  if (/power/.test(id)) return 'power';
  if (/replicator|refinery|processing/.test(id)) return 'assembler';
  if (/lab|study|splice|atmospheric/.test(id)) return 'mix';
  if (/gather|foundation/.test(id)) return 'terrain';
  if (id === 'storage') return 'cargo';
  if (id === 'landing') return 'orbit';
  return 'leaf';
});
</script>
<template>
  <span class="quest-emblem" :class="symbol"
    ><ResourceItemIcon v-if="items[id]" :item="items[id]" decorative />
    <WorldBuildIcon v-else :name="symbol"
  /></span>
</template>
<style scoped>
.quest-emblem img {
  width: 28px;
  height: 28px;
}
.quest-emblem {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 34px;
  height: 34px;
  border-radius: 9px;
  color: #79ddff;
  background: color-mix(in srgb, currentColor 11%, transparent);
  border: 1px solid color-mix(in srgb, currentColor 24%, transparent);
}
.quest-emblem.terrain,
.quest-emblem.auger,
.quest-emblem.power,
.quest-emblem.build {
  color: #ffc26f;
}
.quest-emblem.mix,
.quest-emblem.orbit,
.quest-emblem.survey {
  color: #d2abff;
}
.quest-emblem.leaf,
.quest-emblem.home,
.quest-emblem.portrait {
  color: #8ce9a1;
}
</style>

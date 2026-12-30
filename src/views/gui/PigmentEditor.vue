<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  defaultLight,
  lights,
  palette,
  parts,
  patterns,
  type Part,
  type PlantArt,
  type Gradient,
  type Glow,
} from '@/models/biology/PlantArt';
import { kindOf, originKinds, type FlowerGenes } from '@/models/biology/FlowerGenes';
const props = defineProps<{
  level: number;
  genes: FlowerGenes;
  changes?: PlantArt;
  disabled: boolean;
}>();
const emit = defineEmits<{ change: [art?: PlantArt] }>();
const choice = ref<Part | 'glow'>('flower');
const tabs = [...parts, 'glow'] as const;
const labels = { flower: 'Bloom', leaf: 'Leaf', stem: 'Stem', glow: 'Glow' };
const stops = ['start', 'mid', 'end'] as const;
const target = computed(() => (choice.value === 'glow' ? 'flower' : choice.value));
const current = computed(() => props.genes.art?.[target.value] ?? palette[target.value]);
const light = computed<Glow>(() => props.genes.art?.glow ?? { target: 'all', pattern: 'off' });
const band = computed(() => {
  const g = current.value;
  return 'linear-gradient(to right,' + g.start + ',' + g.mid + ' ' + g.pivot + '%,' + g.end + ')';
});
const missing = computed(() => {
  const kinds = originKinds(props.genes);
  const part = choice.value === 'glow' ? light.value.target : choice.value;
  if (part === 'flower' && !kinds.some((k) => k === 'flower' || k === 'mushroom'))
    return 'Cross with a flower or mushroom to express this trait.';
  if (
    part === 'leaf' &&
    kindOf(props.genes) === 'mushroom' &&
    !kinds.some((k) => k === 'tree' || k === 'vine')
  )
    return 'Add tree or vine ancestry to express leaf traits.';
  return '';
});
watch(
  () => props.level,
  (level) => {
    if (level < tabs.indexOf(choice.value) + 5) choice.value = 'flower';
  }
);
function pigment(edit: Partial<Gradient>) {
  emit('change', { ...props.changes, [target.value]: { ...current.value, ...edit } });
}
function glow(edit: Partial<Glow>) {
  const next = { ...light.value, ...edit };
  if (props.level < 9) delete next.color;
  emit('change', { ...props.changes, glow: next });
}
function reset() {
  const changes = { ...props.changes };
  delete changes[choice.value];
  emit('change', Object.keys(changes).length ? changes : undefined);
}
</script>
<template>
  <fieldset class="paint" :disabled="disabled">
    <legend>Colour &amp; light</legend>
    <div class="chips tabs">
      <button
        type="button"
        v-for="(tab, i) in tabs"
        :key="tab"
        :disabled="level < i + 5"
        :aria-pressed="choice === tab"
        @click="choice = tab"
      >
        {{ labels[tab] }}<small v-if="level < i + 5">Lv {{ i + 5 }}</small>
      </button>
    </div>
    <p v-if="missing">{{ missing }}</p>
    <template v-if="choice !== 'glow'">
      <div class="barrow">
        <b>{{
          choice === 'flower' ? 'Flowers & caps' : choice === 'stem' ? 'Stems & roots' : 'Leaves'
        }}</b>
        <button v-if="!genes.art?.[target]" type="button" class="plain" @click="pigment({})">
          Apply palette
        </button>
        <button v-else type="button" class="plain" :disabled="!changes?.[target]" @click="reset">
          Inherit
        </button>
      </div>
      <input
        class="ramp"
        :style="{ background: band }"
        type="range"
        min="5"
        max="95"
        :value="current.pivot"
        :aria-label="labels[choice] + ' gradient midpoint'"
        :aria-valuetext="current.pivot + '%'"
        @input="pigment({ pivot: ($event.target as HTMLInputElement).valueAsNumber })"
      />
      <div class="colors">
        <label v-for="stop in stops" :key="stop">
          <input
            type="color"
            :value="current[stop]"
            :aria-label="labels[choice] + ' ' + stop + ' colour'"
            @input="pigment({ [stop]: ($event.target as HTMLInputElement).value })"
          />
          {{ stop === 'mid' ? current.pivot + '%' : stop }}</label
        >
      </div>
      <div class="chips">
        <button
          type="button"
          v-for="pattern in patterns"
          :key="pattern"
          :aria-pressed="current.pattern === pattern"
          @click="pigment({ pattern })"
        >
          {{ pattern }}
        </button>
      </div>
    </template>
    <template v-else>
      <div class="barrow">
        <b>Bioluminescence</b
        ><button type="button" class="plain" :disabled="!changes?.glow" @click="reset">
          Inherit
        </button>
      </div>
      <label
        >Emit from
        <select
          :value="light.target"
          @change="glow({ target: ($event.target as HTMLSelectElement).value as Glow['target'] })"
        >
          <option value="all">Whole plant</option>
          <option value="flower">Flowers &amp; caps</option>
          <option value="leaf">Leaves</option>
          <option value="stem">Stems &amp; roots</option>
        </select></label
      >
      <div class="chips glow">
        <button
          type="button"
          v-for="pattern in lights"
          :key="pattern"
          :aria-pressed="light.pattern === pattern"
          @click="glow({ pattern })"
        >
          {{ pattern }}
        </button>
      </div>
      <label
        ><input
          type="color"
          :disabled="level < 9 || light.pattern === 'off'"
          :value="light.color ?? defaultLight"
          aria-label="Glow colour"
          @input="glow({ color: ($event.target as HTMLInputElement).value })"
        />Glow colour {{ level < 9 ? '· Lv 9' : '' }}</label
      >
    </template>
  </fieldset>
</template>
<style scoped>
.paint {
  display: grid;
  gap: 9px;
  min-width: 0;
  border: 1px solid #42605d;
  border-radius: 10px;
  margin: 0;
  padding: 9px;
  color: #cfede5;
  font: 12px/1.4 system-ui;
}
legend,
b {
  font-size: 13px;
  font-weight: 600;
}
legend {
  padding: 0 6px;
}
.colors,
.barrow,
.chips,
label {
  display: flex;
  align-items: center;
  gap: 5px;
  justify-content: space-between;
}
.chips {
  gap: 3px;
  flex-wrap: wrap;
}
.paint button,
.paint select {
  min-width: 0;
  min-height: 32px;
  padding: 4px;
  border-radius: 6px;
  background: #112628;
  border: 1px solid #35504c;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.chips button {
  flex: 1;
  text-transform: capitalize;
}
.chips button[aria-pressed='true'] {
  color: #abffd3;
  background: #264d42;
  border-color: #7acaa4;
}
.paint :disabled {
  opacity: 0.58;
  cursor: default;
}
.tabs button {
  display: inline-flex;
  justify-content: center;
  align-items: baseline;
  gap: 4px;
  white-space: nowrap;
  flex: 1 0 max-content;
}
.tabs small {
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.paint .plain {
  border: 0;
  background: none;
  color: #9aedc8;
  min-height: 24px;
}
.paint input.ramp {
  height: 20px;
  appearance: none;
  border-radius: 5px;
  margin: 0;
  width: 100%;
  cursor: ew-resize;
  border: 1px solid #a6cabe66;
}
.ramp::-webkit-slider-thumb {
  appearance: none;
  width: 9px;
  height: 24px;
  border: 2px solid #fff;
  background: #102e3188;
  border-radius: 6px;
  box-shadow: 0 1px 5px #0006;
}
label {
  justify-content: start;
  text-transform: capitalize;
}
.paint input[type='color'] {
  width: 32px;
  height: 29px;
  cursor: pointer;
  padding: 0;
  border: 1px solid #8cafa5;
  border-radius: 6px;
  background: none;
  overflow: hidden;
}
input[type='color']::-webkit-color-swatch-wrapper {
  padding: 0;
}
input[type='color']::-webkit-color-swatch {
  border: 0;
}
.paint select {
  margin-left: auto;
  padding: 6px;
}
p {
  margin: 0;
  color: #ebcf97;
}
</style>

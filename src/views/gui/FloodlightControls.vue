<script setup lang="ts">
import { computed, onBeforeUnmount } from 'vue';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import { useFloodlightStore } from '@/stores/floodlightStore';
import { floodlightSettings } from '@/models/building/FloodlightSpec';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{ site: PlacedBuildingData }>();
const editor = useFloodlightStore();
const config = computed(() => editor.settings(props.site));
const modes = { auto: 'Auto', on: 'On', off: 'Off' } as const;
const colors = [
  [floodlightSettings().color, 'Warm white'],
  ['#edfbff', 'Cool white'],
  ['#65d6ff', 'Ice blue'],
  ['#75ffb8', 'Mint'],
  ['#ff7952', 'Coral'],
  ['#d199ff', 'Violet'],
];
const ranges = [
  { key: 'strength', label: 'Brightness', scale: 100, unit: '%', min: 0, max: 100 },
  { key: 'yaw', label: 'Turn', scale: 1, unit: '°', min: -180, max: 180 },
  { key: 'tilt', label: 'Tilt', scale: 1, unit: '°', min: 0, max: 65 },
] as const;
function value(e: Event) {
  return (e.target as HTMLInputElement).value;
}
onBeforeUnmount(() => editor.cancel(props.site.id));
</script>

<template>
  <fieldset class="beam-settings" :disabled="editor.pending" aria-label="Floodlight settings">
    <div class="beam-head">
      <strong>Floodlight</strong>
      <button
        type="button"
        title="Reset floodlight settings"
        aria-label="Reset floodlight settings"
        @click="editor.apply(site, floodlightSettings())"
      >
        <WorldBuildIcon name="reset" />
      </button>
    </div>
    <div class="modes" role="group" aria-label="Lighting mode">
      <button
        v-for="(label, mode) in modes"
        :key="mode"
        type="button"
        :aria-pressed="config.mode === mode"
        @click="editor.apply(site, { mode })"
      >
        {{ label }}
      </button>
    </div>
    <small v-if="config.mode === 'auto'">Dusk to dawn and in heavy dust</small>
    <div class="colors" role="group" aria-label="Light color">
      <button
        v-for="[hex, name] in colors"
        :key="hex"
        :title="name"
        :aria-label="name"
        :aria-pressed="config.color.toLowerCase() === hex.toLowerCase()"
        type="button"
        @click="editor.apply(site, { color: hex })"
      >
        <span :style="{ backgroundColor: hex }" />
      </button>
      <input
        type="color"
        aria-label="Custom light color"
        title="Custom light color"
        :value="config.color"
        @input="editor.preview(site, { color: value($event) })"
        @change="editor.apply(site, { color: value($event) })"
      />
    </div>
    <label v-for="r in ranges" :key="r.key">
      {{ r.label }}
      <input
        type="range"
        :aria-label="r.label"
        :min="r.min"
        :max="r.max"
        :value="Math.round(config[r.key] * r.scale)"
        @input="editor.preview(site, { [r.key]: Number(value($event)) / r.scale })"
        @change="editor.apply(site)"
        @pointercancel="editor.cancel(site.id)"
      />
      <span>{{ Math.round(config[r.key] * r.scale) }}{{ r.unit }}</span>
    </label>
    <small v-if="editor.failedId === site.id" role="alert"
      >Couldn’t save light settings. Try again.</small
    >
  </fieldset>
</template>
<style scoped>
.beam-settings {
  display: grid;
  gap: 4px;
  margin: 0;
  padding: 0 0 10px;
  min-width: 0;
  border: 0;
  border-bottom: 1px solid #325469;
  color: #e4f4fc;
}
.beam-head,
.colors,
.modes {
  display: flex;
  align-items: center;
  gap: 4px;
}
.beam-head strong {
  margin-right: auto;
}
small {
  color: #b6d2de;
  font-size: 12px;
}
.beam-head button,
.colors button,
input[type='color'] {
  display: grid;
  place-items: center;
  min-width: 44px;
  width: 44px;
  height: 44px;
  padding: 3px;
}
button,
input[type='color'] {
  border: 1px solid #41637b;
  border-radius: 7px;
  background: #122d40;
  color: inherit;
  cursor: pointer;
  box-sizing: border-box;
}
.colors,
.modes {
  flex-wrap: wrap;
}
.colors button {
  background: none;
  border-color: transparent;
  flex: 1;
}
.colors span {
  height: 24px;
  width: 24px;
  border-radius: 50%;
}
button:hover,
button[aria-pressed='true'] {
  border-color: #78e7ff;
  color: #85ebff;
  background: #194659;
}
.modes button {
  padding: 2px 5px;
  flex: 1 0 auto;
  font: inherit;
}
label {
  display: grid;
  grid-template-columns: 6em 1fr 3em;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}
label span {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
input[type='range'] {
  width: 100%;
  min-width: 0;
  margin: 0;
  accent-color: #80e4f9;
  cursor: pointer;
}
[role='alert'] {
  color: #ffb68c;
}
</style>

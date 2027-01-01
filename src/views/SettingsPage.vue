<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useAppStore } from '@/stores/appStore';
import { usePerformanceStore } from '@/stores/performanceStore';
import { resolveQuality } from '@/models/performance/QualityProfiles';
import MachineControls from './gui/MachineControls.vue';
import WorldBuildIcon from './gui/WorldBuildIcon.vue';
import PlayerCameraControl from './gui/PlayerCameraControl.vue';

const props = defineProps<{ inMission?: boolean }>();
const emit = defineEmits<{ back: [] }>();
const app = useAppStore();
const performance = usePerformanceStore();
const panel = ref<HTMLElement>();
const controls = ref(false);
const modes = ['auto', 'low', 'balanced', 'high'] as const;
const labels = { auto: 'Auto', low: 'Low', balanced: 'Balanced', high: 'High' };
const descriptions = {
  low: 'Shorter view distance and fewer effects to reduce GPU load.',
  balanced: 'Shadows and a medium view distance.',
  high: 'Full resolution, distant terrain, shadows and glow.',
};

onMounted(() => panel.value?.focus({ preventScroll: true }));

function back() {
  if (controls.value) {
    controls.value = false;
    panel.value?.focus();
  } else if (props.inMission) emit('back');
  else app.goToMainPage();
}
</script>

<template>
  <section
    id="settings_page"
    ref="panel"
    tabindex="-1"
    class="no_focus_game"
    :class="{ standalone: !inMission }"
    aria-labelledby="mission-menu-title"
    @keydown.esc.stop.prevent="back"
  >
    <div class="options">
      <MachineControls v-if="controls" @back="back" />
      <template v-else>
        <header>
          <h1 id="mission-menu-title">Settings</h1>
          <button type="button" @click="back">
            <WorldBuildIcon name="back" /> {{ inMission ? 'Back to menu' : 'Back to main menu' }}
          </button>
        </header>
        <PlayerCameraControl />
        <fieldset>
          <legend>Rendering quality</legend>
          <label v-for="mode in modes" :key="mode" :class="{ active: performance.mode === mode }">
            <input
              type="radio"
              name="rendering"
              :value="mode"
              :checked="performance.mode === mode"
              @change="performance.setMode(mode)"
            />
            {{ labels[mode] }}
            <small v-if="mode === 'auto'"
              >{{ labels[resolveQuality('auto', app.isMobile)] }} on this device</small
            >
          </label>
        </fieldset>
        <p role="status">
          {{
            performance.saving
              ? 'Saving…'
              : performance.storageMessage || descriptions[performance.quality]
          }}
        </p>
        <label v-if="performance.quality === 'high'" class="detail">
          <input
            type="checkbox"
            :checked="performance.supersample"
            @change="performance.setSupersample(($event.target as HTMLInputElement).checked)"
          />
          Supersampling
          <small>Sharper edges at a higher GPU cost</small>
        </label>
        <button
          v-if="!inMission"
          type="button"
          @click="
            controls = true;
            panel?.focus();
          "
        >
          <WorldBuildIcon name="manage" /> Machine controls
        </button>
      </template>
    </div>
  </section>
</template>

<style scoped>
#settings_page {
  outline: none;
  color: #e8f0f2;
  font:
    16px/1.45 system-ui,
    sans-serif;
  text-transform: none;
  letter-spacing: normal;
}
.standalone {
  display: grid;
  place-items: center;
  height: 100vh;
  height: 100dvh;
  box-sizing: border-box;
  padding: max(16px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-right))
    max(16px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left));
  overflow-y: auto;
  background: radial-gradient(ellipse at 90% 30%, #193340, #060d18 65%);
}
.standalone .options {
  box-sizing: border-box;
  width: min(100%, 560px);
  min-width: 0;
  padding: clamp(16px, 4vw, 32px);
  border-radius: 14px;
  background: #10202f;
  border: 1px solid #3c5364;
}
header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap-reverse;
  gap: 12px;
  margin-bottom: 22px;
}
h1 {
  margin: 0;
  font-size: 28px;
  font-weight: 500;
}
fieldset {
  padding: 0;
  margin: 0;
  border: 0;
  min-inline-size: 0;
}
legend {
  padding: 0;
  margin-bottom: 8px;
  color: #a2c8d1;
  font-size: 14px;
}
button,
label {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
  min-height: 48px;
  padding: 10px 12px;
  background: #172e40;
  color: #e4eff4;
  border: 1px solid #3c5364;
  border-radius: 8px;
  font: inherit;
  cursor: pointer;
}
button {
  color: #a9eeff;
  font-size: 14px;
}
button:hover,
label:hover {
  background: #244357;
}
button:focus-visible,
label:focus-within {
  outline: 2px solid #b0e6ff;
  outline-offset: 2px;
}
label + label {
  margin-top: 8px;
}
.active {
  background: #143b47;
  border-color: #89e2dd;
}
input {
  margin: 0;
  accent-color: #94e7e0;
  width: 20px;
  height: 20px;
}
small {
  margin-left: auto;
  color: #acd2e2;
}
p {
  font-size: 14px;
  color: #c0d2dc;
}
.detail {
  margin-bottom: 16px;
}
</style>

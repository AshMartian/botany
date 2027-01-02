<template>
  <div
    v-if="app.menuOpen"
    class="mission-menu no_focus_game"
    ref="menu"
    tabindex="-1"
    role="dialog"
    aria-modal="true"
    aria-labelledby="mission-menu-title"
    @keydown.esc="app.setMenuOpen(false)"
  >
    <div class="mission-card" v-if="settings">
      <SettingsPage in-mission @back="closeSettings" />
    </div>
    <div class="mission-card" v-else-if="controls">
      <MachineControls @back="controls = false" />
    </div>
    <div class="mission-card" v-else>
      <p v-if="!shared" class="mission-eyebrow">TERRAFORM TOGETHER / MISSION CONTROL</p>
      <h1 id="mission-menu-title" :class="{ 'shared-title': shared }">
        {{ shared ? 'Shared colony' : 'A new world, together.' }}
      </h1>
      <SharedColonyInfo
        v-if="shared"
        @chat="
          app.setMenuOpen(false);
          socialState.chatOpen = true;
        "
      />
      <button class="atlas-link" @click="openAtlas">
        <WorldBuildIcon name="orbit" />
        <span>Orbital atlas</span
        ><small
          >Inspect terrain, find structures &amp; plan your next destination <kbd>M</kbd></small
        >
      </button>
      <button :disabled="buildings.isPlacementPending" @click="openJournal">
        Quest journal
        <small>Track objectives, materials, destinations and completed milestones</small>
      </button>
      <button
        @click="
          app.setMenuOpen(false);
          performance.panelOpen = true;
        "
      >
        <WorldBuildIcon name="performance" />
        Performance &amp; quality
      </button>
      <button ref="settingsButton" @click="settings = true">
        <WorldBuildIcon name="settings" /> Settings
      </button>
      <button @click="controls = true"><WorldBuildIcon name="manage" /> Machine controls</button>
      <button @click="app.setMenuOpen(false)">
        <WorldBuildIcon name="play" />
        Resume mission
      </button>
      <p v-if="failure" role="alert">Save failed. Check storage and try again.</p>
      <button @click="exit" :disabled="saving || (shared && sharedStatus.connection === 'saving')">
        <WorldBuildIcon name="home" />
        {{ saving ? 'Saving…' : 'Return to main menu' }}
      </button>
    </div>
  </div>
</template>
<script setup lang="ts">
import WorldBuildIcon from './WorldBuildIcon.vue';
import SharedColonyInfo from './SharedColonyInfo.vue';
import { socialState } from '@/services/shared/SocialClient';
import { sharedActive } from '@/services/shared/WorldScope';
import { sharedStatus } from '@/services/shared/SharedClient';
const shared = sharedActive();
import { usePerformanceStore } from '@/stores/performanceStore';
import MachineControls from './MachineControls.vue';
import { ref, watch, nextTick, onBeforeUnmount } from 'vue';
import SettingsPage from '../SettingsPage.vue';
import { useAppStore } from '@/stores/appStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { checkpoint } from '@/services/MissionCheckpoint';
const props = defineProps<{ savePosition: () => Promise<void> | void }>();
const saving = ref(false),
  failure = ref(false);
const app = useAppStore();
const guidance = useGuidanceStore(),
  buildings = useBuildingStore();
const controls = ref(false);
const settings = ref(false);
const settingsButton = ref<HTMLButtonElement>();
const menu = ref<HTMLDivElement | null>(null);
watch(
  () => app.menuOpen,
  (open) => {
    controls.value = false;
    settings.value = false;
    if (open) nextTick(() => menu.value?.focus());
  },
  { immediate: true }
);
let exitGeneration = 0;
function cancelExit() {
  exitGeneration++;
  failure.value = false;
}
watch([() => app.menuOpen, settings, controls], cancelExit, { flush: 'sync' });
onBeforeUnmount(cancelExit);
const performance = usePerformanceStore();
function closeSettings() {
  settings.value = false;
  nextTick(() => settingsButton.value?.focus());
}
function openAtlas(): void {
  app.setMenuOpen(false);
  app.setMapOpen(true);
}
function openJournal(): void {
  if (buildings.isPlacementPending) return;
  app.setMenuOpen(false);
  if (buildings.worldBuild) buildings.exitWorldBuild();
  buildings.exitBuildMode();
  guidance.openJournal();
}
async function exit() {
  if (saving.value) return;
  const generation = ++exitGeneration;
  saving.value = true;
  failure.value = false;
  try {
    await checkpoint(props.savePosition);
  } catch {
    if (generation === exitGeneration) failure.value = true;
    return;
  } finally {
    saving.value = false;
  }
  if (generation !== exitGeneration || !app.menuOpen) return;
  if (shared) {
    const url = new URL(location.href);
    for (const key of ['colony', 'crew', 'play']) url.searchParams.delete(key);
    location.assign(url.href);
    return;
  }
  app.setMenuOpen(false);
  app.goToMainPage();
}
</script>
<style scoped>
.shared-title {
  font-size: 18px;
  margin: 0 0 8px;
}
.mission-menu {
  text-transform: none;
  letter-spacing: normal;
  font-weight: 400;
  position: fixed;
  inset: 0;
  z-index: 450;
  display: grid;
  place-items: center;
  background: #030a12bb;
  backdrop-filter: blur(12px);
  color: #e4eff4;
}
.mission-card {
  width: min(520px, calc(100% - 32px));
  padding: 18px clamp(16px, 4vw, 36px);
  box-sizing: border-box;
  max-height: calc(100dvh - 24px);
  overflow-y: auto;
  background: #10202ff5;
  border: 1px solid #3c5364;
  border-radius: 10px;
  font:
    14px/1.6 Arial,
    sans-serif;
}
.mission-eyebrow {
  font: 10px monospace;
  letter-spacing: 1.5px;
  color: #92b8c8;
}
h1 {
  font-size: 28px;
  margin: 15px 0;
  font-weight: 500;
}
p {
  color: #a8beca;
}
button {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 6px 10px;
  width: 100%;
  margin-top: 8px;
  min-height: 46px;
  text-align: left;
  padding: 8px 14px;
  background: #1a3041;
  color: #e4eff4;
  border: 1px solid #3c5364;
  border-radius: 5px;
  cursor: pointer;
  font: inherit;
}
button:hover {
  background: #2b4b60;
}
button:focus-visible {
  outline: 2px solid #a2e9ff;
}
.atlas-link {
  margin: 12px 0 8px;
  border-color: #73bfce;
}
.atlas-link small {
  grid-column: 2;
}
span {
  display: block;
  font-size: 20px;
  color: #b0eeff;
}
small {
  display: block;
  color: #a9c5d3;
  margin-top: 5px;
}
kbd {
  float: right;
}
</style>

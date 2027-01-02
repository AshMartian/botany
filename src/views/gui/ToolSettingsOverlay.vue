<template>
  <aside
    v-if="id && panel"
    class="tool-overlay no_focus_game"
    :class="{ scanner: id === 'scanner', shovel: id === 'shovel' }"
    aria-label="Tool settings"
    @pointerdown.stop
    @mousedown.stop
    @click.stop
    @wheel.stop
    @touchstart.stop
  >
    <button
      class="tool-title"
      :aria-expanded="expanded"
      @mousedown.prevent
      @pointerdown="touchActions.start($event, 'title')"
      @pointermove="touchActions.move($event)"
      @pointerup="touchActions.end($event, 'title', toggleSettings)"
      @pointercancel="touchActions.cancel($event)"
      @lostpointercapture="touchActions.cancel($event)"
      @click="touchActions.click($event, toggleSettings)"
    >
      <img :src="getItemIconById(id)" alt="" />
      <strong>{{ equipment[id].name }}</strong>
      <InputBindingHint
        v-if="controllerEntry"
        class="tool-entry-hint"
        device="gamepad"
        gamepad="Right"
      />
      <span aria-hidden="true">{{ expanded ? '−' : '+' }}</span>
    </button>
    <div v-if="expanded && id === 'scanner' && panel.status" role="status">
      {{ scannerSummary }}
    </div>
    <div v-show="expanded" class="settings">
      <template v-for="field in panel.controls" :key="field.label">
        <label v-if="field.kind === 'range'">
          {{ field.label }} <output>{{ field.value.toFixed(2) }} {{ field.unit }}</output>
          <input
            type="range"
            :aria-label="field.label"
            :min="field.min"
            :max="field.max"
            :step="field.step"
            :value="field.value"
            :aria-valuetext="field.value.toFixed(2) + ' ' + field.unit"
            @input="field.set(($event.target as HTMLInputElement).valueAsNumber)"
            @pointerup="releaseSlider"
          />
        </label>
        <div v-else class="choices" role="group" :aria-label="field.label">
          <button
            v-for="choice in field.options"
            :key="choice"
            :aria-pressed="choice === field.value"
            @mousedown.prevent
            @pointerdown="touchActions.start($event, field.label + ':' + choice)"
            @pointermove="touchActions.move($event)"
            @pointerup="
              touchActions.end($event, field.label + ':' + choice, () => field.select(choice))
            "
            @pointercancel="touchActions.cancel($event)"
            @lostpointercapture="touchActions.cancel($event)"
            @click="touchActions.click($event, () => field.select(choice))"
          >
            {{ choice }}
          </button>
        </div>
      </template>
      <progress
        v-if="panel.progress !== undefined"
        :value="panel.progress"
        max="1"
        aria-label="Scan progress"
      />
      <button
        v-for="action in visibleActions"
        :key="action.label"
        :disabled="action.disabled"
        @mousedown.prevent
        @pointerdown="touchActions.start($event, action.label + ':' + !!action.disabled)"
        @pointermove="touchActions.move($event)"
        @pointerup="
          touchActions.end($event, action.label + ':' + !!action.disabled, () => {
            if (!action.disabled) action.run();
          })
        "
        @pointercancel="touchActions.cancel($event)"
        @lostpointercapture="touchActions.cancel($event)"
        @click="touchActions.click($event, () => action.run())"
      >
        {{ action.label }}
      </button>
      <div v-if="id === 'scanner'" class="more-actions" :class="{ open: moreOpen }">
        <button class="more-trigger" :aria-expanded="moreOpen" @click="moreOpen = !moreOpen">
          More <span aria-hidden="true">{{ moreOpen ? '▴' : '▾' }}</span>
        </button>
        <template v-if="moreOpen">
          <button
            v-for="action in secondaryActions"
            :key="action.label"
            :disabled="action.disabled"
            @click="action.run()"
          >
            {{ action.label }}
          </button>
          <button @click="terra.openDiscoveries()">Discoveries</button>
          <details v-if="panel.status" class="scan-details">
            <summary>Full status</summary>
            <p>{{ panel.status }}</p>
          </details>
        </template>
      </div>
      <button
        v-if="id === 'survey_controller'"
        @pointerdown="touchActions.start($event, 'discoveries')"
        @pointermove="touchActions.move($event)"
        @pointerup="touchActions.end($event, 'discoveries', () => terra.openDiscoveries())"
        @pointercancel="touchActions.cancel($event)"
        @lostpointercapture="touchActions.cancel($event)"
        @click="touchActions.click($event, () => terra.openDiscoveries())"
      >
        Discoveries
      </button>
      <small v-if="!glance.card && panelHint">{{ panelHint }}</small>
      <div v-if="id !== 'scanner' && panel.status" role="status">{{ panel.status }}</div>
    </div>
    <small v-if="locked && !gamepadUI.active" class="unlock"
      >{{ machineKeyInUse('Q') ? 'Esc' : 'Q' }} · Show cursor</small
    >
  </aside>
</template>
<script setup lang="ts">
import InputBindingHint from './InputBindingHint.vue';
import { gamepadUI, gamepadMenuActive } from '@/services/GamepadInput';
import { useStarshipStore } from '@/stores/starshipStore';
import { TouchActionGesture } from './TouchActionGesture';
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { equipment, gearId } from '@/models/inventory/Equipment';
import { getItemIconById } from '@/models/inventory/ItemIconRegistry';
import { isWorldUIBlocked } from '@/models/playerSelf/ControllerJoystick';
import { acceptsShortcut, gameplayCode } from '@/models/playerSelf/GameplayKeyboard';
import { useAppStore } from '@/stores/appStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { machineKeyInUse, useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { useTerraUiStore } from '@/stores/terraUiStore';
import { toolSettings } from './toolSettings';

const touchActions = new TouchActionGesture();
const terra = useTerraUiStore();
const inventory = useInventoryStore();
const buildings = useBuildingStore();
const id = computed(() => gearId(inventory.loadout.hand?.id));
const panel = computed(() =>
  id.value && !isWorldUIBlocked() && !buildings.isPlacing ? toolSettings[id.value]?.() : undefined
);
const panelHint = computed(() =>
  gamepadUI.active && panel.value?.keyboardHint ? panel.value.controllerHint : panel.value?.hint
);
// Keep the finding visible when a long completion message adds guidance.
// The full message remains available in More.
const scannerSummary = computed(() => {
  const status = panel.value?.status || '';
  const match = status.match(
    /^([\d.]+) \/ 8 charges · (\d+) new ore veins · (\d+) water readings saved\. No materials collected\.$/
  );
  return match
    ? `${Number(match[1])}/8 charge · +${match[2]} ore veins · ${match[3]} water · no items collected`
    : status;
});
const visibleActions = computed(() =>
  id.value === 'scanner' ? panel.value?.actions?.slice(0, 1) : panel.value?.actions
);
const secondaryActions = computed(() => panel.value?.actions?.slice(1) || []);
const app = useAppStore();
const starship = useStarshipStore();
const controllerEntry = computed(
  () => gamepadUI.active && !gamepadMenuActive() && !starship.piloting && !app.isWorldLoading
);
const expanded = ref(!app.isMobile);
const moreOpen = ref(false);
const locked = ref(false);
const glance = useMachineGlanceStore();

function toggleSettings() {
  if (app.isMobile && !expanded.value) app.touchNavigationOpen = false;
  expanded.value = !expanded.value;
}
watch(
  () => app.touchNavigationOpen,
  (open) => {
    if (app.isMobile && open) expanded.value = false;
  }
);
watch(id, () => {
  moreOpen.value = false;
  expanded.value = !app.isMobile;
});
function releaseSlider() {
  document.getElementById('canvas')?.focus({ preventScroll: true });
}
function syncPointer() {
  locked.value = !!document.pointerLockElement;
}
function shortcut(event: KeyboardEvent) {
  if (
    !panel.value ||
    event.repeat ||
    gameplayCode(event) !== 'KeyQ' ||
    machineKeyInUse('Q') ||
    !acceptsShortcut(event, true)
  )
    return;
  event.preventDefault();
  if (document.pointerLockElement) {
    document.exitPointerLock();
    expanded.value = true;
  } else expanded.value = !expanded.value;
}
onMounted(() => {
  syncPointer();
  document.addEventListener('pointerlockchange', syncPointer);
  window.addEventListener('keydown', shortcut);
});
onUnmounted(() => {
  touchActions.dispose();
  document.removeEventListener('pointerlockchange', syncPointer);
  window.removeEventListener('keydown', shortcut);
});
</script>
<style scoped>
.tool-overlay {
  width: 100%;
  box-sizing: border-box;
  overscroll-behavior: contain;
  color: #e2f1f8;
  background: #0b1929fa;
  letter-spacing: normal;
  text-transform: none;
  border: 1px solid #416275;
  border-radius: 12px;
  box-shadow: 0 6px 24px #06121f45;
  font: 14px/1.35 system-ui;
  pointer-events: auto;
  user-select: none;
  flex: none;
  overflow: hidden;
}
button {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 34px;
  font: inherit;
  color: inherit;
  cursor: pointer;
  background: #193246;
  border: 1px solid #36566a;
  border-radius: 7px;
}
button:hover {
  background: #27516a;
}
button[aria-pressed='true'] {
  background: #87e3d5;
  color: #0b2731;
  border-color: #abfff3;
}
.tool-title {
  width: 100%;
  min-height: 44px;
  padding: 5px 10px;
  gap: 8px;
  border: 0;
  border-radius: 0;
  text-align: left;
  justify-content: start;
}
.tool-title strong {
  flex: 1;
  min-width: 0;
}
.tool-title > span:not(.input-binding-hint) {
  font-size: 19px;
  color: #91e4d6;
}
img {
  width: 28px;
  height: 28px;
}
.settings {
  padding: 10px 12px;
  display: grid;
  gap: 6px;
}
.more-actions summary {
  cursor: pointer;
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #36566a;
  border-radius: 7px;
  background: #193246;
}
.more-actions summary::after {
  content: ' ▾';
}
.scan-details[open] > summary::after {
  content: ' ▴';
}
.more-actions button {
  width: 100%;
  margin-top: 4px;
}
.more-actions > .more-trigger {
  margin-top: 0;
  min-height: 44px;
}
.scanner .settings {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.scanner .settings > * {
  grid-column: 1 / -1;
}
.scanner .settings > button:first-of-type {
  grid-column: 1;
  order: 2;
}
.scanner .more-actions {
  grid-column: 2;
  order: 3;
}
.scanner .more-actions.open {
  grid-column: 1 / -1;
}
.scanner .settings > button:first-of-type {
  align-self: start;
}
.scanner > [role='status'] {
  padding: 4px 6px;
  max-height: 16vh;
  flex: none;
}
.scanner progress {
  order: 1;
}
.scanner .settings > small {
  order: 5;
}
.choices {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 5px;
}
input {
  display: block;
  width: 100%;
  margin: 2px 0;
  accent-color: #82e2d4;
  height: 26px;
  cursor: pointer;
  touch-action: none;
}
output {
  float: right;
  font-variant-numeric: tabular-nums;
  color: #82e2d4;
}
small {
  color: #bbd4e0;
  font-size: 12px;
}
.unlock {
  display: block;
  padding: 4px 12px;
  background: #163447;
}
[role='status'] {
  font-size: 12px;
  color: #9fe5dc;
  max-height: 16vh;
  overflow: auto;
}
@media (pointer: coarse) {
  button {
    min-height: 44px;
  }
  input {
    height: 36px;
  }
}
@media (max-width: 620px), (max-height: 520px) {
  .tool-overlay {
    font-size: 12px;
  }
  .settings {
    padding: 6px;
    gap: 4px;
  }
  .tool-title {
    padding: 2px 6px;
    gap: 4px;
  }
  .choices {
    gap: 3px;
  }
  small {
    display: none;
  }
}
/* Keep the survey column, reticle and thumb controls free on phones. */
@media (orientation: portrait) and (max-width: 620px) {
  .tool-title img {
    display: none;
  }
  .choices {
    grid-template-columns: 1fr;
  }
  .scanner .choices,
  .shovel .choices {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .scanner .choices button {
    padding-inline: 2px;
  }
  label {
    display: grid;
    gap: 2px;
  }
  output {
    color: #82e2d4;
  }
  input {
    min-width: 0;
  }
}
@media (max-height: 540px) and (orientation: landscape) {
  .tool-title {
    min-height: 32px;
    padding: 0 6px;
  }
  .settings {
    padding: 4px;
    gap: 2px;
  }
  .choices {
    grid-auto-flow: column;
    grid-template-columns: none;
    grid-auto-columns: 1fr;
    gap: 3px;
  }
  .choices button {
    min-height: 38px;
    padding: 0 2px;
  }
  [role='status'] {
    font-size: 11px;
  }
  label {
    display: flex;
    gap: 6px;
    align-items: center;
    white-space: nowrap;
  }
  input {
    min-width: 0;
  }
}
@media (max-height: 365px) and (orientation: landscape) {
  .tool-overlay {
    display: flex;
    align-items: center;
  }
  .tool-title {
    width: 30px;
    flex: none;
    padding: 0;
    min-height: 40px;
  }
  .tool-title strong,
  .tool-title span,
  [role='status'] {
    position: absolute;
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
    overflow: hidden;
  }
  .settings {
    flex: 1;
    min-width: 0;
    padding: 1px;
  }
  .choices button {
    font-size: 11px;
  }
}
/* Keep compact landscape overrides from shrinking touch controls below a thumb target. */
@media (pointer: coarse) {
  .tool-overlay button {
    min-width: 44px;
    min-height: 44px;
  }
  .tool-overlay input {
    min-height: 44px;
  }
}
</style>

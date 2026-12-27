<template>
  <aside
    v-if="id && panel"
    class="tool-overlay no_focus_game"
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
      @click="expanded = !expanded"
    >
      <img :src="getItemIconById(id)" alt="" />
      <strong>{{ equipment[id].name }}</strong>
      <span aria-hidden="true">{{ expanded ? '−' : '+' }}</span>
    </button>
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
            @click="field.select(choice)"
          >
            {{ choice }}
          </button>
        </div>
      </template>
      <progress v-if="panel.progress !== undefined" :value="panel.progress" max="1" aria-label="Scan progress" />
      <button v-for="action in panel.actions" :key="action.label" :disabled="action.disabled" @mousedown.prevent @click="action.run()">{{action.label}}</button>
      <button v-if="id === 'scanner' || id === 'survey_controller'" @click="terra.openDiscoveries()">Discoveries</button>
      <small>{{ panel.hint }}</small>
      <div v-if="panel.status" role="status">{{ panel.status }}</div>
    </div>
    <small v-if="locked" class="unlock">Q · Show cursor</small>
  </aside>
</template>
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { equipment, gearId } from '@/models/inventory/Equipment';
import { getItemIconById } from '@/models/inventory/ItemIconRegistry';
import { isGameplayInputBlocked } from '@/models/playerSelf/ControllerJoystick';
import { acceptsShortcut, gameplayCode } from '@/models/playerSelf/GameplayKeyboard';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import {useTerraUiStore} from '@/stores/terraUiStore';
import { toolSettings } from './toolSettings';

const terra=useTerraUiStore();
const inventory = useInventoryStore();
const buildings = useBuildingStore();
const id = computed(() => gearId(inventory.loadout.hand?.id));
const panel = computed(() =>
  id.value && !isGameplayInputBlocked() && !buildings.isPlacing
    ? toolSettings[id.value]?.()
    : undefined
);
const expanded = ref(true);
const locked = ref(false);
watch(id, () => {
  expanded.value = true;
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
  document.removeEventListener('pointerlockchange', syncPointer);
  window.removeEventListener('keydown', shortcut);
});
</script>
<style scoped>
.tool-overlay {
  position: fixed;
  z-index: 105;
  --dock-top: calc(var(--minimap-bottom, 210px) + 8px);
  right: max(var(--minimap-right, 10px), env(safe-area-inset-right));
  top: var(--dock-top);
  width: min(200px, 36vw);
  box-sizing: border-box;
  max-height: max(44px, calc(100dvh - var(--dock-top) - 120px));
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
  overflow: auto;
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
  padding: 5px 10px;
  gap: 8px;
  border: 0;
  border-radius: 0;
  text-align: left;
  justify-content: start;
}
.tool-title span {
  margin-left: auto;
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
    width: min(178px, 43vw);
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
  .tool-overlay {
    width: clamp(98px, calc(38vw - 32px), 174px);
    max-height: max(44px, calc(100dvh - var(--dock-top) - 258px - env(safe-area-inset-bottom)));
  }
  .tool-title img {
    display: none;
  }
  .choices {
    grid-template-columns: 1fr;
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
  :global(body:has(.tool-overlay) .guidance-hud) {
    max-width: calc(100vw - clamp(98px, calc(38vw - 32px), 174px) - 32px);
  }
}
@media (max-height: 540px) and (orientation: landscape) {
  .tool-overlay {
    width: min(310px, calc(50vw - 24px));
    max-height: max(42px, calc(100dvh - var(--dock-top) - 140px - env(safe-area-inset-bottom)));
  }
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
  :global(body:has(.tool-overlay) .guidance-hud) {
    max-width: calc(100vw - min(310px, 50vw - 24px) - 32px);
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
</style>

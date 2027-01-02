<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useTerrCControlStore, type TerrCMode } from '@/stores/terrCControlStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBorerStore } from '@/stores/borerStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { driveLock } from '@/services/ExcavatorCab';
import { returnTerrCHome } from '@/models/machines/TerrCLocal';
import { operator } from '@/models/machines/ToolControl';
import { useDialogFocus } from './useDialogFocus';
import ExcavatorDrive from './ExcavatorDrive.vue';
import WorkArm from './WorkArm.vue';
import BorerCab from './BorerCab.vue';
import BorerPanel from './BorerPanel.vue';
const control = useTerrCControlStore(),
  production = useProductionStore(),
  borer = useBorerStore();
const buildings = useBuildingStore();
const root = ref<HTMLElement | null>(null),
  driver = ref<InstanceType<typeof ExcavatorDrive>>(),
  arm = ref<InstanceType<typeof WorkArm>>();
const instrumentLayout = ref({ top: 90, bottom: 240 });
const generation = ref(0),
  notice = ref('');
const busy = ref(false),
  settings = ref(false);
const active = computed(() => !!control.activeId);
const trap = useDialogFocus(active, root);
const site = computed(() => buildings.placedBuildings.find((s) => s.id === control.activeId));
const unit = computed(() => production.data.units[control.activeId]);
const trackLock = computed(() => driveLock(site.value));
const modes = [
  { id: 'tracks', label: 'Tracks' },
  { id: 'dig', label: 'Dig' },
  { id: 'tunnel', label: 'Tunnel borer' },
] as const;
const status = computed(
  () =>
    notice.value ||
    control.message ||
    (control.saving
      ? 'Saving mode…'
      : control.preferenceFailed
        ? 'Mode active for this session. Tap it again to save.'
        : '') ||
    (control.mode === 'tracks'
      ? trackLock.value
      : control.mode === 'tunnel'
        ? borer.message ||
          (unit.value?.borer
            ? unit.value.borer.status
            : 'A tunnel borer reaches deep ore. Install a kit at home to begin.')
        : '') ||
    (control.mode === 'tracks'
      ? 'Move within 64 m of home. Changing mode parks here; loads return home.'
      : '')
);
let previousFocus: HTMLElement | null = null;
async function release() {
  if (control.mode === 'tracks' && driver.value && !(await driver.value.park())) return false;
  if (control.mode === 'dig' && arm.value && !(await arm.value.park())) return false;
  if (control.mode === 'tunnel' && borer.activeId === control.activeId) borer.exit();
  return true;
}
async function choose(mode: TerrCMode) {
  if (busy.value) return;
  if (control.mode === mode) {
    if (control.preferenceFailed) await control.choose(mode);
    return;
  }
  busy.value = true;
  try {
    if (!(await release())) return;
    settings.value = false;
    notice.value = '';
    control.choose(mode);
    await nextTick();
    activateTunnel();
  } finally {
    busy.value = false;
  }
}
async function returnHome() {
  if (busy.value || operator.value?.shot) return;
  notice.value = '';
  busy.value = true;
  try {
    if (!(await release())) return;
    const saved = await production.transact(({ production: state }) => {
      const unit = state.units[control.activeId];
      if (unit) returnTerrCHome(unit);
      return 'Returning to home dock';
    }, true);
    if (!saved) {
      notice.value = production.message;
      generation.value++;
      await nextTick();
      if (control.mode === 'tracks') driver.value?.resume();
      return;
    }
    control.choose('dig');
    generation.value++;
  } finally {
    busy.value = false;
  }
}
function activateTunnel() {
  if (control.mode === 'tunnel' && unit.value?.borer && !borer.activeId)
    borer.enter(control.activeId, true);
}
async function close() {
  if (busy.value) return;
  busy.value = true;
  try {
    if (!(await release())) return;
    control.close();
    await nextTick();
    previousFocus?.isConnected && previousFocus.focus({ preventScroll: true });
  } finally {
    busy.value = false;
  }
}
function keys(e: KeyboardEvent) {
  if (e.code !== 'Escape' || !active.value) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  void close();
}
function tabKeys(e: KeyboardEvent) {
  const buttons = [
    ...(e.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('[role=tab]'),
  ];
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const n =
    e.key === 'ArrowRight'
      ? (index + 1) % 3
      : e.key === 'ArrowLeft'
        ? (index + 2) % 3
        : e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? 2
            : -1;
  if (n >= 0) {
    e.preventDefault();
    buttons[n].focus();
  }
}
watch(() => !!unit.value?.borer, activateTunnel);
onMounted(async () => {
  previousFocus = document.activeElement as HTMLElement;
  // Capture before child controllers; mode changes retain their cleanup authority.
  window.miniMap?.hide();
  window.addEventListener('keydown', keys, true);
  await nextTick();
  root.value?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus();
  activateTunnel();
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', keys, true);
  if (borer.activeId === control.activeId) borer.exit();
  if (!buildings.worldBuild) window.miniMap?.show();
  control.close();
});
</script>
<template>
  <Teleport to="body">
    <section
      ref="root"
      class="terr-c-control no_focus_game"
      role="dialog"
      aria-modal="true"
      aria-label="Drive Terr-C"
      data-testid="terr-c-control"
      @keydown="trap"
      @contextmenu.prevent
    >
      <header>
        <div class="drive-heading">
          <strong>Drive Terr-C</strong>
          <button
            v-if="unit?.terrC || (control.mode === 'tracks' && driver)"
            type="button"
            :disabled="busy || !!operator?.shot"
            @click="returnHome"
          >
            Return home
          </button>
          <button type="button" data-testid="terr-c-drive-off" :disabled="busy" @click="close">
            Drive off <kbd>Esc</kbd>
          </button>
        </div>
        <nav role="tablist" aria-label="Terr-C control mode" @keydown="tabKeys">
          <button
            v-for="mode in modes"
            :key="mode.id"
            type="button"
            role="tab"
            :id="'terr-c-mode-' + mode.id"
            :aria-selected="control.mode === mode.id"
            :aria-controls="'terr-c-mode-panel'"
            :tabindex="control.mode === mode.id ? 0 : -1"
            :disabled="busy || !!operator?.shot"
            @click="choose(mode.id)"
          >
            {{ mode.label }}
          </button>
        </nav>
        <button
          v-if="control.mode === 'tracks' && control.message && driver"
          type="button"
          @click="
            driver.cancel();
            control.choose('dig');
          "
        >
          Cancel move · return to parked position
        </button>
        <div v-if="status" class="control-status" role="status" data-testid="terr-c-control-status">
          {{ status }}
        </div>
      </header>
      <div
        id="terr-c-mode-panel"
        class="mechanism"
        role="tabpanel"
        :aria-labelledby="'terr-c-mode-' + control.mode"
      >
        <ExcavatorDrive
          v-if="control.mode === 'tracks' && !trackLock"
          :id="control.activeId"
          :key="generation"
          ref="driver"
          embedded
          @feedback="control.message = $event"
          @exit="close"
        />
        <div v-else-if="control.mode === 'tracks'" class="setup">
          <p>{{ trackLock }}</p>
          <p>Dig remains available while the home dock is connected.</p>
        </div>
        <WorkArm
          v-else-if="control.mode === 'dig' && !unit?.borer"
          :id="control.activeId"
          :key="generation"
          ref="arm"
          embedded
          @feedback="control.message = $event"
          @exit="close"
        />
        <div v-else-if="control.mode === 'dig'" class="setup">
          Recover the tunnel-borer kit at home to use the excavation arm.
        </div>
        <template v-else>
          <BorerCab
            v-if="borer.activeId === control.activeId"
            embedded
            @exit="close"
            @layout="instrumentLayout = $event"
          />
          <div
            class="setup"
            :class="{ floating: !!unit?.borer, open: settings }"
            :style="
              unit?.borer
                ? {
                    '--instrument-height': instrumentLayout.top + 'px',
                    '--pad-height': instrumentLayout.bottom + 'px',
                  }
                : undefined
            "
          >
            <button
              v-if="unit?.borer"
              type="button"
              :aria-expanded="settings"
              @click="settings = !settings"
            >
              Target and hauling {{ settings ? '−' : '+' }}
            </button>
            <BorerPanel v-if="!unit?.borer || settings" :site-id="control.activeId" embedded />
          </div>
        </template>
      </div>
    </section>
  </Teleport>
</template>
<style scoped>
:global(body:has(.terr-c-control) #app) {
  visibility: hidden;
}
:global(body:has(.terr-c-control) #canvas) {
  visibility: visible;
}
.terr-c-control {
  position: fixed;
  inset: 0;
  z-index: 100001;
  display: flex;
  flex-direction: column;
  color: #edf8fc;
  font:
    550 14px/1.35 system-ui,
    sans-serif;
  pointer-events: auto;
}
header {
  position: relative;
  z-index: 2;
  flex-shrink: 0;
  width: min(620px, 100%);
  align-self: center;
  background: #0d202bf2;
  border: 1px solid #63818d;
  border-radius: 0 0 12px 12px;
  padding: 8px 12px;
  box-sizing: border-box;
}
.drive-heading,
nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.drive-heading {
  margin-bottom: 6px;
}
nav button {
  flex: 1;
}
button {
  min-height: 44px;
  padding: 8px 12px;
  color: inherit;
  background: #183746;
  border: 1px solid #577e8d;
  border-radius: 7px;
  font: inherit;
  cursor: pointer;
}
button[aria-selected='true'] {
  border-color: #90eee3;
  background: #245668;
  box-shadow: inset 0 -3px #90eee3;
}
button:focus-visible {
  outline: 3px solid #fff;
  outline-offset: 2px;
}
button:disabled {
  opacity: 0.6;
  cursor: default;
}
kbd {
  opacity: 0.7;
  font: inherit;
  font-size: 11px;
}
.control-status {
  margin-top: 7px;
  color: #c4e0e4;
  font-size: 13px;
  overflow-wrap: anywhere;
}
.mechanism {
  flex: 1;
  min-height: 0;
  position: relative;
}
.setup {
  position: relative;
  z-index: 1;
  width: min(520px, 100%);
  margin: 12px auto;
  max-height: calc(100% - 24px);
  overflow-y: auto;
  box-sizing: border-box;
  padding: 12px;
  background: #0d202bf2;
  border-radius: 12px;
}
.setup.floating {
  position: absolute;
  right: 12px;
  top: var(--instrument-height, 90px);
  max-height: calc(100% - var(--instrument-height, 90px) - var(--pad-height, 240px) - 24px);
  width: min(390px, calc(100% - 24px));
}
.setup.floating:not(.open) {
  width: auto;
  max-width: calc(100% - 24px);
  padding: 0;
  background: none;
}
@media (max-width: 600px) {
  header {
    padding: 6px 8px;
  }
  .drive-heading {
    margin-bottom: 4px;
  }
  .control-status {
    font-size: 12px;
  }
  .setup {
    margin: 6px auto;
    max-height: calc(100% - 12px);
  }
}
</style>

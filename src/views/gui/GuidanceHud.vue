<template>
  <aside
    v-show="visible"
    ref="panel"
    class="guidance-hud no_focus_game"
    :class="{
      'survey-active': colony.scan || colony.data.shortage.active,
      compact: app.isMobile,
      'journal-only': app.isMobile && (!guidance.questsVisible || !objective),
    }"
    :style="{ top: `${top}px`, '--quest-room': questRoom }"
    aria-label="Quest and waypoint guidance"
    data-testid="guidance-hud"
  >
    <header>
      <button
        v-if="app.isMobile && guidance.questsVisible && objective"
        class="compact-quest-open"
        data-testid="tracked-quest"
        aria-label="Open current quest details"
        @click="openCurrentQuest"
      >
        <ResourceItemIcon v-if="objective.id === 'gather'" item="regolith" decorative />
        <img v-else-if="objective.blueprintId" class="quest-icon" :src="getBlueprintIcon(objective.blueprintId)" alt="" decoding="async" />
        <WorldBuildIcon v-else class="quest-icon" name="build" />
        <span class="current-quest-copy"><strong>{{ objective.title }}</strong><small data-testid="quest-progress">{{ questProgress }}</small></span>
      </button>
      <button v-if="!app.isMobile" class="level" aria-label="Open colony progress" title="Levels, achievements and unlocks" @click="guidance.openProgress()">
        <WorldBuildIcon name="star"/><b>Lv {{ colony.level }}</b>
      </button>
      <template v-if="!app.isMobile">
        <button v-for="control in controls" :key="control.kind" :data-testid="control.id" class="visibility"
          :aria-label="control.hint" :title="control.hint" :aria-pressed="control.visible"
          @click="guidance.setVisibility(control.kind,!control.visible)">
          <WorldBuildIcon :name="control.icon"/>
        </button>
      </template>
      <button class="journal-icon" data-testid="open-quest-journal"
        :aria-label="app.isMobile ? 'Open quest list' : 'Open quest journal'" :title="journalTitle" @click="openJournal">
        <WorldBuildIcon name="supply"/><kbd v-if="!app.isMobile && journalShortcut">J</kbd><span class="ready" v-if="ready">{{ready}}</span>
      </button>
    </header>
    <div v-if="!app.isMobile && guidance.questsVisible && objective" id="guidance-controls" class="guidance-body">
      <div class="summary-row">
      <button
        v-if="guidance.questsVisible && objective"
        class="quest-summary"
        data-testid="tracked-quest"
        @click="openCurrentQuest"
      >
        <QuestIcon :id="objective.id"/>
        <span><strong>{{ objective.title }}</strong>
          <small>{{plan?.task || objective.progress || objective.complete ? questProgress : guidance.trackedQuestId?'Tracked quest':'Current quest'}}</small>
        </span>
      </button>
      <button v-if="questPoint" class="quest-pin" aria-label="Set quest waypoint" title="Mark this objective on the map" @click="markQuest">
        <WorldBuildIcon name="pin"/>
      </button>
      </div>
    </div>
    <div v-if="!app.isMobile || navigation.waypointQuestId">
      <div
        v-if="guidance.waypointsVisible && navigation.waypoint"
        class="waypoint-row"
        data-testid="guidance-waypoint"
      >
        <button class="waypoint-open" title="Open atlas" @click="app.setMapOpen(true)">
          <WorldBuildIcon name="pin"/>
          <span>{{ navigation.waypointLabel || 'Waypoint' }}</span>
          <strong>{{ waypointDistance }} m</strong>
        </button>
        <button class="clear" aria-label="Clear waypoint" @click="navigation.setWaypoint(null)">
          <WorldBuildIcon name="cancel"/>
        </button>
      </div>
    </div>
  </aside>
  <ExperienceBar v-if="visible && !buildings.isPlacing" />
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { useQuestStore } from '@/stores/questStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { useAppStore } from '@/stores/appStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { machineKeyInUse } from '@/stores/machineGlanceStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useQuestPlan } from './questPlan';
import { waypointGuide } from '@/services/WaypointBeacon';
import SharedPlayerState from '@/models/playerOnline/SharedPlayerState';
import { acceptsShortcut, gameplayCode } from '@/models/playerSelf/GameplayKeyboard';
import { worldPosition } from '@/models/machines/Spatial';
import { waypointBearing, type MapPoint } from '@/models/navigation/AtlasCoordinates';
import ExperienceBar from './ExperienceBar.vue';
import QuestIcon from './QuestIcon.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import { getBlueprintIcon } from '@/models/inventory/ItemIconRegistry';

const guidance = useGuidanceStore(),
  quests = useQuestStore(),
  navigation = useNavigationStore();
const app = useAppStore(),
  buildings = useBuildingStore(),
  colony = useColonyStore();
const inventory = useInventoryStore(),
  machine = useMachineStore();
const ready = computed(() => quests.objectives.filter(q => q.complete && !guidance.submittedIds.includes(q.id) && !colony.data.questAwards[q.id]).length);
const journalShortcut = computed(() => !machineKeyInUse('J'));
const journalTitle = computed(() => {
  const label = ready.value ? ready.value + ' ready to turn in' : 'Quest journal';
  return journalShortcut.value ? label + ' (J)' : label;
});
const panel = ref<HTMLElement | null>(null),
  top = ref(68);
const questRoom = ref<string>();
const position = ref<MapPoint | null>(null);
const materials = useMaterialStore();
watch(() => position.value && materials.sources().map(site => site.id).join(','), area => {
  quests.storageArea = area ?? '';
});
const visible = computed(
  () =>
    !app.isWorldLoading &&
    !app.mapOpen &&
    !app.menuOpen &&
    !guidance.journalOpen &&
    !buildings.isBuildModeActive &&
    !buildings.worldBuild &&
    !inventory.isOpen &&
    !machine.isOpen
);
const controls = computed(()=>[
 {kind:'quests',id:'toggle-quest-hud',visible:guidance.questsVisible,icon:'manage',hint:(guidance.questsVisible?'Hide':'Show')+' the current quest tracker'},
 {kind:'waypoints',id:'toggle-waypoints',visible:guidance.waypointsVisible,icon:'pin',hint:(guidance.waypointsVisible?'Hide':'Show')+' the waypoint marker and distance'},
 {kind:'entrances',id:'toggle-entrances',visible:guidance.entrancesVisible,icon:'home',hint:(guidance.entrancesVisible?'Hide':'Show')+' building entrance markers'},
] as const);
const objective = computed(() => guidance.trackedObjective);
const { plan } = useQuestPlan(objective);
const questProgress = computed(() => {
  if (objective.value?.complete) return 'Complete';
  if (plan.value?.task) return plan.value.task;
  const progress = objective.value?.progress;
  if (progress) return `${progress[0]} / ${progress[1]} ${progress[2]}`;
  return 'In progress';
});
const questPoint = computed(() => {
  if (objective.value?.waypoint) return objective.value.waypoint;
  const row = objective.value;
  if (!row) return null;
  const site = buildings.placedBuildings.find((site) =>
    row.inspectId ? site.id === row.inspectId : site.blueprintId === row.blueprintId
  );
  return site ? worldPosition(site, colony.waterContext().engineOrigin) : null;
});
const waypointDistance = computed(() => {
  if (!position.value || !navigation.waypoint) return '—';
  return Math.round(waypointBearing(position.value, navigation.waypoint, {x:0,z:1}).distance).toLocaleString();
});
function openJournal() {
  if (!buildings.isPlacementPending) guidance.openJournal(undefined, 'list');
}
function openCurrentQuest() {
  if (!buildings.isPlacementPending && objective.value) guidance.openJournal(objective.value.id, 'detail');
}
function markQuest() {
  if (questPoint.value && objective.value) {
    navigation.setWaypoint(questPoint.value, objective.value.title, objective.value.id);
    guidance.setVisibility('waypoints', true);
  }
}
const beaconTarget = computed(() => visible.value && guidance.waypointsVisible ? navigation.waypoint : null);
const beaconSite = computed(() => {
  const target = beaconTarget.value;
  if (!target) return;
  const origin = colony.waterContext().engineOrigin;
  return buildings.placedBuildings.find(site => {
    const point = worldPosition(site, origin);
    return Math.hypot(point.x - target.x, point.z - target.z) < 0.5;
  })?.id;
});
watch([beaconTarget, beaconSite], ([target, site], _, cleanup) => {
  const scene = window.scene;
  if (target && scene?.activeCamera && !scene.isDisposed)
    cleanup(waypointGuide(scene, target, site));
}, { immediate: true });
function refreshPosition() {
  const next = SharedPlayerState.getInstance().getVirtualPosition();
  if (next && (next.x !== position.value?.x || next.z !== position.value?.z))
    position.value = { x: next.x, z: next.z };
}

// Layout reads follow layout/viewport events, not the scene's render loop.
let observer: ResizeObserver | undefined;
let frame = 0;
let timer: ReturnType<typeof setInterval>;
let level: HTMLElement | null = null;
let lastBottom = '';
function measure() {
  frame = 0;
  if (!visible.value || !panel.value) return;
  level = panel.value.closest<HTMLElement>('#level');
  const levelTop = level?.getBoundingClientRect().top ?? 0;
  const handle = document.querySelector('.touch-hud-handle')?.getBoundingClientRect();
  const bar = handle ?? document.getElementById('top_bar')?.getBoundingClientRect();
  const fps = document.getElementById('fps_counter')?.getBoundingClientRect();
  const room = handle
    ? (fps?.width ? fps.left : handle.left) - panel.value.getBoundingClientRect().left - 8
    : 0;
  // Allow both quest targets beside navigation, falling back below it on very narrow screens.
  const beside = handle && room >= 128;
  const width = beside ? `${room}px` : undefined;
  const nextTop = beside
    ? handle.top - levelTop
    : bar && bar.bottom > levelTop ? bar.bottom - levelTop + 8 : 68;
  if (top.value !== nextTop || questRoom.value !== width) {
    questRoom.value = width;
    top.value = nextTop;
    queueMeasure();
    return;
  }
  const value = `${panel.value.getBoundingClientRect().bottom - levelTop}px`;
  if (value !== lastBottom && level) {
    level.style.setProperty('--guidance-bottom', value);
    lastBottom = value;
  }
}
function queueMeasure() {
  if (!frame) frame = requestAnimationFrame(measure);
}
function shortcut(event: KeyboardEvent) {
  if (gameplayCode(event) !== 'KeyJ' || event.repeat || !acceptsShortcut(event)) return;
  if (guidance.journalOpen) {
    guidance.closeJournal();
    event.preventDefault();
  } else if (visible.value && journalShortcut.value) {
    if (!buildings.isPlacementPending) guidance.openJournal();
    event.preventDefault();
  }
}
watch(
  () => quests.objectives.map((row) => `${row.id}:${row.complete}`).join(','),
  () => quests.remember(),
  { immediate: true }
);
watch(
  () => guidance.journalOpen,
  (open) => {
    if (!open) return;
    if (document.pointerLockElement) document.exitPointerLock?.();
    const players = usePlayerStore(),
      self = players.selfPlayer;
    if (self?.move?.forward) {
      const stopped = Object.fromEntries(Object.keys(self.move.forward).map((key) => [key, false]));
      players.setForward(self.id, stopped as typeof self.move.forward);
      players.setJump(self.id, false);
    }
  },
  { immediate: true }
);
watch(visible, () => {
  void nextTick(queueMeasure);
});
onMounted(() => {
  observer = new ResizeObserver(queueMeasure);
  if (panel.value) observer.observe(panel.value);
  const bar = document.getElementById('top_bar');
  if (bar) {
    observer.observe(bar);
    for (const control of bar.querySelectorAll('.touch-hud-handle, #fps_counter'))
      observer.observe(control);
  }
  window.addEventListener('resize', queueMeasure);
  window.visualViewport?.addEventListener('resize', queueMeasure);
  window.addEventListener('keydown', shortcut);
  refreshPosition();
  timer = setInterval(refreshPosition, 180);
  queueMeasure();
});
onBeforeUnmount(() => {
  observer?.disconnect();
  if (frame) cancelAnimationFrame(frame);
  clearInterval(timer);
  window.removeEventListener('resize', queueMeasure);
  window.visualViewport?.removeEventListener('resize', queueMeasure);
  window.removeEventListener('keydown', shortcut);
  if (level?.style.getPropertyValue('--guidance-bottom') === lastBottom)
    level.style.removeProperty('--guidance-bottom');
});
</script>

<style scoped>
.guidance-hud {
  position: absolute;
  left: max(12px, env(safe-area-inset-left));
  z-index: 108;
  width: min(350px, calc(100vw - 32px));
  max-height: calc(100dvh - 250px);
  display: flex;
  flex-direction: column;
  color: #e5f2f5;
  background: rgba(11, 32, 45, 0.76);
  -webkit-backdrop-filter: blur(10px) saturate(120%);
  backdrop-filter: blur(10px) saturate(120%);
  border: 1px solid #5c8492;
  border-radius: 10px;
  box-sizing: border-box;
  font:
    12px/1.35 system-ui,
    sans-serif;
  text-transform: none;
  letter-spacing: normal;
  overflow: hidden;
}
.guidance-hud.compact {
  width: min(310px, var(--quest-room, calc(100vw - 108px)), var(--survey-quest-width, 100vw));
  container-type: inline-size;
  max-height: none;
  border-radius: 13px;
}
.compact header {
  gap: 0;
  padding: 0 2px;
}
.compact header .journal-icon {
  flex-basis: 44px;
}
.compact header .ready { top: 0; }
.compact .compact-quest-open {
  padding: 0 4px;
  justify-content: flex-start;
}
.compact-quest-open {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 7px;
  text-align: left;
  background: transparent;
  border-color: transparent;
}
.compact-quest-open small {
  color: #b8d8e1;
  font-size: 10px;
  text-wrap: balance;
  overflow-wrap: anywhere;
}
@container (max-width: 156px) {
  .compact .compact-quest-open { padding-inline: 1px; }
}
@container (max-width: 198px) {
  .compact .compact-quest-open :deep(.resource-item-icon), .compact .quest-icon { display: none; }
}
.current-quest-copy { display: grid; min-width: 0; }
.compact-quest-open :deep(.resource-item-icon), .quest-icon { width: 20px; height: 20px; flex: 0 0 20px; background: transparent; }
.journal-icon { flex: 0 0 44px; width: 44px; padding: 10px; background: #102c3a88; }
.journal-icon svg { display: block; width: 22px; height: 22px; }
.guidance-hud.journal-only { width: 50px; }
.compact-quest-open strong {
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  white-space: normal;
  font-size: 12px;
  font-weight: 550;
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 44px;
  gap: 8px;
  padding: 4px 8px;
  flex-shrink: 0;
}
header b {
  color: #9de9f5;
}
header span {
  min-width: 0;
}
button {
  min-height: 44px;
  min-width: 44px;
  border: 1px solid #547d8a;
  border-radius: 6px;
  background: #153544;
  color: inherit;
  font: inherit;
  padding: 5px 8px;
  cursor: pointer;
  touch-action: manipulation;
  box-sizing: border-box;
}
button:focus-visible {
  outline: 2px solid #aeedff;
  outline-offset: -3px;
}
kbd {
  font: 10px monospace;
  color: #a6ccd8;
}
.guidance-body {
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 0 8px 8px;
  display: grid;
  gap: 6px;
}
.quest-summary {
  display: grid;
  gap: 3px;
  text-align: left;
  width: 100%;
  min-width: 0;
}
.quest-summary small {
  font-size: 9px;
  letter-spacing: 0.05em;
  color: #a2d1d4;
}
.quest-summary strong {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-weight: 600;
}
.quest-summary span {
  font-size: 10px;
  color: #a9c4cd;
}
.quest-pin {
  font-size: 11px;
}
.waypoint-row {
  display:flex;
  gap:4px;
  padding:0 6px 6px;
}
.waypoint-open {
  flex:1;
  min-width:0;
  display:flex;
  align-items:center;
  gap:7px;
  padding:5px 8px;
  text-align:left;
  color:#ffda85;
}
.waypoint-open span {
  color:#e7f5fd;
  font-size:12px;
  overflow:hidden;
  white-space:nowrap;
  text-overflow:ellipsis;
}
.waypoint-open strong {margin-left:auto; white-space:nowrap}
.clear { display:grid; place-items:center; flex:0 0 44px }
@media (pointer: coarse), (max-width: 700px) {
  .guidance-hud {
    width: min(340px, calc(100vw - 108px));
    max-height: calc(100dvh - 346px - env(safe-area-inset-bottom));
  }
  header {
    padding: 3px 6px;
    font-size: 11px;
  }
  .guidance-body {
    padding: 0 6px 6px;
  }
  .quest-summary span,
  .quest-pin {
    display: none;
  }
  .quest-summary strong {
    -webkit-line-clamp: 1;
  }
}
@media (max-height: 440px) {
  .guidance-hud {
    max-height: max(52px, min(132px, calc(100dvh - 266px - env(safe-area-inset-bottom))));
  }
  .guidance-hud.survey-active .guidance-body {
    display: none;
  }
}
@media (max-height: 440px) and (min-width: 700px) {
  header {
    padding: 0 6px;
  }
  .guidance-hud {
    width: min(720px, calc(100vw - 108px));
  }
  .quest-pin {
    display: none;
  }
  .quest-summary strong {
    -webkit-line-clamp: 1;
  }
}
header {gap:3px;padding:3px 5px}
header button {display:inline-flex;gap:4px;align-items:center;justify-content:center;padding:4px;background:transparent;border:1px solid transparent;color:#98e4fc}
header button:hover {background:#214b5d}
header .visibility[aria-pressed=false] {color:#8096a0;position:relative}
header .visibility[aria-pressed=false]::after {content:"";width:23px;height:2px;background:currentColor;position:absolute;transform:rotate(-45deg)}
header .level {white-space:nowrap;min-width:60px}
header .ready {position:absolute;top:-2px;right:0;min-width:16px;border-radius:10px;background:#98f2bc;color:#0b2832;font:700 10px/16px system-ui}
header .journal-icon {position:relative;padding:4px;flex-basis:48px}
.summary-row,.quest-summary{display:flex;align-items:center;gap:6px}
.quest-summary {padding:5px 7px;flex:1;min-width:0}
.quest-summary span {display:grid;gap:2px;color:#e3f5ff}
.quest-summary small {font-size:11px;letter-spacing:0;color:#a4d6e6}
.quest-pin {padding:4px}
</style>

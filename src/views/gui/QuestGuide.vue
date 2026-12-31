<script setup lang="ts">
import { computed, nextTick, ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { useQuestStore, type QuestObjective } from '@/stores/questStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { sharedActive } from '@/services/shared/WorldScope';
import { usePlaytestStore } from '@/stores/playtestStore';
import { useSupplyStore } from '@/stores/supplyStore';
import { useColonyStore } from '@/stores/colonyStore';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { CraftingRegistry, isRefineryRecipe } from '@/models/building/CraftingRecipe';
import { materialId, STORAGE_ACCESS_RADIUS } from '@/models/machines/MaterialAccess';
import { useQuestPlan, focusQuestRecipe } from './questPlan';
import { productionItem } from '@/models/machines/Production';
import { duration } from '@/models/machines/SupplyRunway';
import { worldPosition } from '@/models/machines/Spatial';
import ResourceItemIcon from './ResourceItemIcon.vue';
import { pointToObjective } from './guideTarget';
import { activeOrder, automaticRecipes, journalOrder, questReward } from '@/models/QuestProgress';
import QuestIcon from './QuestIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';

const guidance = useGuidanceStore(),
  quests = useQuestStore(),
  buildings = useBuildingStore();
const inventory = useInventoryStore();
const playtest = usePlaytestStore(),
  supply = useSupplyStore();
const playtestPanel = ref<HTMLDetailsElement>();
async function showPlaytestResult(action: Promise<unknown>) {
  const panel = playtestPanel.value;
  const id = playtest.record?.id;
  await action;
  await nextTick();
  if (panel?.open && panel === playtestPanel.value && id === playtest.record?.id)
    panel.querySelector('[role="alert"]')?.scrollIntoView?.({ block: 'nearest' });
}
const colony = useColonyStore();
const search = ref('');
const filter = ref<'all' | 'main' | 'optional' | 'milestones'>('all');
const listOnMobile = ref(guidance.journalView === 'list');
watch(() => guidance.journalView, view => { listOnMobile.value = view === 'list'; });
const compactQuery = '(max-width: 700px), (max-height: 460px) and (pointer: coarse)';
const compactMedia = window.matchMedia?.(compactQuery);
const compact = ref(compactMedia?.matches ?? false);
const searchInput = ref<HTMLInputElement>();
function syncCompact() { compact.value = compactMedia?.matches ?? false; }
onMounted(() => compactMedia?.addEventListener?.('change', syncCompact));
onBeforeUnmount(() => compactMedia?.removeEventListener?.('change', syncCompact));
async function browseQuests() { listOnMobile.value = true; await nextTick(); searchInput.value?.focus({ preventScroll: true }); }
async function returnToObjective() { listOnMobile.value = false; await nextTick(); detailHeading.value?.focus({ preventScroll: true }); }
const message = ref('');
const detailHeading = ref<HTMLElement>();
const questList = ref<HTMLElement>();
onMounted(() => questList.value?.querySelector('[aria-current="true"]')?.scrollIntoView?.({block:'nearest'}));
const infoPanel = ref<HTMLElement>();
const inspectedItem = ref(''),
  inspectedRecipe = ref('');
watch(search, () => {
  listOnMobile.value = true;
});
let infoTrigger: HTMLElement | null = null;
const main = computed(() => quests.objectives.filter((row) => !row.optional));
const done = computed(() => main.value.filter((row) => row.complete).length);
const completedCount = computed(() => quests.objectives.filter((row) => row.complete).length);
const filters = computed(() => [
  { id: 'all' as const, name: 'All quests', text: 'All', count: quests.objectives.length },
  { id: 'main' as const, name: 'Main quests', text: 'Main', count: main.value.length },
  {
    id: 'optional' as const,
    name: 'Optional quests',
    text: 'Optional',
    count: quests.objectives.length - main.value.length,
  },
  {
    id: 'milestones' as const,
    name: 'Milestones',
    text: 'Milestones',
    count: completedCount.value,
  },
]);
const selected = computed(
  () =>
    quests.objectives.find((row) => row.id === guidance.selectedQuestId) ??
    quests.next ??
    quests.objectives[0]
);
// Historical completion does not mean the colony's present supply remains healthy.
const recovery = computed(() =>
  selected.value?.complete && quests.next?.id === selected.value.id && !quests.next.complete
    ? quests.next
    : undefined
);
const active = computed(() =>
  activeOrder(quests.objectives, quests.next, quests.activated, guidance.trackedQuestId)
);
function group(q:QuestObjective){
  return active.value.includes(q.id)?'Active':q.complete?'Completed':'Future';
}
const rows = computed(() => {
  const query = search.value.trim().toLocaleLowerCase();
  return journalOrder(quests.objectives,active.value,quests.completed??[]).filter(
    (row) =>
      (filter.value === 'all' ||
        (filter.value === 'main' && !row.optional) ||
        (filter.value === 'optional' && row.optional) ||
        (filter.value === 'milestones' && row.complete)) &&
      (!query ||
        `${row.title} ${row.detail} ${row.chapter ?? ''}`.toLocaleLowerCase().includes(query))
  );
});
function claimed(q:QuestObjective) {
  return guidance.submittedIds.includes(q.id) || !!colony.data.questAwards[q.id];
}
const { target, plan, workshop, onHand } = useQuestPlan(selected);
const cost = computed(() => Object.entries(target.value?.resourceCost ?? {}));
function openPickup() {
  const pickup = plan.value?.pickup;
  if (!pickup || !selected.value) return;
  leaveJournal();
  quests.openTarget({ ...selected.value, inspectId: pickup.siteId, section: 'inventory' });
}
function openTank() {
  const tank = plan.value?.tank;
  if (!tank || !selected.value) return;
  const bottle = { ...selected.value, inspectId: tank.id, section: 'utility-panel', cue: 'bottle' };
  leaveJournal();
  quests.openTarget(bottle);
  pointToObjective(bottle);
}
const hasPlan = computed(
  () =>
    !existingWorkshop.value && !!plan.value &&
    (plan.value.steps.length ||
      Object.keys(plan.value.collect).length)
);
const consoleAvailable = computed(
  () =>
    selected.value?.inspectId === 'terr_a' ||
    buildings.placedBuildings.some((site) => site.id === selected.value?.inspectId)
);
const existingWorkshop = computed(() => selected.value?.id === 'borer-workshop' && consoleAvailable.value);
const consoleName = computed(() => {
  if (selected.value?.id === 'borer-workshop') return 'Open factory Connections';
  const site = buildings.placedBuildings.find(s => s.id === selected.value?.inspectId);
  return 'Open ' + (site && BuildRegistry.getById(site.blueprintId)?.name || 'machine console');
});
const destination = computed(() => {
  const objective = selected.value;
  if (!objective) return undefined;
  if (objective.waypoint) return objective.waypoint;
  const site = buildings.placedBuildings.find((site) =>
    objective.inspectId
      ? site.id === objective.inspectId
      : !!objective.blueprintId && site.blueprintId === objective.blueprintId
  );
  return site ? worldPosition(site, colony.waterContext().engineOrigin) : undefined;
});
const item = computed(() => {
  if (!inspectedItem.value) return undefined;
  try {
    return productionItem(materialId(inspectedItem.value));
  } catch {
    return undefined;
  }
});
const itemDescription = computed(() =>
  item.value ? inventory.getItemClass(item.value)?.getDescription() : ''
);
const itemRecipes = computed(() => {
  const reference = item.value;
  return reference
    ? CraftingRegistry.getAllRecipes().filter((recipe) => recipe.outputItemId === reference.id)
    : [];
});
const recipe = computed(() =>
  inspectedRecipe.value ? CraftingRegistry.getById(inspectedRecipe.value) : undefined
);
const visibility = computed(() => [
  { kind: 'quests' as const, label: 'Quest tracker', visible: guidance.questsVisible },
  { kind: 'waypoints' as const, label: 'Waypoints', visible: guidance.waypointsVisible },
  { kind: 'entrances' as const, label: 'Entrances', visible: guidance.entrancesVisible },
]);
// References explain existing quest text; only questStore decides completion.
const questRecipeReferences: Record<string, string[]> = {
  service: ['craft_maintenance_kit'],
  'utility-refill': ['melt_water_ice'],
  polar: ['melt_water_ice', 'cryogenic_wafers'],
};
const questItemReferences: Record<string, string[]> = {
  gather: ['regolith'],
  'ore-survey': ['iron_ore', 'silica_ore'],
  'ore-extraction': ['iron_ore', 'silica_ore'],
  'ore-logistics': ['iron_ore', 'silica_ore'],
  polar: ['water_ice', 'frozen_co2'],
};
const orders = computed(() => automaticRecipes[selected.value?.id ?? '']);
const suggestedRecipe = computed(() => selected.value?.orderRecipe && CraftingRegistry.getById(selected.value.orderRecipe));
const nextLesson = computed(() => {
  const row = selected.value;
  if (!row?.complete || !claimed(row) || recovery.value) return;
  const next = guidance.trackedObjective ?? quests.next;
  return next && !next.complete && next.id !== row.id ? next : undefined;
});
async function continueLesson() {
  const next = nextLesson.value;
  if (!next) return;
  search.value = '';
  filter.value = 'all';
  await nextTick();
  await choose(next);
  questList.value?.querySelector('[aria-current="true"]')?.scrollIntoView?.({block:'nearest'});
}
function opensOrder(id: string) {
  return !!orders.value?.includes(id) && consoleAvailable.value;
}
const relatedRecipes = computed(() =>
  (orders.value && target.value && !consoleAvailable.value ? [] : orders.value ?? questRecipeReferences[selected.value?.id ?? ''] ?? []).flatMap((id) => {
    const registered = CraftingRegistry.getById(id);
    return registered ? [registered] : [];
  })
);
const relatedItems = computed(() => questItemReferences[selected.value?.id ?? ''] ?? []);
watch(
  () => selected.value?.id,
  () => {
    message.value = '';
    inspectedItem.value = '';
    inspectedRecipe.value = '';
  }
);
async function choose(objective: QuestObjective) {
  guidance.selectedQuestId = objective.id;
  listOnMobile.value = false;
  await nextTick();
  detailHeading.value?.focus({ preventScroll: true });
  detailHeading.value?.scrollIntoView?.({ block: 'nearest' });
}
function objectiveStatus(q:QuestObjective) {
  if (claimed(q)) return 'Turned in';
  if (q.complete) return 'Ready to turn in';
  if (guidance.trackedQuestId===q.id) return 'Tracked';
  return group(q)==='Future'?'Upcoming':'In progress';
}
function toggleTrack(q:QuestObjective) {
  guidance.track(guidance.trackedQuestId === q.id ? null : q.id);
}
async function submit(q:QuestObjective) {
  const target = selected.value?.id;
  if (claimed(q) || !(await guidance.submit(q.id)) || selected.value?.id !== target) return;
  message.value = q.title + ' · +' + questReward(q) + ' XP';
}
function leaveJournal() {
  guidance.closeJournal();
  document.exitPointerLock?.();
}
function openConsole(orderRecipe?: string) {
  const row = selected.value;
  if (!row) return;
  const goal = orderRecipe ? { ...row, orderRecipe, section:'production-panel' } : row;
  leaveJournal();
  quests.openTarget(goal);
  pointToObjective(goal);
}
function showBlueprint() {
  if (!target.value || target.value.recipe || buildings.isPlacementPending) return;
  leaveJournal();
  useMachineStore().closeMachine();
  buildings.cancelPlacement();
  buildings.openConstruction(target.value.id);
  if (selected.value) pointToObjective({ ...selected.value, inspectId: undefined });
}
function recipeAction(id: string) {
  if (isRefineryRecipe(id))
    return buildings.placedBuildings.some(s => s.blueprintId === 'refinery_01') ? 'Open Refinery' : 'Build Refinery';
  if (opensOrder(id)) return 'Open in Orders';
  return CraftingRegistry.getById(id)?.requiresFactory ? 'Go to factory' : 'Show recipe';
}
function showRecipe(id: string, batches = 1) {
  if (opensOrder(id)) return openConsole(id);
  playtest.note('recipe-hint', id);
  const recipe = CraftingRegistry.getById(id);
  if (isRefineryRecipe(id)) {
    leaveJournal();
    return focusQuestRecipe(id, batches);
  }
  if (recipe?.requiresFactory && selected.value) {
    const job = quests.objectives.find((q) => q.recipeId === id);
    const plant = buildings.placedBuildings.find((s) =>
      s.blueprintId === 'industrial_factory_01' && s.factoryLayout === 1
    );
    const objective: QuestObjective = {
      ...(job ?? selected.value),
      recipeId: id,
      recipeBatches: batches > 1 ? batches : job?.recipeBatches,
      inspectId: job?.inspectId ?? plant?.id,
      blueprintId: 'industrial_factory_01',
      section: 'factory-bays',
    };
    leaveJournal();
    quests.openTarget(objective);
    pointToObjective(objective);
    return;
  }
  leaveJournal();
  useMachineStore().closeMachine();
  buildings.cancelPlacement();
  buildings.enterBuildMode();
  focusQuestRecipe(id, batches);
}
function revealHint(event: Event) {
  const hint = event.currentTarget as HTMLDetailsElement;
  if (hint.open) hint.scrollIntoView?.({ block: 'nearest' });
}
function markSupply(id: string, name: string) {
  const vein = quests.oreTargets[id];
  if (!vein || !selected.value) return;
  useNavigationStore().setWaypoint(vein, name, selected.value.id);
  guidance.setVisibility('waypoints', true);
  leaveJournal();
}
function markDestination() {
  if (!selected.value || !destination.value) return;
  useNavigationStore().setWaypoint(destination.value, selected.value.title, selected.value.id);
  guidance.setVisibility('waypoints', true);
  leaveJournal();
}
async function inspectItem(name: string, event?: MouseEvent) {
  infoTrigger = event?.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  inspectedRecipe.value = '';
  inspectedItem.value = name;
  await nextTick();
  infoPanel.value?.focus({ preventScroll: true });
  infoPanel.value?.scrollIntoView?.({ block: 'nearest' });
}
async function inspectRecipe(id: string, event?: MouseEvent) {
  infoTrigger = event?.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  inspectedItem.value = '';
  inspectedRecipe.value = id;
  await nextTick();
  infoPanel.value?.focus({ preventScroll: true });
  infoPanel.value?.scrollIntoView?.({ block: 'nearest' });
}
function closeInfo() {
  inspectedItem.value = '';
  inspectedRecipe.value = '';
  if (infoTrigger?.isConnected) infoTrigger.focus({ preventScroll: true });
}
function dismissInfo() {
  if (!(item.value || recipe.value)) return false;
  closeInfo();
  return true;
}
defineExpose({ dismissInfo });
</script>

<template>
  <section
    :class="['quest-guide', { 'browse-mode': listOnMobile }]"
    :data-mobile-view="listOnMobile ? 'browse' : 'detail'"
    aria-label="Colony progression"
    data-testid="quest-guide"
  >
    <div class="journal-tools">
      <button class="mobile-return" type="button" aria-label="Back to objective" title="Back to objective" @click="returnToObjective"><WorldBuildIcon name="back"/></button>
      <label class="quest-search"
        ><span class="sr-only">Search quests</span
        ><input ref="searchInput" v-model="search" type="search" placeholder="Search quests and hints"
      /></label>
      <span class="main-count">{{ done }} / {{ main.length }} main goals</span>
      <div class="quest-filters" role="group" aria-label="Quest categories">
        <button
          v-for="tab in filters"
          :key="tab.id"
          type="button"
          :aria-label="tab.name"
          :aria-pressed="filter === tab.id"
          @click="
            filter = tab.id;
            listOnMobile = true;
          "
        >
          {{ tab.text }} <span>{{ tab.count }}</span>
        </button>
      </div>
    </div>
    <div v-if="message" class="claimed-message" role="status"><WorldBuildIcon name="check"/> {{message}}</div>
    <div class="journal-split" :class="{ 'show-list': listOnMobile }">
      <nav ref="questList" class="quest-list" aria-label="Quest list">
        <template v-for="(objective,i) in rows" :key="objective.id">
          <h4 v-if="!i || group(rows[i-1])!==group(objective)" class="group-title">{{group(objective)}}</h4>
          <div class="quest-entry" :class="{chosen: selected?.id===objective.id,earned: objective.complete}">
            <button type="button" class="quest-row" :aria-label="objective.title"
              :aria-current="selected?.id===objective.id?'true':undefined" :data-testid="`quest-row-${objective.id}`"
              :data-quest-id="objective.id" @click="choose(objective)">
              <QuestIcon :id="objective.id" />
              <span class="quest-row-copy">
                <strong>{{objective.title}}</strong>
                <small>{{ objective.optional ? 'Optional' : 'Main' }} · {{objectiveStatus(objective)}}<template v-if="!claimed(objective)"> · +{{questReward(objective)}} XP</template></small>
              </span>
            </button>
            <button v-if="!objective.complete" class="row-action" type="button"
              :aria-label="(guidance.trackedQuestId===objective.id?'Stop tracking ':'Track ')+objective.title"
              :title="guidance.trackedQuestId===objective.id?'Stop tracking':'Track quest'"
              :aria-pressed="guidance.trackedQuestId===objective.id" @click="toggleTrack(objective)">
              <WorldBuildIcon name="center"/>
            </button>
            <button v-else-if="!claimed(objective)" type="button" class="row-action claim"
              :title="'Turn in for '+questReward(objective)+' XP'" :aria-label="'Turn in '+objective.title"
              :disabled="!!guidance.submitting" @click="submit(objective)"><WorldBuildIcon name="collect"/></button>
            <span v-else class="row-action"><WorldBuildIcon name="check"/></span>
          </div>
        </template>
        <p v-if="!rows.length" class="empty-list">
          No quests match this view. Try another category or clear your search.
        </p>
      </nav>
      <article v-if="selected" :key="selected.id" class="quest-detail" data-testid="quest-detail">
        <section class="quest-intro">
        <button class="mobile-browse" type="button" @click="browseQuests">
          ← Browse all quests
        </button>
        <div class="quest-meta">
          <span>{{ selected.optional ? 'OPTIONAL PROJECT' : 'MAIN COLONY PATH' }}</span
          ><span :class="{ earned: selected.complete }">{{ objectiveStatus(selected) }}</span>
        </div>
        <h3 ref="detailHeading" tabindex="-1"><QuestIcon :id="selected.id"/> {{ selected.title }} <small v-if="!claimed(selected)">+{{questReward(selected)}} XP</small></h3>
        <p v-if="selected.progress && !selected.complete" class="quest-meter">
          <progress :value="selected.progress[0]" :max="selected.progress[1]" :aria-label="selected.title" />
          {{ selected.progress[0] }} / {{ selected.progress[1] }} {{ selected.progress[2] }}
        </p>
        <p class="quest-description">{{ selected.detail }}</p>
        <aside v-if="recovery" class="recovery-warning" role="status">
          <strong>Current priority: {{ recovery.title }}</strong>
          <p>This milestone was earned earlier. Your colony needs this service restored now.</p>
          <p>{{ recovery.detail }}</p>
        </aside>
        <section
          v-if="quests.warnings.length"
          class="quest-block colony-warnings"
          aria-label="Current colony warnings"
        >
          <h4>Current colony warnings</h4>
          <p v-for="warning in quests.warnings" :key="warning" role="status">{{ warning }}</p>
        </section>
        <div v-if="!existingWorkshop && !selected.complete && plan?.collections.length" class="quest-gather">
          <details v-for="row in plan.collections" :key="row.id" :data-testid="'gather-' + row.id" @toggle="revealHint">
            <summary>
              <ResourceItemIcon :item="row.id" decorative />
              <span>Gather {{ row.missing }} {{ row.name }}</span>
              <small>{{ row.have }} / {{ row.total }}</small>
              <span aria-hidden="true" class="expand">⌄</span>
            </summary>
            <div class="gather-hint">
              <small>Pack {{ row.pack }} · Storage {{ row.storage }} within {{ STORAGE_ACCESS_RADIUS }} m</small>
              <span>{{ row.hint }}</span>
              <button v-if="quests.oreTargets[row.id]" type="button" @click="markSupply(row.id, row.name)">
                <WorldBuildIcon name="pin"/>Mark {{ row.name }}
              </button>
            </div>
          </details>
        </div>
        <div class="objective-actions">
          <button v-if="!existingWorkshop && plan?.tank && !selected.complete" class="next-step" data-testid="quest-bottle" @click="openTank">
            <ResourceItemIcon item="water" decorative /> {{ plan.task }}
          </button>
          <button v-else-if="!existingWorkshop && plan?.pickup && !selected.complete" class="next-step" data-testid="quest-pickup" @click="openPickup">
            <WorldBuildIcon name="collect"/> {{ plan.task }}
          </button>
          <button v-else-if="selected.id !== 'borer-workshop' && plan?.ready && !selected.complete && plan.ready.recipe.id !== selected.recipeId"
            type="button" class="next-step" data-testid="quest-ingredient" @click="showRecipe(plan.ready.recipe.id, plan.ready.batches)">
            <ResourceItemIcon :item="plan.ready.recipe.outputItemId" decorative /> {{ plan.task }}
          </button>
          <button
            type="button"
            v-if="!selected.complete" data-testid="quest-track"
            :aria-pressed="guidance.trackedQuestId === selected.id"
            @click="toggleTrack(selected)"
          >
            <WorldBuildIcon name="center"/> {{ guidance.trackedQuestId === selected.id ? 'Stop tracking' : 'Track quest' }}</button
          ><button v-else-if="!claimed(selected)" class="claim" type="button" data-testid="quest-submit" :disabled="!!guidance.submitting" @click="submit(selected)"><WorldBuildIcon name="collect"/>{{ guidance.submitting === selected.id ? 'Saving…' : 'Turn in · +' + questReward(selected) + ' XP' }}</button>
          <button v-if="nextLesson" class="next-step" data-testid="quest-continue" type="button" @click="continueLesson">
            <QuestIcon :id="nextLesson.id"/>Next · {{ nextLesson.title }}
          </button>
          <button v-if="consoleAvailable && !selected.recipeId" type="button" @click="openConsole()"><WorldBuildIcon name="console"/>
            <template v-if="orders && selected.section === 'queue'">Open Queue</template>
            <template v-else-if="orders && selected.cue !== 'enable'">{{ selected.blueprintId === 'refinery_01' ? 'Open Refinery' : 'Open Orders' }}<template v-if="suggestedRecipe && !selected.complete"> · {{suggestedRecipe.name}}</template></template>
            <template v-else>
            {{
              selected.inspectId === 'terr_a' ? (selected.section === 'colony-ops' ? 'Open Terr-A' : 'Open ore survey') : consoleName
            }}</template></button
          ><button v-if="target && !target.recipe && !(selected.id === 'borer-workshop' && consoleAvailable)" type="button" @click="showBlueprint"><WorldBuildIcon name="structures"/>Open build menu</button><button v-if="selected.recipeId && (selected.section === 'factory-bays' || !plan?.ready || plan.ready.recipe.id === selected.recipeId)" type="button" @click="showRecipe(selected.recipeId)"><WorldBuildIcon name="build"/>{{ CraftingRegistry.getById(selected.recipeId)?.requiresFactory ? (consoleAvailable ? 'Open factory' : 'Build factory') : 'Show craft recipe' }}</button><button
            v-if="destination"
            type="button"
            data-testid="quest-destination"
            @click="markDestination"
          >
            <WorldBuildIcon name="pin"/>{{(selected.id === 'excavation' || orders) && selected.waypoint ? 'Mark ore vein' : 'Mark destination'}}
          </button>
        </div>
        </section>
        <section v-if="target && !(selected.id === 'borer-workshop' && consoleAvailable)" class="quest-block" :aria-label="target.recipe ? 'Craft recipe requirements' : 'Blueprint resource requirements'">
          <h4>{{ target.name }} · {{ target.recipe ? 'recipe inputs' : 'blueprint resources' }}<span v-if="(selected.recipeBatches ?? 1) > 1"> × {{ selected.recipeBatches }} batches</span></h4>

          <div class="resource-requirements">
            <button
              v-for="[name, needed] in cost"
              :key="name"
              type="button"
              class="resource-button"
              :class="{ short: onHand(name) < needed }"
              :aria-label="`Information about ${name}`"
              @click="inspectItem(name, $event)"
            >
              <ResourceItemIcon :item="name" decorative /><span
                ><strong>{{ name }}</strong
                ><small>{{ onHand(name) }} / {{ needed }} available</small></span
              ><span aria-hidden="true" class="info-mark">ⓘ</span>
            </button>
          </div>
          <p class="subtle">
            Pack + storage within {{ STORAGE_ACCESS_RADIUS }} m
            <template v-if="workshop"> + selected factory stock and incoming parts</template>
            <template v-else> · Terrain costs shown at placement</template>
          </p>
        </section>
        <section
          v-if="relatedItems.length || relatedRecipes.length"
          class="quest-block"
          aria-label="Quest resource and recipe references"
        >
          <h4>Quest resources and recipes</h4>
          <div class="recipe-equation">
            <button
              v-for="id in relatedItems"
              :key="id"
              type="button"
              :aria-label="`Information about ${productionItem(id).name}`"
              @click="inspectItem(id, $event)"
            >
              <ResourceItemIcon :item="id" decorative />{{ productionItem(id).name }}
            </button>
          </div>
          <article
            v-for="reference in relatedRecipes"
            :key="reference.id"
            class="recipe-information"
          >
            <strong>{{ reference.name }}</strong>
            <p>{{ reference.description }}</p>
            <div class="recipe-equation">
              <button
                v-for="[name, quantity] in Object.entries(reference.inputs)"
                :key="name"
                type="button"
                :aria-label="`Information about ${name}`"
                @click="inspectItem(name, $event)"
              >
                <ResourceItemIcon :item="name" decorative />{{ quantity }} {{ name }}</button
              ><span aria-hidden="true">→</span
              ><button
                type="button"
                :aria-label="`Information about ${productionItem(reference.outputItemId).name}`"
                @click="inspectItem(reference.outputItemId, $event)"
              >
                <ResourceItemIcon :item="reference.outputItemId" decorative />{{
                  reference.outputQuantity
                }}
                {{ productionItem(reference.outputItemId).name }}
              </button>
            </div>
        <div class="objective-actions">
              <button
                type="button"
                :aria-label="`Recipe information: ${reference.name}`"
                @click="inspectRecipe(reference.id, $event)"
              >
                Recipe details</button
              ><button
                type="button"
                :data-testid="`show-recipe-${reference.id}`"
                @click="showRecipe(reference.id)"
              >
                {{ recipeAction(reference.id) }}
              </button>
            </div>
          </article>
          <p class="subtle">
            Amounts are per recipe batch. Follow the objective above for the required deliveries or
            completed cycles.
          </p>
        </section>
        <section v-if="hasPlan && plan" class="quest-block" aria-label="Resource and recipe hints">
          <details class="crafting-plan" :open="!compact && plan.steps.length > 1">
          <summary>Crafting plan &amp; hints <span>{{ target?.name }}</span></summary>
          <p v-if="Object.keys(plan.collect).length">
            Collect from machines:
            <button
              v-for="[name, quantity] in Object.entries(plan.collect)"
              :key="name"
              class="text-resource"
              type="button"
              @click="inspectItem(name, $event)"
            >
              {{ quantity }} {{ name }}
            </button>
          </p>
          <ol class="recipe-plan">
            <li v-for="step in plan.steps" :key="step.recipeId">
              <span class="plan-step">
                <ResourceItemIcon :item="CraftingRegistry.getById(step.recipeId)?.outputItemId ?? ''" decorative />
                {{ CraftingRegistry.getById(step.recipeId)?.name }} × {{ step.batches }} {{ step.batches === 1 ? 'batch' : 'batches' }}
              </span>
              <div>
                <button
                  type="button"
                  :aria-label="`Recipe information: ${CraftingRegistry.getById(step.recipeId)?.name}`"
                  @click="inspectRecipe(step.recipeId, $event)"
                >
                  Recipe details</button
                ><button
                  type="button"
                  :data-testid="`show-recipe-${step.recipeId}`"
                  @click="showRecipe(step.recipeId, step.batches)"
                >
                  {{ recipeAction(step.recipeId) }}
                </button>
              </div>
            </li>
          </ol>
          <p class="subtle">
            Recipe links open the matching station or build menu. You confirm each action.
          </p>
          </details>
        </section>
        <section
          v-if="item || recipe"
          ref="infoPanel"
          class="quest-item-info quest-block"
          tabindex="-1"
          aria-label="Item and recipe information"
          data-testid="quest-item-info"
        >
          <header>
            <h4>{{ item?.name ?? recipe?.name }}</h4>
            <button type="button" aria-label="Close item information" @click="closeInfo">
              Close
            </button>
          </header>
          <template v-if="item"
            ><div class="item-description">
              <ResourceItemIcon :item="item.id" decorative />
              <p>
                {{
                  itemDescription ||
                  'A colony resource. Available production recipes are listed below.'
                }}
              </p>
            </div>
            <p v-if="!itemRecipes.length" class="subtle">
              No manufacturing recipe is registered for this resource. Follow the quest’s gathering
              or survey instructions.
            </p>
            <article v-for="source in itemRecipes" :key="source.id" class="recipe-information">
              <strong>{{ source.name }}</strong>
              <p>{{ source.description }}</p>
              <div class="recipe-equation">
                <button
                  v-for="[name, quantity] in Object.entries(source.inputs)"
                  :key="name"
                  type="button"
                  :aria-label="`Information about ${name}`"
                  @click="inspectItem(name, $event)"
                >
                  <ResourceItemIcon :item="name" decorative />{{ quantity }} {{ name }}</button
                ><span aria-hidden="true">→</span
                ><span>{{ source.outputQuantity }} {{ item.name }}</span>
              </div>
              <button type="button" @click="showRecipe(source.id)">{{ recipeAction(source.id) }}</button>
            </article></template
          ><template v-else-if="recipe"
            ><p>{{ recipe.description }}</p>
            <div class="recipe-equation">
              <button
                v-for="[name, quantity] in Object.entries(recipe.inputs)"
                :key="name"
                type="button"
                :aria-label="`Information about ${name}`"
                @click="inspectItem(name, $event)"
              >
                <ResourceItemIcon :item="name" decorative />{{ quantity }} {{ name }}</button
              ><span aria-hidden="true">→</span
              ><button
                type="button"
                :aria-label="`Information about ${productionItem(recipe.outputItemId).name}`"
                @click="inspectItem(recipe.outputItemId, $event)"
              >
                <ResourceItemIcon :item="recipe.outputItemId" decorative />{{
                  recipe.outputQuantity
                }}
                {{ productionItem(recipe.outputItemId).name }}
              </button>
            </div>
            <button type="button" @click="showRecipe(recipe.id)">{{ recipeAction(recipe.id) }}</button></template
          >
        </section>
        <p
          v-if="guidance.storageMessage"
          role="status"
          class="journal-message"
          data-testid="guidance-storage-message"
        >
          {{ guidance.storageMessage }}
        </p>


        <details class="colony-context">
          <summary>Supply runway and replacement outposts</summary>
          <p v-for="source in supply.sources" :key="source.id">
            {{ source.kind }} · {{ source.left.toFixed(1) }} / {{ source.capacity }} ·
            {{ duration(source.seconds) }} at full output{{ source.active ? '' : ' · paused'
            }}<button
              v-if="
                source.critical &&
                supply.replacements.some((row) => row.source.id === source.id && row.point)
              "
              type="button"
              @click="supply.pin(source.id)"
            >
              Mark replacement site
            </button>
          </p>
          <p>
            Drinking-water reserve: {{ duration(supply.reserves.waterSeconds) }} · food:
            {{ duration(supply.reserves.foodSeconds) }} without incoming supply. Drinking-water time
            assumes irrigation is paused.
          </p>
        </details>
        <details ref="playtestPanel" class="colony-context" data-testid="local-playtest">
          <summary>{{ sharedActive() ? 'Shared playtest record' : 'Local playtest record' }}</summary>
          <p>
            Foreground time: {{ duration(playtest.record?.foregroundSeconds ?? 0) }}. Existing
            progress is a baseline, never a zero-second lesson. {{ sharedActive() ? 'Everyone in this colony can read and edit this record.' : 'Records stay in this browser.' }}
          </p>
          <label v-if="playtest.record"
            >What was unclear?<textarea
              :value="playtest.record.feedback"
              :disabled="playtest.starting"
              @input="playtest.editFeedback(($event.target as HTMLTextAreaElement).value)"
              maxlength="1000"
              @change="showPlaytestResult(playtest.persist())"
            /></label
          >
          <p v-if="playtest.conflict != null" role="alert">
            Feedback changed. Saved text: “{{ playtest.conflict }}”. Edit your draft to merge it.
          </p>
          <p v-if="playtest.priorDraft" role="status">
            Unsaved text from the previous measurement: {{ playtest.priorDraft.feedback }}
          </p>
          <button type="button" :disabled="!playtest.record || playtest.starting || playtest.conflict != null" @click="showPlaytestResult(playtest.download())">Export playtest JSON</button>
          <button type="button" :disabled="playtest.starting" @click="showPlaytestResult(playtest.start())">{{ playtest.starting ? 'Starting…' : 'Start a new measurement' }}</button>
          <p v-if="playtest.storageMessage && !playtest.starting" role="alert">{{ playtest.storageMessage }}</p>
        </details>
      </article>
      <p v-else class="empty-list">No objectives are available yet.</p>
    </div>
        <details class="guidance-visibility">
          <summary>On-screen guidance</summary>
          <label v-for="option in visibility" :key="option.kind"
            ><input
              type="checkbox"
              :checked="option.visible"
              @change="
                guidance.setVisibility(option.kind, ($event.target as HTMLInputElement).checked)
              "
            />{{ option.label }}</label
          >
          <ul class="navigation-legend" aria-label="Minimap marker legend">
            <li><span class="legend-player" aria-hidden="true">●</span>White / cyan dot · you</li>
            <li>
              <span class="legend-waypoint" aria-hidden="true">◆</span>Gold diamond · saved waypoint
            </li>
            <li><span class="legend-door" aria-hidden="true">▣</span>Cyan square · entrance</li>
            <li><span aria-hidden="true">▲</span>Edge arrow · offscreen minimap target</li>
          </ul>
          <p class="subtle">
            Hiding guidance changes visibility only. Your saved destination and entrance markers are
            kept.
          </p>
        </details>
  </section>
</template>

<style scoped>
.quest-guide {
  color: #dfedf2;
  font:
    13px/1.5 system-ui,
    sans-serif;
  text-transform: none;
  letter-spacing: normal;
  font-weight: 400;
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  height: 100%;
  overflow: hidden;
  overflow-wrap: anywhere;
}
*,
*::before,
*::after {
  box-sizing: border-box;
}
.journal-tools {
  padding: 12px 20px;
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  border-bottom: 1px solid #355365;
}
.quest-search {
  flex: 1 1 210px;
}
.quest-search input {
  width: 100%;
  height: 44px;
  border: 1px solid #476978;
  border-radius: 6px;
  background: #0a1c28;
  color: #eff9fc;
  font: inherit;
  padding: 10px 12px;
}
.quest-search input::placeholder {
  color: #9bb5c1;
}
button {
  min-height: 44px;
  min-width: 44px;
  padding: 9px 12px;
  border: 1px solid #466b7d;
  border-radius: 6px;
  background: #193c4d;
  color: #e5f5fa;
  font: inherit;
  cursor: pointer;
  white-space: normal;
  overflow-wrap: anywhere;
  max-width: 100%;
}
button:hover {
  background: #245466;
}
button:disabled {
  opacity: 0.6;
  cursor: default;
}
button:focus-visible,
input:focus-visible,
textarea:focus-visible,
summary:focus-visible,
[tabindex='-1']:focus-visible {
  outline: 2px solid #90e2f4;
  outline-offset: 2px;
}
.quest-filters {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
}
.quest-filters button {
  font-size: 11px;
  padding: 8px 11px;
  background: #102735;
}
.quest-filters button[aria-pressed='true'] {
  border-color: #79c4d1;
  background: #285263;
  color: #f6ffff;
}
.quest-filters button span {
  margin-left: 5px;
  color: #b9d3dc;
  font-variant-numeric: tabular-nums;
}
.journal-split {
  display: grid;
  grid-template-columns: minmax(230px, 31%) minmax(0, 1fr);
  min-height: 0;
  flex: 1;
}
.quest-list,
.quest-detail {
  min-width: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: #476a7c transparent;
}
.quest-list {
  padding: 12px;
  border-right: 1px solid #355365;
  background: #0b1c28;
}
.empty-list {
  margin: 18px;
  color: #abc4ce;
}
.quest-detail {
  padding: 22px 24px 30px;
  background: #102533;
}
.quest-meta {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  font-size: 9px;
  letter-spacing: 0.06em;
  color: #9cbcc8;
}
.quest-meta .earned {
  color: #b8db9e;
}
h3 {
  margin: 10px 0 14px;
  color: #f0f8fb;
  font-size: 23px;
  line-height: 1.2;
  font-weight: 550;
  letter-spacing: -0.025em;
}
h4 {
  font-size: 13px;
  font-weight: 600;
  color: #d5ecf2;
  margin: 0 0 9px;
}
p {
  margin: 8px 0;
}
.quest-description {
  color: #bed4de;
  line-height: 1.7;
}
.objective-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 17px 0;
}
.objective-actions button[aria-pressed='true'] {
  border-color: #dab57a;
  color: #f5d7a6;
}
.quest-block {
  border-top: 1px solid #355365;
  padding: 17px 0;
}
.subtle {
  color: #9db9c7;
  font-size: 11px;
  line-height: 1.6;
}
.resource-requirements {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 8px;
  margin: 12px 0;
}
.resource-button {
  display: flex;
  align-items: center;
  gap: 9px;
  text-align: left;
  background: #173646;
}
.resource-button > span:not(.info-mark) {
  display: grid;
  gap: 3px;
  flex: 1;
}
.resource-button strong {
  font-size: 12px;
  font-weight: 550;
}
.resource-button small {
  font-size: 11px;
  color: #aec6cf;
}
.resource-button.short small {
  color: #eec58c;
}
.resource-button :deep(img) {
  width: 32px;
  height: 32px;
}
.info-mark {
  color: #8dbbc9;
}
.text-resource {
  padding: 7px 10px;
  margin: 4px 4px 4px 0;
  font-size: 12px;
}
.recipe-plan {
  padding-left: 22px;
  margin: 12px 0;
}
.recipe-plan li {
  padding: 7px 0;
}
.recipe-plan li > div {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 7px;
}
.recipe-plan button {
  font-size: 11px;
}
.quest-item-info {
  border: 1px solid #73a6b7;
  border-radius: 7px;
  padding: 15px;
  margin: 0 0 16px;
  background: #0b1b27;
}
.quest-item-info > header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
.quest-item-info > header h4 {
  margin: 0;
}
.item-description {
  display: flex;
  gap: 12px;
  align-items: center;
  margin-top: 12px;
}
.item-description p {
  color: #c1d6df;
  font-size: 12px;
}
.recipe-information {
  border-top: 1px solid #345363;
  margin-top: 14px;
  padding-top: 14px;
}
.recipe-information > strong {
  color: #c7e7ef;
}
.recipe-information p {
  font-size: 12px;
  color: #aac4d0;
}
.recipe-equation {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  margin: 12px 0;
}
.recipe-equation button {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
}
.recipe-equation :deep(img) {
  width: 25px;
  height: 25px;
}
.journal-message {
  color: #c4e6b1;
}
.recovery-warning,
.colony-warnings {
  color: #f0cba2;
}
.recovery-warning {
  padding: 12px 14px;
  border: 1px solid #a87e4d;
  border-radius: 6px;
  background: #3d3025;
  margin: 14px 0;
}
.recovery-warning p {
  font-size: 12px;
}
details {
  border-top: 1px solid #355365;
  padding: 4px 0;
}
summary {
  min-height: 44px;
  padding: 11px 0;
  cursor: pointer;
  color: #b7d2dd;
  font-size: 12px;
}
details p {
  color: #aec6d0;
  font-size: 11px;
}
details button {
  margin: 5px 5px 5px 0;
}
.guidance-visibility { flex: 0 0 auto; margin: 0 10px 4px; max-height: 32dvh; overflow-y: auto; overscroll-behavior: contain; }
.guidance-visibility label {
  display: flex;
  align-items: center;
  min-height: 44px;
  gap: 10px;
  padding: 6px 0;
}
.guidance-visibility input {
  width: 20px;
  height: 20px;
  accent-color: #86c7d1;
}
.navigation-legend {
  list-style: none;
  padding: 8px 0;
  margin: 0;
  display: grid;
  gap: 8px;
  color: #bad0da;
  font-size: 11px;
}
.navigation-legend li {
  display: flex;
  align-items: center;
  gap: 9px;
}
.navigation-legend span {
  display: inline-block;
  flex: 0 0 20px;
  text-align: center;
  font-size: 15px;
}
.navigation-legend .legend-player {
  color: #fff;
  text-shadow: 0 0 3px #95edff;
}
.navigation-legend .legend-waypoint {
  color: #ffcf72;
}
.navigation-legend .legend-door {
  color: #84ebff;
}
.colony-context label {
  display: block;
  color: #a9c5d0;
  font-size: 12px;
}
textarea {
  display: block;
  width: 100%;
  min-height: 80px;
  background: #0a1e2c;
  color: #eff8fc;
  border: 1px solid #4d7183;
  margin-top: 8px;
  padding: 10px;
  font: inherit;
}
.mobile-browse, .mobile-return {
  display: none;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
@media (max-width: 700px), (max-height: 460px) and (pointer: coarse) {
  .journal-tools {
    padding: 10px 14px;
    gap: 8px;
  }
  .quest-search {
    flex-basis: 100%;
  }
  .quest-filters {
    width: 100%;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 4px;
  }
  .quest-filters button {
    padding: 7px 4px;
    font-size: 10px;
  }
  .quest-filters button span {
    display: block;
    margin: 0;
    font-size: 9px;
  }
  .journal-split {
    display: block;
    overflow: hidden;
    position: relative;
  }
  .quest-list,
  .quest-detail {
    height: 100%;
  }
  .quest-list {
    display: none;
    border-right: 0;
    padding: 10px 12px;
  }
  .quest-detail {
    padding: 12px 16px 24px;
  }
  .journal-split.show-list .quest-list {
    display: block;
  }
  .journal-split.show-list .quest-detail {
    display: none;
  }
  .mobile-browse {
    display: block;
    margin-bottom: 14px;
    font-size: 12px;
    background: #153746;
  }
  h3 {
    font-size: 21px;
  }
  .quest-meta {
    font-size: 9px;
  }
  .resource-requirements {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .objective-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
  }
  .objective-actions button {
    font-size: 11px;
  }
  .quest-item-info {
    padding: 12px;
  }
}
@media (max-height: 460px) and (min-width: 701px) {
  .journal-tools {
    padding-block: 8px;
  }
  .quest-detail {
    padding-top: 12px;
  }
  h3 {
    font-size: 19px;
  }
}

/* Keep text opaque while the scene remains visible through the panel. */
.quest-detail { background: transparent; }
.quest-list { background: #071a2694; }
.quest-block { background: #0a213078; }
.crafting-plan > summary { min-height:44px; cursor:pointer; display:list-item; color:#eaf7fb; font-weight:600; padding:10px 2px; }
.crafting-plan > summary span { display:block; color:#b8d2dc; font-size:11px; font-weight:400; }
@media (max-width:700px), (max-height:460px) and (pointer:coarse) {

  .journal-tools { display:none; }
  .browse-mode .journal-tools { display:flex; padding:8px 12px; gap:6px; }
  .mobile-return { display:grid; place-items:center; flex:0 0 44px; }
  .quest-search {flex:1 1 0;min-width:0}
  .mobile-browse { margin-bottom:8px; padding:7px 10px; }
  .quest-detail { padding:10px 12px calc(18px + env(safe-area-inset-bottom)); }
  h3 { font-size:19px; margin-top:7px; }
  .quest-description { font-size:12px; line-height:1.45; }
  .quest-block { padding:10px; margin-top:12px; }
  .resource-button { min-width:0; padding:7px; gap:5px; }
  .resource-button strong { font-size:11px; }
  .resource-button small { font-size:10px; }
  .resource-button .info-mark { display:none; }
  .quest-filters button span { display:inline; margin-left:3px; }
}

.main-count {align-self:center;font-size:12px;color:#a7cdda}
.journal-tools {padding:8px 14px;align-items:center}
.journal-split {grid-template-columns:minmax(275px,34%) minmax(0,1fr)}
.quest-list {padding:8px}
.group-title {margin:9px 6px;color:#a7d9ee;font-weight:600;font-size:11px;letter-spacing:.12em;text-transform:uppercase}
.quest-entry {display:flex;align-items:center;border:1px solid #29495b;background:#112a38bd;border-radius:8px;margin-bottom:5px}
.quest-entry.chosen {background:#1c4559;border-color:#7cdfff;box-shadow:inset 3px 0 #7cdfff}
.quest-entry .quest-row {display:flex;flex:1;align-items:center;gap:9px;background:transparent;border:0;padding:10px;min-width:0;text-align:left}
.quest-entry:hover {border-color:#6093a9}
.quest-row-copy{display:grid;gap:4px;min-width:0}
.quest-row-copy strong{font-size:13px;line-height:1.3;font-weight:600}
.quest-row-copy small {font-size:11px;color:#afc9d7;line-height:1.3}
.quest-entry.earned {background:#c1ebd2;border-color:#91d4ad}
.quest-entry.earned.chosen {background:#d7f8e4;border-color:#84e9bf;box-shadow:inset 4px 0 #1b9267}
.earned .quest-row, .earned .quest-row-copy strong, .earned .row-action {color:#103e32}
.earned .quest-row-copy small {color:#235847}
.earned .quest-emblem {background:#17453f}
.earned .row-action.claim {background:#1b624c;color:white;margin-right:4px}
.earned .row-action.claim:hover {background:#103e32}
.row-action {display:grid;place-items:center;width:44px;height:44px;border:0;color:#a1c5d4;background:none}
.row-action:hover,.row-action[aria-pressed=true] {background:#214155;color:#ffd078}
button.claim {color:#93ffcd;background:#18443e;border-color:#4b9a83}
.claimed-message {display:flex;align-items:center;justify-content:center;gap:8px;padding:6px;color:#8affd1;background:#143d37}
.quest-detail {padding:0;scroll-padding-block:12px}
.quest-detail>.quest-intro,.quest-detail>.quest-block,.quest-detail>.colony-context,.quest-detail>.journal-message{padding:16px 20px;margin:0}
.quest-intro {background:#102b3bbd}
.quest-intro h3 {display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:9px 0}
.quest-intro h3 small {font:600 12px system-ui;color:#ffd38c;border-radius:12px;padding:4px 9px;background:#493920}
.quest-description{line-height:1.5;font-size:14px}
.objective-actions{margin:12px 0 0;gap:6px}
.objective-actions button {font-size:13px;padding:7px 10px}
.quest-intro .objective-actions button:not([data-testid="quest-track"]){order:-1}
.quest-detail>.colony-context {padding-block:6px}
@media(max-width:920px){.main-count{display:none}.quest-entry .quest-row {padding:8px;gap:6px}}
@media(max-width:700px),(max-height:460px) and (pointer:coarse){
 .quest-detail>.quest-intro,.quest-detail>.quest-block,.quest-detail>.colony-context{padding:10px 12px}
 .quest-intro h3{font-size:18px}
 .quest-description{font-size:13px}
 .objective-actions button{font-size:12px;padding:5px}
 .mobile-browse{margin-bottom:8px}
}
.quest-gather { display:grid; align-items:start; grid-template-columns:repeat(auto-fit,minmax(min(100%,242px),1fr)); gap:6px; margin-block:10px }
.quest-gather details { margin:0; padding:0; background:#0c2231; border:1px solid #416576; border-radius:8px }
.quest-gather summary { display:flex; align-items:center; gap:7px; padding:4px 8px; min-height:44px; font-size:13px; color:#ffcf93 }
.quest-gather summary::-webkit-details-marker { display:none }
.quest-gather summary small { color:#d2e6ee; margin-left:auto; white-space:nowrap; font-variant-numeric:tabular-nums }
.quest-gather .resource-item-icon { width:24px; height:24px }
.quest-gather details[open] .expand { transform:rotate(180deg) }
.gather-hint { display:grid; gap:6px; padding:0 10px 10px; color:#cde5ef; font-size:13px }
.quest-intro .next-step { background:#15506a; border-color:#71deff }
.next-step .resource-item-icon, .plan-step .resource-item-icon { width:24px; height:24px }
.plan-step { display:inline-flex; align-items:center; gap:8px }
</style>

<style>
.quest-meter progress { accent-color: #5ae9d5; max-width: 42%; }
.quest-focus {
  outline: 3px solid #ffce71 !important;
  outline-offset: -3px;
  box-shadow: inset 0 0 0 4px #392406, 0 0 12px #ffb84d60 !important;
  scroll-margin-block: 12px;
}
@media (prefers-reduced-motion: no-preference) {
  .quest-focus { animation: quest-pulse 1s ease-in-out 3 alternate; }
  @keyframes quest-pulse { to { outline-color: #fff5cf; outline-offset: -5px; } }
}
</style>

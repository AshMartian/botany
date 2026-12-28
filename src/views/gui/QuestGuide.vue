<script setup lang="ts">
import { computed, nextTick, ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { useQuestStore, type QuestObjective } from '@/stores/questStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { usePlaytestStore } from '@/stores/playtestStore';
import { useSupplyStore } from '@/stores/supplyStore';
import { useColonyStore } from '@/stores/colonyStore';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { materialId, STORAGE_ACCESS_RADIUS } from '@/models/machines/MaterialAccess';
import { planConstruction, planCrafting } from '@/models/machines/Progression';
import { productionItem, productionItemIds } from '@/models/machines/Production';
import { duration } from '@/models/machines/SupplyRunway';
import { worldPosition } from '@/models/machines/Spatial';
import ResourceItemIcon from './ResourceItemIcon.vue';
import { requestHubCard } from './hubNavigation';
import { pointTo, pointToObjective } from './guideTarget';
import { equipment } from '@/models/common/character/Workshop';

const guidance = useGuidanceStore(),
  quests = useQuestStore(),
  buildings = useBuildingStore();
const materials = useMaterialStore(),
  inventory = useInventoryStore();
const playtest = usePlaytestStore(),
  supply = useSupplyStore();
const colony = useColonyStore();
const levels = computed(() => [1, 2, 3, 4, 5].map(level => {
  const recipes = CraftingRegistry.getAllRecipes().filter(r => r.level === level && !r.retired);
  const parts = Object.values(equipment(0, true, true, true)).flatMap(group =>
    Object.entries(group).filter(([, gate]) => gate === 'Level ' + level).map(([name]) => name)
  );
  return { level, names: [...recipes.map(r => r.name.replace(/^Craft /, '')), ...new Set(parts)] };
}));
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
const rows = computed(() => {
  const query = search.value.trim().toLocaleLowerCase();
  return quests.objectives.filter(
    (row) =>
      (filter.value === 'all' ||
        (filter.value === 'main' && !row.optional) ||
        (filter.value === 'optional' && row.optional) ||
        (filter.value === 'milestones' && row.complete)) &&
      (!query ||
        `${row.title} ${row.detail} ${row.chapter ?? ''}`.toLocaleLowerCase().includes(query))
  );
});
const submitted = computed(
  () => !!selected.value && guidance.submittedIds.includes(selected.value.id)
);
const target = computed(() => {
  const goal = selected.value;
  const recipe = goal?.recipeId ? CraftingRegistry.getById(goal.recipeId) : undefined;
  if (recipe) return { id: recipe.id, name: recipe.name, description: recipe.description, resourceCost: recipe.inputs, recipe: true };
  if (goal?.inspectId && buildings.placedBuildings.some(site => site.id === goal.inspectId)) return;
  const blueprint = goal?.blueprintId ? BuildRegistry.getById(goal.blueprintId) : undefined;
  return blueprint ? { ...blueprint, recipe: false } : undefined;
});
const cost = computed(() => Object.entries(target.value?.resourceCost ?? {}));
const funding = computed(() =>
  target.value ? materials.accessSnapshot(target.value.resourceCost) : undefined
);
const plan = computed(() => {
  const blueprint = target.value,
    quote = funding.value;
  if (!blueprint || !quote) return undefined;
  const counts = Object.fromEntries(
    productionItemIds().map((id) => [productionItem(id).name, quote.available[id] ?? 0])
  );
  return blueprint.recipe
    ? planCrafting(blueprint.id, counts, {}, selected.value?.fundingMode)
    : planConstruction(blueprint.id, counts, {}, selected.value?.fundingMode);
});
const hasPlan = computed(
  () =>
    !!plan.value &&
    (plan.value.steps.length ||
      Object.keys(plan.value.gather).length ||
      Object.keys(plan.value.collect).length)
);
const consoleAvailable = computed(
  () =>
    selected.value?.inspectId === 'terr_a' ||
    buildings.placedBuildings.some((site) => site.id === selected.value?.inspectId)
);
const consoleName = computed(() => {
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
  processing: ['refine_iron_ore', 'refine_silica_ore', 'refine_iron', 'refine_silicon'],
  service: ['craft_maintenance_kit'],
  'service-parts': ['craft_maintenance_kit'],
  'utility-refill': ['melt_water_ice'],
  'ore-refining': ['refine_iron_ore', 'refine_silica_ore'],
  polar: ['melt_water_ice', 'cryogenic_wafers'],
};
const questItemReferences: Record<string, string[]> = {
  gather: ['regolith'],
  'ore-survey': ['iron_ore', 'silica_ore'],
  'ore-extraction': ['iron_ore', 'silica_ore'],
  'ore-logistics': ['iron_ore', 'silica_ore'],
  polar: ['water_ice', 'frozen_co2'],
};
const relatedRecipes = computed(() =>
  [...new Set([...(questRecipeReferences[selected.value?.id ?? ''] ?? []), ...(selected.value?.recipeId ? [selected.value.recipeId] : [])])].flatMap((id) => {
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
function objectiveStatus(objective: QuestObjective) {
  return guidance.submittedIds.includes(objective.id)
    ? 'Submitted'
    : objective.complete
      ? 'Complete · ready to submit'
      : 'In progress';
}
function toggleTrack() {
  if (selected.value)
    guidance.track(guidance.trackedQuestId === selected.value.id ? null : selected.value.id);
}
function submit() {
  if (!selected.value) return;
  message.value = guidance.submit(selected.value.id)
    ? 'Completed quest submitted.'
    : 'Complete the objective before submitting it.';
}
function leaveJournal() {
  guidance.closeJournal();
  document.exitPointerLock?.();
}
function openConsole() {
  if (!selected.value) return;
  leaveJournal();
  quests.openTarget(selected.value);
  pointToObjective(selected.value);
}
function showBlueprint() {
  if (!target.value || target.value.recipe || buildings.isPlacementPending) return;
  leaveJournal();
  useMachineStore().closeMachine();
  buildings.cancelPlacement();
  buildings.openConstruction(target.value.id);
  if (selected.value) pointToObjective({ ...selected.value, inspectId: undefined });
}
function showRecipe(id: string, batches = 1) {
  playtest.note('recipe-hint', id);
  leaveJournal();
  useMachineStore().closeMachine();
  buildings.cancelPlacement();
  buildings.enterBuildMode();
  buildings.craftBatches = Math.max(1, Math.min(100, batches));
  buildings.activeTab = 'craft';
  buildings.activeCategory = 'all';
  buildings.showAffordableOnly = false;
  buildings.searchQuery = CraftingRegistry.getById(id)?.name ?? '';
  requestHubCard('craft', id);
  pointTo(['[data-testid="craft-button-' + id + '"]']);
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
function infoKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !(item.value || recipe.value)) return;
  event.preventDefault();
  event.stopPropagation();
  closeInfo();
}
</script>

<template>
  <section
    :class="['quest-guide', { 'browse-mode': listOnMobile }]"
    :data-mobile-view="listOnMobile ? 'browse' : 'detail'"
    aria-label="Colony progression"
    data-testid="quest-guide"
    @keydown="infoKeydown"
  >
    <header class="journal-summary">
      <span>MISSION OBJECTIVES <b v-if="colony.level">· Lv {{ colony.level }} · {{ colony.lifetimeXP % 10 }}/10 XP</b></span><strong>{{ done }} / {{ main.length }} main goals</strong
      ><span>{{ completedCount }} milestones earned</span>
    </header>
    <div class="journal-tools">
      <button class="mobile-return" type="button" @click="returnToObjective">Back to objective</button>
      <label class="quest-search"
        ><span class="sr-only">Search quests</span
        ><input ref="searchInput" v-model="search" type="search" placeholder="Search quests and hints"
      /></label>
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
    <div class="journal-split" :class="{ 'show-list': listOnMobile }">
      <nav ref="questList" class="quest-list" aria-label="Quest list">
        <p class="list-caption">
          {{ rows.length }} {{ rows.length === 1 ? 'objective' : 'objectives'
          }}<span v-if="filter === 'milestones'"> · completed achievements</span>
        </p>
        <button
          v-for="objective in rows"
          :key="objective.id"
          type="button"
          class="quest-row"
          :class="{ earned: objective.complete }"
          :aria-label="objective.title"
          :aria-current="selected?.id === objective.id ? 'true' : undefined"
          :data-testid="`quest-row-${objective.id}`"
          :data-quest-id="objective.id"
          @click="choose(objective)"
        >
          <span class="quest-row-icon" aria-hidden="true">{{
            guidance.submittedIds.includes(objective.id) ? '✓' : objective.complete ? '◇' : '○'
          }}</span
          ><span class="quest-row-copy"
            ><strong>{{ objective.title }}</strong
            ><small
              >{{ objective.optional ? 'Optional' : 'Main quest'
              }}<span v-if="objective.chapter === 'deep-resources'"> · Deep resources</span></small
            ><small class="quest-state">{{ objectiveStatus(objective) }}</small></span
          ><span v-if="guidance.trackedQuestId === objective.id" class="tracked-tag">Tracked</span>
        </button>
        <p v-if="!rows.length" class="empty-list">
          No quests match this view. Try another category or clear your search.
        </p>
      </nav>
      <article v-if="selected" class="quest-detail" data-testid="quest-detail">
        <button class="mobile-browse" type="button" @click="browseQuests">
          ← Browse all quests
        </button>
        <div class="quest-meta">
          <span>{{ selected.optional ? 'OPTIONAL PROJECT' : 'MAIN COLONY PATH' }}</span
          ><span :class="{ earned: selected.complete }">{{ objectiveStatus(selected) }}</span>
        </div>
        <h3 ref="detailHeading" tabindex="-1">{{ selected.title }}</h3>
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
        <div v-if="plan && !selected.complete && Object.keys(plan.gather).length" class="quest-gather">
          Gather
          <span v-for="(amount, name) in plan.gather" :key="name">
            <ResourceItemIcon :item="String(name)" decorative /> {{ amount }} {{ name }}
          </span>
        </div>
        <div class="objective-actions">
          <button v-if="plan?.steps.length && !selected.complete && !consoleAvailable && plan.steps[0].recipeId !== selected.recipeId"
            type="button" data-testid="quest-ingredient" @click="showRecipe(plan.steps[0].recipeId, plan.steps[0].batches)">
            {{ CraftingRegistry.getById(plan.steps[0].recipeId)?.name }} × {{ plan.steps[0].batches }}
          </button>
          <button
            type="button"
            data-testid="quest-track"
            :aria-pressed="guidance.trackedQuestId === selected.id"
            @click="toggleTrack"
          >
            {{ guidance.trackedQuestId === selected.id ? 'Stop tracking' : 'Track quest' }}</button
          ><button v-if="consoleAvailable && !selected.recipeId" type="button" @click="openConsole">
            {{
              selected.inspectId === 'terr_a' ? (selected.section === 'colony-ops' ? 'Open Terr-A' : 'Open ore survey') : consoleName
            }}</button
          ><button v-if="target && !target.recipe" type="button" @click="showBlueprint">Preview in 3D</button><button v-if="selected.recipeId" type="button" @click="showRecipe(selected.recipeId)">Show craft recipe</button><button
            v-if="destination"
            type="button"
            data-testid="quest-destination"
            @click="markDestination"
          >
            Mark destination
          </button>
        </div>
        <section v-if="target" class="quest-block" :aria-label="target.recipe ? 'Craft recipe requirements' : 'Blueprint resource requirements'">
          <h4>{{ target.name }} · {{ target.recipe ? 'recipe inputs' : 'blueprint resources' }}</h4>
          <p class="subtle">{{ target.description }}</p>
          <div class="resource-requirements">
            <button
              v-for="[name, needed] in cost"
              :key="name"
              type="button"
              class="resource-button"
              :class="{ short: materials.count(name) < needed }"
              :aria-label="`Information about ${name}`"
              @click="inspectItem(name, $event)"
            >
              <ResourceItemIcon :item="name" decorative /><span
                ><strong>{{ name }}</strong
                ><small>{{ materials.count(name) }} / {{ needed }} available</small></span
              ><span aria-hidden="true" class="info-mark">ⓘ</span>
            </button>
          </div>
          <p class="subtle">
            Counts include your pack and opted-in Storage Zones within
            {{ STORAGE_ACCESS_RADIUS }} m. Material counts are a planning quote, not proof this objective is complete. Placement earthworks are quoted separately.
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
            <div v-if="plan && !selected.complete && Object.keys(plan.gather).length" class="quest-gather">
          Gather
          <span v-for="(amount, name) in plan.gather" :key="name">
            <ResourceItemIcon :item="String(name)" decorative /> {{ amount }} {{ name }}
          </span>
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
                Show recipe
              </button>
            </div>
          </article>
          <p class="subtle">
            Amounts are per recipe batch. Follow the objective above for the required deliveries or
            completed cycles.
          </p>
        </section>
        <section v-if="hasPlan && plan" class="quest-block" aria-label="Resource and recipe hints">
          <details class="crafting-plan" :open="!compact">
          <summary>Crafting plan &amp; hints <span>{{ target?.name }}</span></summary>
          <p v-if="Object.keys(plan.collect).length">
            Collect from buffers first:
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
          <p v-if="Object.keys(plan.gather).length">
            Gather remaining:
            <button
              v-for="[name, quantity] in Object.entries(plan.gather)"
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
              <span
                >{{ CraftingRegistry.getById(step.recipeId)?.name }} ×
                {{ step.batches }} batches</span
              >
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
                  Show recipe
                </button>
              </div>
            </li>
          </ol>
          <p class="subtle">
            Whole recipe batches and usable leftovers are included. Recipe links open the crafting
            hub; they do not craft or spend anything.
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
              <button type="button" @click="showRecipe(source.id)">Show recipe</button>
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
            <button type="button" @click="showRecipe(recipe.id)">Show recipe</button></template
          >
        </section>
        <section class="submission-panel">
          <div>
            <strong>{{
              submitted
                ? 'Milestone submitted'
                : selected.complete
                  ? 'Objective complete'
                  : 'Objective in progress'
            }}</strong>
            <p>
              {{
                submitted
                  ? 'This earned milestone is recorded in your journal.'
                  : selected.complete
                    ? 'Submit this completed objective to acknowledge your milestone.'
                    : 'Follow the objective above. Submission becomes available when its actual requirements are met.'
              }}
            </p>
          </div>
          <button
            type="button"
            data-testid="quest-submit"
            :disabled="!selected.complete || submitted"
            @click="submit"
          >
            {{ submitted ? 'Submitted' : 'Submit completed quest' }}
          </button>
        </section>
        <p v-if="message" role="status" class="journal-message">{{ message }}</p>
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
        <details v-if="colony.data" class="colony-context" data-testid="level-guide">
          <summary>Lv {{ colony.level }} · {{ colony.lifetimeXP % 10 }} / 10 XP · {{ colony.data.xp }} to spend</summary>
          <p>Gather, craft and connect for 1 XP. Build for 2 XP. Raise a deposit record for 1 XP. Mature moss for 10 XP. Spending XP at Terr-A keeps your level.</p>
          <p v-for="unlock in levels" :key="unlock.level" :class="{ earned: colony.level >= unlock.level }">
            <strong>Lv {{ unlock.level }}</strong> · {{ unlock.names.join(' · ') }}
          </p>
          <p>Excavate a basement for Seismic, mature moss for Nursery or unload Earth cargo for Orbital. Staff the lab for plant research. Bio XP unlocks traits.</p>
        </details>
        <details class="colony-context" data-testid="local-playtest">
          <summary>Local playtest record</summary>
          <p>
            Foreground time: {{ duration(playtest.record?.foregroundSeconds ?? 0) }}. Existing
            progress is a baseline, never a zero-second lesson. Records stay in this browser.
          </p>
          <label v-if="playtest.record"
            >What was unclear?<textarea
              v-model="playtest.record.feedback"
              maxlength="1000"
              @change="playtest.persist()"
            /></label
          ><button type="button" @click="playtest.download()">Export playtest JSON</button
          ><button type="button" @click="playtest.start()">Start a new measurement</button>
          <p v-if="playtest.storageMessage">{{ playtest.storageMessage }}</p>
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
.journal-summary {
  display: flex;
  gap: 10px 18px;
  flex-wrap: wrap;
  padding: 12px 20px;
  border-bottom: 1px solid #355365;
  color: #a7c6d1;
  font-size: 11px;
  align-items: center;
}
.journal-summary > span:first-child {
  font-size: 9px;
  letter-spacing: 0.13em;
}
.journal-summary strong {
  color: #def2f7;
  margin-left: auto;
  font-size: 12px;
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
.list-caption {
  font-size: 11px;
  color: #8faebc;
  margin: 0 6px 10px;
}
.quest-row {
  display: flex;
  align-items: flex-start;
  width: 100%;
  gap: 9px;
  text-align: left;
  margin-bottom: 7px;
  background: #112a38;
  border-color: #294d60;
  padding: 12px 10px;
}
.quest-row[aria-current='true'] {
  border-color: #9dd5de;
  background: #214858;
  box-shadow: inset 3px 0 #a5e5e7;
}
.quest-row-icon {
  color: #93b9c7;
  font-size: 19px;
  line-height: 1.1;
}
.quest-row.earned .quest-row-icon {
  color: #b5dda0;
}
.quest-row-copy {
  display: grid;
  gap: 4px;
  min-width: 0;
  flex: 1;
}
.quest-row-copy strong {
  font-size: 12px;
  font-weight: 550;
}
.quest-row-copy small {
  color: #a7c2cd;
  font-size: 10px;
}
.quest-row-copy .quest-state {
  color: #b1c5cb;
}
.tracked-tag {
  font-size: 8px;
  color: #eed09d;
  border: 1px solid #947a4e;
  border-radius: 3px;
  padding: 3px;
  margin-top: 2px;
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
.submission-panel {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  border: 1px solid #446c65;
  background: #173936;
  border-radius: 7px;
  padding: 14px;
  margin: 4px 0 17px;
}
.submission-panel > div {
  flex: 1 1 180px;
}
.submission-panel strong {
  color: #cce2c4;
  font-size: 12px;
}
.submission-panel p {
  color: #b2c9bf;
  font-size: 11px;
  margin: 5px 0 0;
}
.submission-panel button {
  background: #29594c;
  border-color: #608d77;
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
.guidance-visibility { flex: 0 0 auto; margin: 6px 14px 10px; max-height: 32dvh; overflow-y: auto; overscroll-behavior: contain; }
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
  .journal-summary {
    padding: 10px 14px;
    gap: 5px 12px;
  }
  .journal-summary > span:last-child {
    width: 100%;
  }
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
  .submission-panel > button {
    width: 100%;
  }
  .quest-item-info {
    padding: 12px;
  }
}
@media (max-height: 460px) and (min-width: 701px) {
  .journal-summary {
    padding-block: 7px;
  }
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
.quest-row { background: #112a38b8; }
.quest-row[aria-current='true'] { background: #214858dc; }
.quest-block { background: #0a213078; }
.crafting-plan > summary { min-height:44px; cursor:pointer; display:list-item; color:#eaf7fb; font-weight:600; padding:10px 2px; }
.crafting-plan > summary span { display:block; color:#b8d2dc; font-size:11px; font-weight:400; }
@media (max-width:700px), (max-height:460px) and (pointer:coarse) {
  .journal-summary { display:none; }
  .journal-tools { display:none; }
  .browse-mode .journal-tools { display:flex; padding:8px 12px; gap:6px; }
  .mobile-return { display:block; flex:0 0 100%; text-align:left; }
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
</style>

<style>
.quest-gather, .quest-gather span { display:flex; flex-wrap:wrap; align-items:center; gap:6px; font-size:12px; color:#ffc88a; }
.quest-gather .resource-item-icon { width:20px; height:20px; }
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

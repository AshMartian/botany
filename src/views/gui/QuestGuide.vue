<template>
  <section class="quest-guide" aria-label="Colony progression" data-testid="quest-guide">
    <header>
      <span>MISSION OBJECTIVES</span><strong>{{ done }} / {{ main.length }}</strong>
    </header>
    <template v-if="quests.next">
      <h3>{{ quests.next.title }}</h3>
      <p>{{ quests.next.detail }}</p>
      <button
        v-if="quests.next.blueprintId || quests.next.inspectId"
        @click="quests.openTarget(quests.next)"
      >
        <WorldBuildIcon :name="quests.next.inspectId ? 'console' : 'structures'" />
        {{ quests.next.inspectId ? 'Open machine console' : 'Preview in 3D' }}
      </button>
      <button v-if="quests.next.recipeId" @click="showRecipe(quests.next.recipeId)">
        <WorldBuildIcon name="supply" /> Show craft recipe
      </button>
      <button
        v-if="quests.next.waypoint"
        @click="useNavigationStore().setWaypoint(quests.next.waypoint)"
      >
        <WorldBuildIcon name="pin" />
        Mark replacement site
      </button>
      <div v-if="target" class="ingredients">
        <span
          v-for="[name, quantity] in Object.entries(target.resourceCost)"
          :key="name"
          :class="{ short: materials.count(name) < quantity }"
          >{{ name }} {{ materials.count(name) }} / {{ quantity }}</span
        >
      </div>
      <small v-if="target"
        >Material counts include inventory and opted-in Storage Zones within
        {{ STORAGE_ACCESS_RADIUS }} m.</small
      >
      <details
        v-if="
          plan &&
          (plan.steps.length || Object.keys(plan.gather).length || Object.keys(plan.collect).length)
        "
      >
        <summary>How to fund {{ target?.name }}</summary>
        <p v-if="Object.keys(plan.collect).length">
          Collect from buffers first:
          {{
            Object.entries(plan.collect)
              .map(([name, quantity]) => `${quantity} ${name}`)
              .join(' · ')
          }}
        </p>
        <p v-if="Object.keys(plan.gather).length">
          Gather remaining:
          {{
            Object.entries(plan.gather)
              .map(([name, quantity]) => `${quantity} ${name}`)
              .join(' · ')
          }}
        </p>
        <ol>
          <li v-for="step in plan.steps" :key="step.recipeId">
            {{ CraftingRegistry.getById(step.recipeId)?.name }} × {{ step.batches }}
            <button
              :data-testid="`show-recipe-${step.recipeId}`"
              @click="showRecipe(step.recipeId, step.batches)"
            >
              <WorldBuildIcon name="supply" />
              Show recipe
            </button>
          </li>
        </ol>
        <small
          >Uses current inventory, recipe batch sizes and leftovers. Placement earthworks are quoted
          separately by the preview. The hub can stage nearby Storage Zone stock automatically;
          other buffers must be collected before construction.</small
        >
      </details>
    </template>
    <p v-else>
      First-colony objectives complete. Expand collection, storage, processing and power together.
      Watch finite deposits and your colony's reserves.
    </p>
    <details v-if="supply.sources.length" data-testid="supply-runway">
      <summary>Supply runway and replacement outposts</summary>
      <p v-for="source in supply.sources" :key="source.id">
        {{ source.kind }} · {{ source.left.toFixed(1) }} / {{ source.capacity }} ·
        {{ duration(source.seconds) }} at full output{{ source.active ? '' : ' · paused' }}
        <button
          v-if="
            source.critical && supply.replacements.some((r) => r.source.id === source.id && r.point)
          "
          @click="supply.pin(source.id)"
        >
          <WorldBuildIcon name="pin" />
          Mark replacement site
        </button>
      </p>
      <p>
        Drinking-water reserve: {{ duration(supply.reserves.waterSeconds) }} · food:
        {{ duration(supply.reserves.foodSeconds) }} without incoming supply. Drinking-water time
        assumes irrigation is paused; gardens and moss beds consume extra water.
      </p>
    </details>
    <details data-testid="local-playtest">
      <summary>Local playtest record</summary>
      <p>
        Foreground time: {{ duration(playtest.record?.foregroundSeconds ?? 0) }}. Existing progress
        is marked as a baseline, never as a zero-second lesson. Records stay in this browser; no
        analytics are uploaded.
      </p>
      <label
        >What was unclear?<textarea
          v-if="playtest.record"
          v-model="playtest.record.feedback"
          maxlength="1000"
          @change="playtest.persist()"
        /></label
      ><button @click="playtest.download()">
        <WorldBuildIcon name="collect" />
        Export playtest JSON</button
      ><button @click="playtest.start()">
        <WorldBuildIcon name="play" />
        Start a new measurement
      </button>
      <p v-if="playtest.storageMessage">{{ playtest.storageMessage }}</p>
    </details>
    <p v-for="warning in quests.warnings" :key="warning" class="warning" role="status">
      {{ warning }}
    </p>
    <OrePipelineGuide />
    <details>
      <summary>Progression checklist and optional projects</summary>
      <ul>
        <li v-for="objective in otherObjectives" :key="objective.id">
          <span :class="{ complete: objective.complete }"
            >{{ objective.complete ? '✓' : '○' }} {{ objective.title
            }}{{ objective.optional ? ' (optional)' : '' }}</span
          ><small>{{ objective.detail }}</small
          ><button
            v-if="objective.blueprintId || objective.inspectId"
            @click="quests.openTarget(objective)"
          >
            <WorldBuildIcon :name="objective.inspectId ? 'console' : 'structures'" />
            {{ objective.inspectId ? 'Inspect' : 'Preview in 3D' }}
          </button>
          <button
            v-if="objective.waypoint"
            @click="useNavigationStore().setWaypoint(objective.waypoint)"
          >
            <WorldBuildIcon name="pin" />
            Mark replacement site
          </button>
        </li>
      </ul>
    </details>
  </section>
</template>
<script setup lang="ts">
import WorldBuildIcon from './WorldBuildIcon.vue';
import { computed, watch } from 'vue';
import OrePipelineGuide from './OrePipelineGuide.vue';
import { STORAGE_ACCESS_RADIUS } from '@/models/machines/MaterialAccess';
import { useMaterialStore } from '@/stores/materialStore';
import { usePlaytestStore } from '@/stores/playtestStore';
import { useSupplyStore } from '@/stores/supplyStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { duration } from '@/models/machines/SupplyRunway';
import { useQuestStore } from '@/stores/questStore';
import { useMachineStore } from '@/stores/machineStore';
import { requestHubCard } from './hubNavigation';
import { useBuildingStore } from '@/stores/buildingStore';
import { productionItem, productionItemIds } from '@/models/machines/Production';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { planConstruction, planCrafting } from '@/models/machines/Progression';
const materials = useMaterialStore();
const supply = useSupplyStore(),
  playtest = usePlaytestStore();
const quests = useQuestStore(),
  buildings = useBuildingStore();
const main = computed(() => quests.objectives.filter((row) => !row.optional));
const otherObjectives = computed(() =>
  quests.objectives.filter((row) => row.chapter !== 'deep-resources')
);
const done = computed(() => main.value.filter((row) => row.complete).length);
const target = computed(() => {
  const goal = quests.next;
  const recipe = goal?.recipeId ? CraftingRegistry.getById(goal.recipeId) : undefined;
  if (recipe)
    return { id: recipe.id, name: recipe.name, resourceCost: recipe.inputs, recipe: true };
  const blueprint = goal?.blueprintId ? BuildRegistry.getById(goal.blueprintId) : undefined;
  return blueprint
    ? {
        id: blueprint.id,
        name: blueprint.name,
        resourceCost: blueprint.resourceCost,
        recipe: false,
      }
    : undefined;
});
const plan = computed(() => {
  if (!target.value) return;
  const stock = materials.accessSnapshot(target.value.resourceCost).available;
  const counts = Object.fromEntries(
    productionItemIds().map((id) => [productionItem(id).name, stock[id] ?? 0])
  );
  return target.value.recipe
    ? planCrafting(target.value.id, counts, {}, quests.next?.fundingMode)
    : planConstruction(target.value.id, counts, {}, quests.next?.fundingMode);
});
watch(
  () => quests.objectives.map((row) => row.complete).join(','),
  () => quests.remember(),
  { immediate: true }
);
function showRecipe(id: string, batches = 1) {
  playtest.note('recipe-hint', id);
  useMachineStore().closeMachine();
  buildings.craftBatches = Math.min(100, batches);
  buildings.cancelPlacement();
  buildings.enterBuildMode();
  buildings.activeTab = 'craft';
  buildings.activeCategory = 'all';
  buildings.showAffordableOnly = false;
  buildings.searchQuery = CraftingRegistry.getById(id)?.name ?? '';
  requestHubCard('craft', id);
  document.exitPointerLock?.();
}
</script>
<style scoped>
.quest-guide {
  color: #d1e7ef;
  background: #102a36;
  border: 1px solid #3c7482;
  border-radius: 9px;
  padding: 16px;
  font:
    13px/1.5 system-ui,
    sans-serif;
  display: grid;
  gap: 9px;
}
header {
  display: flex;
  justify-content: space-between;
  font-size: 10px;
  letter-spacing: 1px;
  color: #9cc7cc;
}
h3,
p {
  margin: 0;
}
h3 {
  font-size: 1rem;
  color: #f2f8f8;
}
textarea {
  width: 100%;
  min-height: 70px;
  box-sizing: border-box;
  background: #193545;
  color: #e4f4fa;
  border: 1px solid #467683;
}
button {
  min-height: 44px;
  padding: 6px 10px;
  border: 1px solid #467683;
  border-radius: 5px;
  background: #214c5b;
  color: #e4f6fa;
  cursor: pointer;
  justify-self: start;
}
details button {
  margin-left: 8px;
  font-size: 11px;
}
summary {
  cursor: pointer;
  color: #9fd3d7;
  min-height: 44px;
}
.ingredients {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 12px;
}
.ingredients span {
  background: #1d3d49;
  padding: 4px 8px;
  border-radius: 4px;
}
.short,
.warning {
  color: #ffd299;
}
ul,
ol {
  margin: 8px 0;
  padding-left: 20px;
}
li {
  margin: 8px 0;
}
li small {
  display: block;
  color: #aec4cc;
}
.complete {
  color: #9cdbc3;
}

.quest-guide {
  min-width: 0;
  box-sizing: border-box;
  overflow-wrap: anywhere;
}
button {
  min-height: 44px;
  max-width: 100%;
  white-space: normal;
}
summary {
  min-height: 44px;
  box-sizing: border-box;
  padding: 9px 0;
}
header strong {
  flex-shrink: 0;
}
</style>

<template>
  <details class="ore-pipeline" data-testid="ore-pipeline-guide">
    <summary>
      Optional · underground ore pipeline <strong>{{ completed }} / {{ lessons.length }}</strong>
    </summary>
    <p>Survey → recover raw ore → Terr-D → Storage Zone → Terr-B → refined materials.</p>
    <ol>
      <li v-for="lesson in lessons" :key="lesson.id" :data-testid="`ore-lesson-${lesson.id}`">
        <strong :class="{ complete: lesson.complete }"
          >{{ lesson.complete ? '✓' : '○' }} {{ lesson.title }}</strong
        >
        <p>{{ lesson.detail }}</p>
        <button type="button" @click="openLesson(lesson)">
          {{
            lesson.inspectId === 'terr_a'
              ? 'Open ore survey'
              : lesson.inspectId
                ? 'Open machine console'
                : 'Show blueprint'
          }}
        </button>
      </li>
    </ol>
    <div class="ore-recipes">
      <button type="button" @click="showRecipe('refine_iron_ore')">Show Iron Ore recipe</button>
      <button type="button" @click="showRecipe('refine_silica_ore')">Show Silica Ore recipe</button>
    </div>
  </details>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { useQuestStore, type QuestObjective } from '@/stores/questStore';
import { useMachineStore } from '@/stores/machineStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { requestHubCard, requestMachineSection } from './hubNavigation';
const quests = useQuestStore(),
  buildings = useBuildingStore();
const lessons = computed(() =>
  quests.objectives.filter((lesson) => lesson.chapter === 'deep-resources')
);
const completed = computed(() => lessons.value.filter((lesson) => lesson.complete).length);
function openLesson(lesson: QuestObjective) {
  const existing =
    lesson.inspectId &&
    (lesson.inspectId === 'terr_a' ||
      buildings.placedBuildings.some((site) => site.id === lesson.inspectId));
  quests.openTarget(lesson);
  if (lesson.inspectId === 'terr_a') requestMachineSection('terr_a', 'ore-survey-panel');
  else if (!existing && lesson.blueprintId) requestHubCard('build', lesson.blueprintId);
}
function showRecipe(id: string) {
  useMachineStore().closeMachine();
  buildings.cancelPlacement();
  buildings.enterBuildMode();
  buildings.craftBatches = 1;
  buildings.activeTab = 'craft';
  buildings.activeCategory = 'all';
  buildings.showAffordableOnly = false;
  buildings.searchQuery = CraftingRegistry.getById(id)?.name ?? '';
  requestHubCard('craft', id);
  document.exitPointerLock?.();
}
</script>
<style scoped>
.ore-pipeline {
  min-width: 0;
  color: #c7e0ea;
  overflow-wrap: anywhere;
}
summary {
  min-height: 44px;
  box-sizing: border-box;
  padding: 10px 0;
  cursor: pointer;
}
summary strong {
  white-space: nowrap;
}
p {
  margin: 8px 0;
  line-height: 1.5;
}
ol {
  padding-left: 20px;
  margin: 8px 0;
}
li {
  margin: 12px 0;
}
li > strong {
  display: block;
}
.complete {
  color: #a6dc89;
}
button {
  min-height: 44px;
  max-width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  border: 1px solid #4b7284;
  border-radius: 6px;
  color: #e4f4fa;
  background: #245469;
  white-space: normal;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.ore-recipes {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
button:focus-visible,
summary:focus-visible {
  outline: 2px solid #81d4ef;
  outline-offset: 2px;
}
</style>

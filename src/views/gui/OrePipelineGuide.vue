<script setup lang="ts">
import { computed } from 'vue';
import { useQuestStore } from '@/stores/questStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { useMachineStore } from '@/stores/machineStore';
import { useBuildingStore } from '@/stores/buildingStore';

const quests = useQuestStore(),
  guidance = useGuidanceStore();
const machines = useMachineStore(),
  buildings = useBuildingStore();
const lessons = computed(() =>
  quests.objectives.filter((lesson) => lesson.chapter === 'deep-resources')
);
const completed = computed(() => lessons.value.filter((lesson) => lesson.complete).length);
const nextLesson = computed(
  () => lessons.value.find((lesson) => !lesson.complete) ?? lessons.value[0]
);
const refining = computed(() => lessons.value.find((lesson) => lesson.id === 'ore-refining'));
const borerJob = computed(() => {
  const jobs = quests.objectives.filter((lesson) => lesson.chapter === 'tunnel-boring');
  return jobs.find((lesson) => !lesson.complete) ?? jobs.at(-1);
});
function openOreQuests(id = nextLesson.value?.id) {
  if (!id || buildings.isPlacementPending) return;
  machines.closeMachine();
  guidance.openJournal(id);
  document.exitPointerLock?.();
}
</script>
<template>
  <section
    class="ore-pipeline"
    aria-label="Underground ore progression"
    data-testid="ore-pipeline-guide"
  >
    <header>
      <h4>Underground ore pipeline</h4>
      <strong data-testid="ore-pipeline-progress">{{ completed }} / {{ lessons.length }}</strong>
    </header>
    <p>Survey → recover raw ore → Terr-D → Storage Zone → Refinery → refined materials.</p>
    <p class="ore-context">
      Quest requirements, tracking and earned milestones live in your quest journal.
    </p>
    <div class="ore-journal-actions">
      <button
        type="button"
        :disabled="!nextLesson || buildings.isPlacementPending"
        data-testid="open-ore-quests"
        @click="openOreQuests()"
      >
        Open ore quests</button
      ><button
        v-if="refining"
        type="button"
        :disabled="buildings.isPlacementPending"
        @click="openOreQuests(refining.id)"
      >
        Ore refining recipes
      </button>
      <button
        v-if="borerJob"
        type="button"
        data-testid="open-borer-quests"
        :disabled="buildings.isPlacementPending"
        @click="openOreQuests(borerJob.id)"
      >
        TBM-1 quests
      </button>
    </div>
  </section>
</template>
<style scoped>
.ore-pipeline {
  min-width: 0;
  color: #c7e0ea;
  overflow-wrap: anywhere;
  padding-top: 12px;
  border-top: 1px solid #345466;
  font:
    13px/1.5 system-ui,
    sans-serif;
}
header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px;
}
h4 {
  font-size: 12px;
  font-weight: 600;
  margin: 0;
  color: #c3e4eb;
}
header strong {
  color: #b9d9ac;
  font-size: 12px;
  white-space: nowrap;
}
p {
  margin: 9px 0;
}
.ore-context {
  color: #a5bfcb;
  font-size: 11px;
}
.ore-journal-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}
button {
  min-height: 44px;
  min-width: 44px;
  max-width: 100%;
  box-sizing: border-box;
  padding: 9px 12px;
  border: 1px solid #4b7284;
  border-radius: 6px;
  color: #e4f4fa;
  background: #245469;
  white-space: normal;
  overflow-wrap: anywhere;
  cursor: pointer;
  font: inherit;
}
button:disabled {
  opacity: 0.55;
  cursor: default;
}
button:focus-visible {
  outline: 2px solid #81d4ef;
  outline-offset: 2px;
}
</style>

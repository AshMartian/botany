<template>
  <MachineJobPanel
    class="ore-survey"
    data-testid="ore-survey-panel"
    aria-labelledby="ore-survey-title"
  >
    <h3 id="ore-survey-title" tabindex="-1">Terr-A · Underground ore survey</h3>
    <p>
      Scan loaded ground within {{ ORE_SURVEY_RANGE }} m for finite Iron Ore and Silica Ore veins.
      Mark a surface site, recover raw ore, then refine it in Terr-B.
    </p>
    <p v-if="!production.ready">Loading saved ore records…</p>
    <button v-if="!production.ready" type="button" :disabled="!!pending" @click="run('load')">
      {{ pending === 'load' ? 'Loading saved survey…' : 'Retry saved survey' }}
    </button>
    <button
      v-else
      ref="surveyButton"
      type="button"
      :disabled="!!pending"
      data-testid="ore-survey-button"
      @click="run('survey')"
    >
      {{
        pending === 'survey' ? 'Surveying loaded ground…' : `Survey within ${ORE_SURVEY_RANGE} m`
      }}
    </button>
    <p class="survey-feedback" role="status" aria-live="polite" data-testid="ore-survey-status">
      {{ feedback }}
    </p>
    <template v-if="production.ready">
      <h4>Known veins · {{ rows.length }}</h4>
      <p v-if="!rows.length" data-testid="ore-survey-empty">
        No veins recorded yet. Survey here, then move across the surface and scan again as you
        explore.
      </p>
      <p v-else-if="rows.every((row) => row.state === 'away')" data-testid="ore-survey-away">
        {{ ORE_AWAY_GUIDANCE }}
      </p>
      <ul class="veins" aria-label="Known underground ore veins">
        <li
          v-for="row in visible"
          :key="row.deposit.id"
          :data-testid="`ore-vein-${row.deposit.id}`"
          :class="{ depleted: !row.remaining }"
        >
          <div class="vein-heading">
            <img :src="getItemIconById(row.deposit.itemId)" alt="" /><strong>{{
              oreItemName(row.deposit.itemId)
            }}</strong
            ><span>{{ row.remaining }} / {{ row.deposit.capacity }} units</span>
          </div>
          <p>
            {{
              row.state === 'away'
                ? ORE_AWAY_LOCATION
                : row.distance === null
                  ? 'Location loading'
                  : `${row.distance.toFixed(1)} m from Terr-A`
            }}
            · {{ row.burialDepth.toFixed(1) }} m underground
          </p>
          <p v-if="!row.remaining">
            Vein exhausted. Existing recovered ore and terrain cuts remain saved.
          </p>
          <button type="button" @click="markOreSurface(row.deposit)">Mark surface waypoint</button>
        </li>
      </ul>
      <button v-if="rows.length > 6" type="button" @click="showAll = !showAll">
        {{ showAll ? 'Show nearest six veins' : `Show all ${rows.length} known veins` }}
      </button>
      <p class="setup-tip">
        For automation, place Terr-C {{ ORE_MIN_DRILL_DISTANCE }}–{{ ORE_DRILL_RANGE }} m beside the
        surface marker and assign that vein in its work order. The vein must be within
        {{ ORE_DRILL_RANGE }} m vertically. Keep its output clear with Terr-D.
      </p>
      <OrePipelineGuide />
    </template>
  </MachineJobPanel>
</template>
<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { useProductionStore } from '@/stores/productionStore';
import {
  ORE_SURVEY_RANGE,
  ORE_MIN_DRILL_DISTANCE,
  ORE_DRILL_RANGE,
} from '@/models/terrain/OreCoordinates';
import { getItemIconById } from '@/models/inventory/ItemIconRegistry';
import {
  oreItemName,
  ORE_AWAY_GUIDANCE,
  ORE_AWAY_LOCATION,
} from '@/models/machines/OreSurveyPresentation';
import { markOreSurface, useKnownOre } from './useOreSurvey';
import MachineJobPanel from './MachineJobPanel.vue';
import OrePipelineGuide from './OrePipelineGuide.vue';
const production = useProductionStore(),
  rows = useKnownOre();
const pending = ref<'load' | 'survey' | null>(null),
  feedback = ref(''),
  showAll = ref(false),
  surveyButton = ref<HTMLButtonElement | null>(null);
const visible = computed(() => (showAll.value ? rows.value : rows.value.slice(0, 6)));
async function run(action: 'load' | 'survey') {
  if (pending.value) return;
  pending.value = action;
  feedback.value = '';
  try {
    const ok = action === 'load' ? await production.load() : await production.surveyOre();
    feedback.value =
      production.message ||
      (ok
        ? 'Survey records saved.'
        : 'Survey could not be saved. Retry when local terrain is loaded.');
    if (action === 'load' && ok) {
      await nextTick();
      surveyButton.value?.focus();
    }
  } catch (error) {
    feedback.value =
      error instanceof Error
        ? error.message
        : 'Survey could not be confirmed. Review saved records before retrying.';
  } finally {
    pending.value = null;
  }
}
</script>
<style scoped>
.survey-feedback {
  min-height: 1.5em;
  color: #ffe0a4;
}
.veins {
  display: grid;
  gap: 12px;
  padding: 0;
  margin: 0;
  list-style: none;
  min-width: 0;
}
.veins li {
  border: 1px solid #456777;
  border-radius: 7px;
  padding: 12px;
  display: grid;
  gap: 8px;
  min-width: 0;
}
.vein-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.vein-heading img {
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  border-radius: 4px;
}
.vein-heading span {
  color: #bed9e3;
  font-size: 0.82rem;
}
.depleted {
  border-color: #795b40 !important;
}
.setup-tip {
  font-size: 0.82rem;
  color: #a9c9d6;
}
</style>

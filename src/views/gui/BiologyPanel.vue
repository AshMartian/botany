<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  LAB,
  COMPOSTER,
  MAT,
  DOME,
  GLASSHOUSE,
  bioStations,
  studies,
  studyBlock,
  gardenFood,
  soilAt,
} from '@/models/biology/Biosphere';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import WorldManager from '@/models/terrain/WorldManager';
import { worldPosition } from '@/models/machines/Spatial';

const props = defineProps<{ id: string }>();
const production = useProductionStore(),
  buildings = useBuildingStore(),
  pack = useInventoryStore(),
  machines = useMachineStore(),
  colony = useColonyStore();
const site = computed(() => buildings.placedBuildings.find((s) => s.id === props.id));
const type = computed(() => site.value?.blueprintId ?? '');
const bio = computed(() => production.data.biology);
const h = computed(() => bio.value?.beds[props.id]);
const field = computed(() => bio.value?.patches[props.id]);
const work = computed(() => bio.value?.research ?? 0);
const unit = computed(() => production.data.units[props.id]);
const station = computed(() => machines.isMachineEnabled(props.id));
const status = computed(() =>
  !station.value ? 'Station paused' : (unit.value?.status ?? 'Preparing station')
);
const quality = computed(() =>
  site.value
    ? soilAt(bio.value, worldPosition(site.value, WorldManager.getGlobalPlayerPosition())).quality
    : 0
);
const next = computed(() => studies.find((t) => t.work > work.value));
const samples = ['mycelium_culture', 'dome_spore'] as const;
const pct = (value = 0) => Math.floor(value * 100) + '%';
const stored = (item: string) => unit.value?.stock[item] ?? 0;
const carried = (item: string) =>
  pack.items.reduce((n, i) => (i.id === item ? n + i.quantity : n), 0);
const pending = ref(false),
  message = ref('');
async function run(action: () => Promise<boolean>) {
  if (pending.value) return;
  pending.value = true;
  try {
    await action();
    message.value = production.message;
  } finally {
    pending.value = false;
  }
}
function transfer(item: string, direction: 'deposit' | 'withdraw') {
  return run(() => production.transfer(props.id, item, 1, direction));
}
function collect(item: (typeof samples)[number]) {
  return run(() => production.collectCulture(props.id, item));
}
</script>
<template>
  <section
    v-if="bioStations.includes(type)"
    class="biology"
    data-testid="biology-panel"
    aria-label="Biology"
  >
    <header>
      <span>{{
        type === LAB
          ? 'Field research'
          : type === COMPOSTER
            ? 'Habitat recycling'
            : type === MAT
              ? 'Surface network'
              : 'Forest ecology'
      }}</span>
      <strong>{{ status }}</strong>
    </header>
    <template v-if="type === LAB">
      <ol>
        <li
          v-for="study in studies"
          :key="study.name"
          :class="{ complete: work >= study.work, current: study === next }"
        >
          <span>{{ study.name }}</span
          ><b>{{ work >= study.work ? '✓' : Math.min(work, study.work) + ' / ' + study.work }}</b>
        </li>
      </ol>
      <progress max="96" :value="work" aria-label="Research progress" />
      <p v-if="!colony.data.settlers">
        Welcome a colonist first. Supply housing, food, water, recreation, jobs and a landing pad.
      </p>
      <p v-else>
        {{ (bio && studyBlock(bio)) || next?.unlock || 'Studies complete' }} Each staffed center
        contributes one point per powered second.
      </p>
      <p>
        Each starter sample is free once. Grow replacements with one soil from the station or your
        pack.
      </p>
      <div class="bio-actions">
        <template v-for="(sample, i) in samples" :key="sample">
          <button
            v-if="work >= studies[i].work"
            :disabled="!station || pending"
            @click="collect(sample)"
          >
            {{ stored(sample) ? 'Collect' : 'Grow' }} {{ i ? 'dome spore' : 'mycelium culture' }}
            {{ stored(sample) ? '× ' + stored(sample) : '· 1 soil' }}
          </button>
        </template>
      </div>
      <small v-if="work >= 18"
        >Plant from inventory or choose the
        {{ work >= 42 ? 'Living Spore Dome' : 'Mycelium Bed' }} in Terraforming &amp;
        Biology.</small
      >
    </template>
    <template v-else-if="type === COMPOSTER">
      <div class="bio-metrics">
        <span
          >Waste <b>{{ (bio?.waste ?? 0).toFixed(1) }} / 24</b></span
        >
        <span
          >Regolith <b>{{ stored('regolith') }}</b></span
        ><span
          >Soil <b>{{ stored('soil') }}</b></span
        >
      </div>
      <progress max="8" :value="unit?.progress ?? 0" aria-label="Reclamation cycle" />
      <p>
        Each housed resident supplies one waste every 24 s. One waste and one regolith yield one
        soil in 8 powered seconds.
      </p>
      <div class="bio-actions">
        <button
          :disabled="pending || !carried('regolith')"
          @click="transfer('regolith', 'deposit')"
        >
          Load 1 regolith
        </button>
        <button :disabled="pending || !stored('soil')" @click="transfer('soil', 'withdraw')">
          Take 1 soil
        </button>
      </div>
    </template>
    <template v-else>
      <div v-if="type === MAT" class="bio-metrics">
        <span
          >Radius <b>{{ (field?.radius ?? 0).toFixed(1) }} m</b></span
        >
        <span
          >Soil quality <b>{{ pct(field?.quality) }}</b></span
        >
        <span
          >Peak soil yield <b>{{ pct((field?.quality ?? 0) * 0.75) }}</b></span
        >
      </div>
      <template v-else>
        <div v-if="type === DOME" class="bio-metrics">
          <span>Gen {{ h?.genes.generation ?? site?.lineage?.generation ?? 1 }}</span>
          <span
            >Membrane <b>{{ pct(h?.growth) }}</b></span
          ><span
            >Soil quality <b>{{ pct(quality) }}</b></span
          >
        </div>
        <div class="bio-metrics">
          <span
            >{{ type === GLASSHOUSE ? 'Crops' : 'Forest' }} <b>{{ pct(h?.forest) }}</b></span
          >
          <span
            >Food
            <b>{{ (h?.nutrients && station ? gardenFood(h) * 60 : 0).toFixed(1) }}/min</b></span
          >
          <span
            >Moths <b>{{ h?.pollinators ?? 0 }}</b></span
          >
        </div>
      </template>
      <progress
        max="1"
        :value="
          type === MAT
            ? (field?.quality ?? 0)
            : type === DOME && (h?.growth ?? 0) < 1
              ? (h?.growth ?? 0)
              : (h?.forest ?? 0)
        "
        aria-label="Growth"
      />
      <p v-if="type === MAT">
        Dig along the branching threads to collect soil. Quality falls toward the edge. Soil feeds
        90 s of spread, water feeds 36 s.
      </p>
      <p v-else-if="type === DOME">
        The shell grows faster on fertile ground. Research forest succession and supply soil to grow
        a canopy. Ripe pods glow gold beside the entrance. Press E nearby to pick one.
      </p>
      <p v-else>Feed the understory to grow food alongside the glasshouse trees.</p>
      <small
        >Nutrients {{ Math.ceil(h?.nutrients ?? 0) }} · Soil queued {{ stored('soil')
        }}<template v-if="type === MAT"> · Water queued {{ stored('water') }}</template></small
      >
      <div class="bio-actions">
        <button :disabled="pending || !carried('soil')" @click="transfer('soil', 'deposit')">
          Feed 1 soil · {{ carried('soil') }} held
        </button>
        <button
          v-if="type === MAT"
          :disabled="pending || !carried('water')"
          @click="transfer('water', 'deposit')"
        >
          Feed 1 water · {{ carried('water') }} held
        </button>
        <button
          v-if="type === DOME"
          class="harvest"
          :disabled="pending || !station || !h?.pods"
          @click="collect('dome_spore')"
        >
          Harvest spore · {{ h?.pods ?? 0 }} / 3
        </button>
      </div>
    </template>
    <p v-if="message" role="status">{{ message }}</p>
  </section>
</template>
<style scoped>
.biology {
  display: grid;
  gap: 9px;
  min-width: 0;
  padding: 14px;
  background: linear-gradient(120deg, #103134, #12232e);
  border: 1px solid #315454;
  border-radius: 12px;
  color: #e1f1ec;
  font:
    14px/1.42 system-ui,
    sans-serif;
}
.biology header,
.biology li,
.bio-metrics,
.bio-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
}
.biology header,
.biology li {
  justify-content: space-between;
}
.biology header span {
  font-weight: 700;
  color: #83ebcc;
  font-size: 12px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}
.biology strong {
  font-weight: 600;
}
.biology ol {
  list-style: none;
  display: grid;
  gap: 4px;
  margin: 0;
  padding: 0;
}
.biology li {
  color: #a2b5bb;
  font-size: 13px;
}
.biology .current {
  color: #ffda96;
}
.biology .complete,
.bio-metrics b {
  color: #81eac7;
}
.biology progress {
  width: 100%;
  height: 7px;
  accent-color: #6beab4;
  border: none;
  border-radius: 5px;
  overflow: hidden;
}
.biology progress::-webkit-progress-bar {
  background: #38545a;
}
.biology progress::-webkit-progress-value {
  background: #6beab4;
}
.biology p,
.biology small {
  color: #c4d9d9;
  font-size: 13px;
  line-height: 1.5;
  margin: 0;
}
.biology button {
  background: #164745;
  border: 1px solid #498878;
  color: #ecfff9;
  border-radius: 7px;
  min-height: 39px;
  line-height: 1.35;
  padding: 8px 11px;
  font-weight: 600;
  cursor: pointer;
}
.biology .harvest {
  background: #554124;
  border-color: #bc8a4f;
  color: #ffe1a9;
}
.biology button:disabled {
  opacity: 0.55;
  cursor: default;
}
.biology button:hover:enabled {
  border-color: #a5ffe1;
}
</style>

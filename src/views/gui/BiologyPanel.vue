<script setup lang="ts">
import { computed, ref } from 'vue';
import DomeConsole from './DomeConsole.vue';
import PlanterPanel from './PlanterPanel.vue';
import SeedWorkbench from './SeedWorkbench.vue';
import BioProgress from './BioProgress.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import { organicRoom } from '@/models/machines/OrganicInlet';
import { bufferCapacity } from '@/models/machines/FactoryFlow';
import { progress as bioProgress } from '@/models/biology/Botany';
import {
  LAB,
  COMPOSTER,
  AWAIT_NUTRIENTS,
  MAT,
  DOME,
  GLASSHOUSE,
  bioStations,
  studies,
  studyBlock,
} from '@/models/biology/Biosphere';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';

const props = defineProps<{ id: string }>();
const production = useProductionStore(),
  buildings = useBuildingStore(),
  pack = useInventoryStore(),
  machines = useMachineStore(),
  colony = useColonyStore();
const site = computed(() => buildings.placedBuildings.find((s) => s.id === props.id));
const type = computed(() => site.value?.blueprintId ?? '');
const bio = computed(() => production.data.biology);
const field = computed(() => bio.value?.patches[props.id]);
const work = computed(() => bio.value?.research ?? 0);
const unit = computed(() => production.data.units[props.id]);
const station = computed(() => machines.isMachineEnabled(props.id));
const status = computed(() =>
  !station.value ? 'Station paused' : (unit.value?.status ?? 'Preparing station')
);
const pct = (value = 0) => Math.floor(value * 100 + 1e-6) + '%';
const next = computed(() => studies.find((t) => t.work > work.value));
const samples = ['mycelium_culture', 'dome_spore'] as const;

const stored = (item: string) => unit.value?.stock[item] ?? 0;
const soilOutput = computed(() => (stored('enriched_soil') ? 'enriched_soil' : 'soil'));
const carried = (item: string) =>
  pack.items.reduce((n, i) => (i.id === item ? n + i.quantity : n), 0);
const canLoad = (item: string) =>
  carried(item) && organicRoom(COMPOSTER, unit.value?.stock, item, bufferCapacity(COMPOSTER)) > 0;
const pending = ref(false),
  message = ref('');
async function run(action: () => Promise<boolean>) {
  if (pending.value) return;
  pending.value = true;
  try {
    const ok = await action();
    message.value = ok && type.value === COMPOSTER ? '' : production.message;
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
  <DomeConsole v-if="type === DOME || type === GLASSHOUSE" :id="id" :key="id" />
  <section
    v-else-if="bioStations.includes(type)"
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
      <strong v-if="type !== COMPOSTER">{{ status }}</strong>
    </header>
    <template v-if="type === LAB">
      <BioProgress :id="id" />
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
        Your first bed culture and dome spore are free. Grow replacements with one soil from the
        station or your pack.
      </p>
      <div class="bio-actions">
        <template v-for="(sample, i) in samples" :key="sample">
          <button
            v-if="work >= studies[i].work"
            :disabled="!station || pending"
            :data-quest="sample"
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
      <template v-if="work >= 18">
        <h4>Surface starters</h4>
        <small
          >Spray Dawnthread spores on bare ground at a Moss Seeder. Keep the bed watered as the
          underground network builds soil, then plant Frostveil moss. Each packet and each spray
          costs 1 water.</small
        >
        <div class="bio-actions">
          <button
            v-for="kind in ['mycelium', 'moss'] as const"
            :key="kind"
            :disabled="pending || !carried('water')"
            @click="run(() => production.issuePioneer(id, kind))"
          >
            {{ kind === 'moss' ? 'Grow Frostveil moss' : 'Pack Dawnthread spores' }}
          </button>
          <span>{{ carried('water') }} water held</span>
        </div>
        <small v-if="work < 96"
          >Pioneers can already be crossed. Complete Lantern moths to splice other species.</small
        >
      </template>
      <template v-if="work >= 96">
        <div v-if="bioProgress(bio).controls < 3" class="bio-actions">
          <button :disabled="pending || !carried('soil')" @click="transfer('soil', 'deposit')">
            Load 1 soil · {{ carried('soil') }} held
          </button>
          <span>{{ stored('soil') }} in lab</span>
        </div>
      </template>
      <SeedWorkbench :id="id" />
    </template>
    <template v-else-if="type === COMPOSTER">
      <div class="reclaim">
        <div v-for="item in ['regolith', 'nutrients', 'biomass', soilOutput]" :key="item">
          <div class="bio-metrics">
            <ResourceItemIcon :item="item" decorative /><b>{{ stored(item) }}</b>
          </div>
          <button
            :disabled="pending || !(item === soilOutput ? stored(item) : canLoad(item))"
            :data-quest="item"
            @click="transfer(item, item === soilOutput ? 'withdraw' : 'deposit')"
          >
            {{ item === soilOutput ? 'Take' : 'Load' }} 1
            {{ item === 'enriched_soil' ? 'enriched soil' : item }}
          </button>
        </div>
      </div>
      <progress max="8" :value="unit?.progress ?? 0" aria-label="Reclamation cycle" />
      <small>Regolith + nutrients → 2 enriched soil</small>
      <small v-if="status === AWAIT_NUTRIENTS" role="status">
        {{ status }} · Pause belt for waste
      </small>
      <small v-else>Biomass or waste → 1 soil · Waste {{ (bio?.waste ?? 0).toFixed(1) }}/24</small>
    </template>
    <template v-else>
      <div class="bio-metrics">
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
      <progress max="1" :value="field?.quality ?? 0" aria-label="Growth" />
      <p>
        Dig along the branching threads to collect soil. Quality falls toward the edge. Soil feeds
        90 s of spread, water feeds 36 s.
      </p>
      <small>Soil queued {{ stored('soil') }} · Water queued {{ stored('water') }}</small>
      <div class="bio-actions">
        <button
          :disabled="pending || !carried('soil')"
          @click="transfer('soil', 'deposit')"
          data-quest="feed-soil"
        >
          Feed 1 soil · {{ carried('soil') }} held
        </button>
        <button
          :disabled="pending || !carried('water')"
          data-quest="feed-water"
          @click="transfer('water', 'deposit')"
        >
          Feed 1 water · {{ carried('water') }} held
        </button>
      </div>
    </template>
    <p v-if="message" role="status">{{ message }}</p>
  </section>
  <PlanterPanel v-else :id="id" />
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
.reclaim {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.reclaim .bio-metrics {
  justify-content: center;
  margin-bottom: 5px;
}
.reclaim button {
  min-height: 48px;
  width: 100%;
  padding: 5px;
  overflow-wrap: anywhere;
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

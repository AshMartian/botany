<script setup lang="ts">
import { computed, ref } from 'vue';
import { schedule } from '@/services/Residents';
import { gardenBeds, gardenStop } from '@/models/biology/Garden';
import GrovePanel from './GrovePanel.vue';
import PlanterPanel from './PlanterPanel.vue';
import { rootGroups, rootDepth, rootRadius } from '@/models/biology/RootNetwork';
import FlowerPlots from './FlowerPlots.vue';
import SeedWorkbench from './SeedWorkbench.vue';
import BioProgress from './BioProgress.vue';
import { progress as bioProgress } from '@/models/biology/Botany';
import DomeGarden from './DomeGarden.vue';
import { rotationYaw } from '@/models/building/FoundationFootprint';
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
  budSeconds,
  budCapacity,
  sporeSites,
  sporeFlight,
  sporeMaturity,
} from '@/models/biology/Biosphere';
import { spentBuds } from '@/models/biology/Budding';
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
const pct = (value = 0) => Math.floor(value * 100 + 1e-6) + '%';
const health = computed(() => h.value?.health ?? 1);
const group = computed(() =>
  type.value === DOME && bio.value
    ? (rootGroups(buildings.placedBuildings, bio.value.beds).get(props.id) ?? [])
    : []
);
const integrity = computed(() => h.value?.rootIntegrity ?? 1);
const capacity = computed(() => budCapacity(site.value));
const expanded = computed(() => spentBuds(site.value?.expandedBuds));
const branchStatus = computed(() => {
  const bed = h.value;
  if (!bed || bed.growth < 1) return 'Mature the shell first';
  if (bed.contained) return 'Expansion paused';
  if ((bed.health ?? 1) < 0.75) return 'Restore health to 75%';
  if (bed.forest < 0.5) return 'Grow the forest to 50%';
  const progress = (bed.budding ?? 0) / budSeconds - expanded.value;
  if (progress >= 1) return 'Waiting for clear, level ground';
  if (bed.nutrients < 12.5) return 'Feed soil or water';
  return 'Next bud ' + pct(progress);
});
const visitors = computed(() =>
  colony.data.residents
    .filter((r) => r.dome === props.id)
    .map((r) => {
      const { task, phase } = schedule(r, colony.data.clock);
      if (phase < 18) return r.name + ' is on the way';
      if (phase >= 30) return r.name + ' is returning home';
      if (task === 'gather') return r.name + ' is visiting the forest';
      const { index } = gardenStop(phase);
      return (
        r.name +
        (index === undefined
          ? ' is moving between beds'
          : ' is tending the ' + gardenBeds[index].label.toLowerCase() + ' bed')
      );
    })
);
// Follow the saved parent links in either direction. Independent spore
// plantings may share a roof but do not share the same nutrient supply.
const family = computed(() => {
  const edges = new Map<string, string[]>();
  for (const s of buildings.placedBuildings) {
    if (s.blueprintId !== DOME || !s.parentDomeId) continue;
    const parent = bio.value?.beds[s.parentDomeId],
      child = bio.value?.beds[s.id];
    if (!parent || parent.health === 0 || child?.health === 0) continue;
    for (const [from, to] of [
      [s.id, s.parentDomeId],
      [s.parentDomeId, s.id],
    ]) {
      const branch = edges.get(from) ?? [];
      branch.push(to);
      edges.set(from, branch);
    }
  }
  const ids = new Set([props.id]),
    generations = new Set<number>();
  for (const id of ids) {
    const bed = bio.value?.beds[id];
    if (bed) generations.add(bed.genes.generation);
    for (const next of edges.get(id) ?? []) ids.add(next);
  }
  return { domes: ids.size, generations: generations.size };
});
const nurseries = computed(() => {
  const parent = field.value;
  if (!parent) return [];
  return sporeSites(props.id).flatMap((key) => {
    const p = bio.value?.patches[key];
    if (!p || p.sporeAge === undefined) return [];
    const dx = p.x - parent.x,
      dz = p.z - parent.z;
    const state =
      p.sporeAge < sporeFlight ? 'Drifting' : p.sporeAge < sporeMaturity ? 'Rooting' : 'Fertile';
    const a = Math.atan2(dx, dz) - rotationYaw(site.value?.rotation);
    // Relative to a player leaving the front airlock, looking away from the dome.
    const bearing = [
      'ahead',
      'front right',
      'right',
      'rear right',
      'behind',
      'rear left',
      'left',
      'front left',
    ][(Math.round((a * 4) / Math.PI) + 8) % 8];
    return [
      state +
        ' · ' +
        Math.round(Math.hypot(dx, dz)) +
        ' m ' +
        bearing +
        ' · ' +
        pct(p.quality) +
        ' soil',
    ];
  });
});
const next = computed(() => studies.find((t) => t.work > work.value));
const samples = ['mycelium_culture', 'dome_spore'] as const;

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
      <template v-if="type === DOME">
        <div class="vitality" :class="{ critical: health < 0.25 }">
          <b>Health {{ Math.ceil(health * 100) }}%</b>
          <progress max="1" :value="health" aria-label="Dome health" />
        </div>
        <details class="roots">
          <summary>
            Root network · {{ group.length }} {{ group.length === 1 ? 'dome' : 'domes' }} ·
            {{ pct(integrity) }} intact
          </summary>
          <p>
            Keep excavations clear of the top {{ rootDepth }} m of ground within {{ rootRadius }} m
            of each mature dome. Cutting roots damages the shell. Feed injured domes directly to
            regrow roots.
          </p>
          <small v-for="member in group" :key="member">
            {{ member === id ? 'This dome' : colony.data.names[member] || member }} · Roots
            {{ pct(bio?.beds[member]?.rootIntegrity ?? 1) }} · Health
            {{ pct(bio?.beds[member]?.health ?? 1) }}
          </small>
        </details>
        <small v-if="integrity < 1 && health" class="critical"
          >{{ integrity ? 'Root damage' : 'Severed roots' }} · Supply soil or water for
          recovery.</small
        >
        <small v-if="family.domes > 1"
          >Family · {{ family.domes }} domes across {{ family.generations }} generations</small
        >
        <small v-for="activity in visitors" :key="activity">{{ activity }}</small>
      </template>
      <progress
        v-if="type !== DOME || health > 0"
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
        <template v-if="!health"
          >This dome has died. Dismantle the husk and plant a new spore.</template
        >
        <template v-else>
          <template v-if="(h?.growth ?? 0) < 1"
            >Fertile ground speeds shell growth. Pause between the two airlock seals to
            enter.</template
          >
          <template v-else-if="!h?.nutrients"
            >Without nutrients the canopy withers below 25% health. Feed the dome before it
            dies.</template
          >
          <template v-else
            >Harvest an amber pod with E. Plant it on a mushroom patch for faster growth.</template
          >
          Supply soil or water by hand or conveyor to sustain the dome and speed up forest growth.
        </template>
      </p>
      <p v-else>Feed the understory to grow food alongside the glasshouse trees.</p>
      <template v-if="type === DOME && health && expanded < capacity">
        <label class="branching">
          <input
            type="checkbox"
            :disabled="pending"
            :checked="!h?.contained"
            @change="run(() => production.containDome(id, !h?.contained))"
          />
          Grow full-size side domes
        </label>
        <small>{{ expanded }} / {{ capacity }} expanded · {{ branchStatus }}</small>
      </template>
      <details v-if="type === DOME && health && h?.growth === 1">
        <summary>Spread · {{ nurseries.length }} / 3 spore patches</summary>
        <p>
          Each bud stores 24 nutrients over 48 s. Joined daughters draw on reserves above 30 and can
          pass nutrients on. Branches curve around nearby housing. Leave level ground behind the
          dome for its daughters. To grow elsewhere, plant a pod from your pack. Place centers
          12–16.6 m apart to share a roof or 26–34 m apart for a passage. Face both entrances away
          from the join.
        </p>
        <small v-if="nurseries.length">From the center, facing out of the airlock</small>
        <small v-for="(patch, i) in nurseries" :key="i">{{ patch }}</small>
      </details>
      <small v-if="health"
        >Nutrients {{ Math.ceil(h?.nutrients ?? 0) }} · Soil queued {{ stored('soil')
        }}<template v-if="type === MAT || type === DOME">
          · Water queued {{ stored('water') }}</template
        ></small
      >
      <div v-if="health" class="bio-actions">
        <button :disabled="pending || !carried('soil')" @click="transfer('soil', 'deposit')">
          Feed 1 soil · {{ carried('soil') }} held
        </button>
        <button
          v-if="type === MAT || type === DOME"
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
    <GrovePanel v-if="type === DOME || type === GLASSHOUSE" :id="id" />
    <DomeGarden v-if="type === DOME" :id="id" />
    <FlowerPlots v-if="type === DOME" :id="id" />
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
.branching {
  display: flex;
  align-items: center;
  gap: 7px;
  font-weight: 600;
  font-size: 13px;
  color: #9de4c8;
}
.branching input {
  accent-color: #6beab4;
}
.vitality {
  display: flex;
  gap: 12px;
  align-items: center;
  color: #8ce5be;
  font-size: 13px;
  white-space: nowrap;
}
.vitality progress {
  flex: 1;
  min-width: 50px;
}
.vitality.critical,
.biology summary {
  color: #ffd398;
}
.biology .critical progress::-webkit-progress-value {
  background: #ed9352;
}
.biology details {
  font-size: 13px;
}
.biology summary {
  cursor: pointer;
  font-weight: 600;
}
.biology details small,
.biology details p {
  display: block;
  margin-top: 4px;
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

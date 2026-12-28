<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  DOME,
  gardenFood,
  budSeconds,
  budCapacity,
  sporeSites,
  sporeFlight,
  sporeMaturity,
} from '@/models/biology/Biosphere';
import { spentBuds } from '@/models/biology/Budding';
import { rootGroups, rootLinks, rootDepth, rootRadius } from '@/models/biology/RootNetwork';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import InfoTooltip from './InfoTooltip.vue';
import BiologyIcon from './BiologyIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import GrovePanel from './GrovePanel.vue';
import DomeGarden from './DomeGarden.vue';
import FlowerPlots from './FlowerPlots.vue';

const props = defineProps<{ id: string }>();
const production = useProductionStore(),
  buildings = useBuildingStore(),
  pack = useInventoryStore(),
  machines = useMachineStore(),
  colony = useColonyStore();
const site = computed(() => buildings.placedBuildings.find((s) => s.id === props.id));
const living = computed(() => site.value?.blueprintId === DOME);
const bio = computed(() => production.data.biology);
const bed = computed(() => bio.value?.beds[props.id]);
const health = computed(() => bed.value?.health ?? 1);
const integrity = computed(() => bed.value?.rootIntegrity ?? 1);
const enabled = computed(() => machines.isMachineEnabled(props.id));
const tab = ref<'grove' | 'garden' | 'network'>('grove');
const pending = ref(false),
  message = ref('');
const pct = (value = 0) => Math.floor(value * 100 + 1e-6) + '%';
const carried = (item: string) =>
  pack.items.reduce((n, i) => n + (i.id === item ? i.quantity : 0), 0);
const queued = (item: string) => production.data.units[props.id]?.stock[item] ?? 0;
const warning = computed(() =>
  !health.value
    ? 'Dome lost'
    : !enabled.value
      ? 'Station paused'
      : health.value < 0.25
        ? 'Critical health'
        : living.value && integrity.value < 1
          ? 'Root damage'
          : !bed.value?.nutrients
            ? 'Needs nutrients'
            : ''
);
const state = computed(
  () => warning.value || ((bed.value?.growth ?? 0) < 1 ? 'Growing' : 'Established')
);
const advice = computed(() =>
  !health.value
    ? 'Dismantle the husk and plant a new spore.'
    : !enabled.value
      ? 'Resume this station to feed and manage its forest.'
      : health.value < 0.25
        ? 'Feed soil or water immediately. The dome and its canopy die if health reaches zero.'
        : integrity.value < 1
          ? 'Feed soil or water directly to help injured roots recover.'
          : !bed.value?.nutrients
            ? 'Feed soil or water by hand or conveyor. A starving dome loses health and its canopy withers below 25%.'
            : ''
);
const group = computed(() =>
  bio.value ? (rootGroups(buildings.placedBuildings, bio.value.beds).get(props.id) ?? []) : []
);
const links = computed(() =>
  bio.value ? rootLinks(buildings.placedBuildings, bio.value.beds) : new Map<string, string[]>()
);
const nodes = computed(() => {
  const sites = buildings.placedBuildings.filter((s) => group.value.includes(s.id));
  const span = Math.max(
    18,
    ...sites.map((s) =>
      Math.hypot(
        s.position.x - (site.value?.position.x ?? 0),
        s.position.z - (site.value?.position.z ?? 0)
      )
    )
  );
  return sites.map((s) => ({
    id: s.id,
    x: 160 + ((s.position.x - (site.value?.position.x ?? 0)) * 115) / span,
    y: 74 + ((s.position.z - (site.value?.position.z ?? 0)) * 48) / span,
    name: s.id === props.id ? 'This dome' : colony.data.names[s.id] || s.id,
    health: bio.value?.beds[s.id]?.health ?? 1,
    gen: bio.value?.beds[s.id]?.genes.generation ?? 1,
  }));
});
const edges = computed(() =>
  nodes.value.flatMap((a) =>
    (links.value.get(a.id) ?? [])
      .filter((id) => id > a.id)
      .flatMap((id) => {
        const b = nodes.value.find((n) => n.id === id);
        return b ? [{ a, b }] : [];
      })
  )
);
const expanded = computed(() => spentBuds(site.value?.expandedBuds));
const capacity = computed(() => budCapacity(site.value));
const budProgress = computed(() =>
  Math.min(1, Math.max(0, (bed.value?.budding ?? 0) / budSeconds - expanded.value))
);
const branchState = computed(() => {
  const b = bed.value;
  if (!b || b.growth < 1) return 'Shell growing';
  if (b.contained) return 'Paused';
  if (health.value < 0.75) return 'Needs 75% health';
  if (b.forest < 0.5) return 'Needs 50% forest';
  if (expanded.value >= capacity.value) return 'Fully expanded';
  if (budProgress.value >= 1) return 'Needs clear ground';
  if (b.nutrients < 12.5) return 'Needs nutrients';
  return pct(budProgress.value);
});
const nurseries = computed(() =>
  sporeSites(props.id).flatMap((key) => {
    const p = bio.value?.patches[key],
      parent = bio.value?.patches[props.id];
    if (!p || !parent || p.sporeAge === undefined) return [];
    return [
      {
        id: key,
        state:
          p.sporeAge < sporeFlight
            ? 'Drifting'
            : p.sporeAge < sporeMaturity
              ? 'Rooting'
              : 'Fertile',
        distance: Math.round(Math.hypot(p.x - parent.x, p.z - parent.z)),
        quality: pct(p.quality),
      },
    ];
  })
);
const hidden = ref(false),
  inView = ref(true),
  panel = ref<HTMLElement>();
let observer: IntersectionObserver | undefined;
const visibility = () => {
  hidden.value = document.hidden;
};
onMounted(() => {
  visibility();
  document.addEventListener('visibilitychange', visibility);
  if (typeof IntersectionObserver !== 'undefined' && panel.value) {
    observer = new IntersectionObserver((entries) => {
      inView.value = entries.some((e) => e.isIntersecting);
    });
    observer.observe(panel.value);
  }
});
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', visibility);
  observer?.disconnect();
});
const moving = computed(
  () =>
    enabled.value &&
    health.value > 0 &&
    (bed.value?.nutrients ?? 0) > 0 &&
    !hidden.value &&
    inView.value
);
watch(
  () => props.id,
  () => {
    tab.value = 'grove';
    message.value = '';
  }
);
async function run(action: () => Promise<boolean>) {
  if (pending.value) return;
  const id = props.id;
  pending.value = true;
  try {
    await action();
    if (id === props.id) message.value = production.message;
  } finally {
    pending.value = false;
  }
}
</script>
<template>
  <section
    ref="panel"
    class="dome-console"
    data-testid="biology-panel"
    aria-label="Biology"
    :class="{ moving }"
  >
    <header class="dome-heading">
      <span class="dome-title"
        ><BiologyIcon name="dome" /><b>{{ living ? 'Living dome' : 'Glasshouse' }}</b
        ><span class="generation"
          >G{{ bed?.genes.generation ?? site?.lineage?.generation ?? 1 }}</span
        ></span
      >
      <span class="dome-state" :class="{ warning: !!warning }"><i />{{ state }}</span>
    </header>
    <div class="dome-vitals">
      <InfoTooltip
        label="Dome health"
        :text="
          'Health ' +
          pct(health) +
          '. At zero the dome and its canopy die. Keep nutrients supplied to sustain and heal it.'
        "
        ><BiologyIcon name="health" /><span
          ><b>{{ pct(health) }}</b
          ><small>Health</small></span
        ></InfoTooltip
      >
      <InfoTooltip
        label="Nutrient reserve"
        :text="
          'Nutrients ' +
          Math.ceil(bed?.nutrients ?? 0) +
          '. Planting costs 8. One soil adds 90 and one water adds 36 when reserves fall to 30 or lower. Queued supplies are consumed automatically.'
        "
        ><BiologyIcon name="nutrients" /><span
          ><b>{{ Math.ceil(bed?.nutrients ?? 0) }}</b
          ><small>Nutrients</small></span
        ></InfoTooltip
      >
      <InfoTooltip
        label="Forest growth"
        text="Feeding speeds the forest's growth. At 25%, wild plants appear after Forest succession research. Gardeners and moths can accelerate planted specimens."
        ><BiologyIcon name="tree" /><span
          ><b>{{ pct(bed?.forest) }}</b
          ><small>Forest</small></span
        ></InfoTooltip
      >
    </div>
    <div v-if="living && (bed?.growth ?? 0) < 1" class="shell-growth">
      <BiologyIcon name="dome" /><span>Membrane</span
      ><progress :value="bed?.growth ?? 0" max="1" aria-label="Membrane growth" /><b>{{
        pct(bed?.growth)
      }}</b
      ><InfoTooltip
        label="Membrane growth help"
        text="Fertile ground speeds shell growth. The membrane becomes clearer as it matures. Pause between the two airlock seals to enter."
      />
    </div>
    <div v-if="health > 0" class="dome-supplies">
      <button
        :disabled="pending || !enabled || !carried('soil')"
        data-quest="feed-soil" :aria-label="'Feed 1 soil, ' + carried('soil') + ' held'"
        @click="run(() => production.transfer(id, 'soil', 1, 'deposit'))"
      >
        <ResourceItemIcon item="soil" decorative /><span
          >Feed soil<small
            >{{ carried('soil') }} held<span v-if="queued('soil')">
              · {{ queued('soil') }} queued</span
            ></small
          ></span
        ><WorldBuildIcon name="load" />
      </button>
      <button
        v-if="living"
        :disabled="pending || !enabled || !carried('water')"
        data-quest="feed-water" :aria-label="'Feed 1 water, ' + carried('water') + ' held'"
        @click="run(() => production.transfer(id, 'water', 1, 'deposit'))"
      >
        <ResourceItemIcon item="water" decorative /><span
          >Feed water<small
            >{{ carried('water') }} held<span v-if="queued('water')">
              · {{ queued('water') }} queued</span
            ></small
          ></span
        ><WorldBuildIcon name="load" />
      </button>
      <InfoTooltip
        label="Feeding help"
        text="Each tap moves one item from your inventory into the dome's queue. Conveyors can supply the same resources. Stock in other buildings is not your carried supply."
      />
    </div>
    <div v-if="warning" class="dome-warning" role="status">
      <WorldBuildIcon name="warning" /><b>{{ warning }}</b
      ><InfoTooltip :label="warning + ' help'" :text="advice" />
    </div>
    <nav class="dome-tabs" aria-label="Dome management">
      <button :aria-pressed="tab === 'grove'" @click="tab = 'grove'">
        <BiologyIcon name="tree" />Grove
      </button>
      <button v-if="living" data-quest="garden" :aria-pressed="tab === 'garden'" @click="tab = 'garden'">
        <BiologyIcon name="garden" />Garden
      </button>
      <button v-if="living" :aria-pressed="tab === 'network'" @click="tab = 'network'">
        <BiologyIcon name="roots" />Network
      </button>
    </nav>
    <GrovePanel v-show="tab === 'grove'" :id="id" />
    <div v-show="tab === 'garden'" class="dome-section">
      <div class="dome-yields">
        <span
          ><BiologyIcon name="garden" />{{
            (bed?.nutrients && enabled ? gardenFood(bed) * 60 : 0).toFixed(1)
          }}
          food/min</span
        ><span><BiologyIcon name="moth" />{{ bed?.pollinators ?? 0 }} moths</span
        ><InfoTooltip
          label="Forest yields"
          text="Food production uses the dome's nutrient supply. Moths pollinate the forest. Garden crop harvests appear below."
        />
      </div>
      <DomeGarden :id="id" />
      <details class="seed-beds">
        <summary>
          <BiologyIcon name="flower" />Flower beds<span
            >{{ bed?.flowers?.filter((p) => p.growth === 1).length ?? 0 }} ready</span
          >
        </summary>
        <FlowerPlots :id="id" />
      </details>
    </div>
    <div v-show="tab === 'network'" class="dome-section network-section">
      <div class="network-caption">
        <b>Root network</b
        ><span>{{ group.length }} {{ group.length === 1 ? 'dome' : 'domes' }}</span
        ><InfoTooltip
          label="Root network help"
          :text="
            'Joined, living domes share a root network. Keep excavations clear of the top ' +
            rootDepth +
            ' m within ' +
            rootRadius +
            ' m of each mature dome. Severed roots damage the shell. Feed injured domes directly to help recovery.'
          "
        />
      </div>
      <svg
        class="root-diagram"
        viewBox="0 0 320 150"
        role="img"
        aria-label="Connected root network"
      >
        <path
          v-for="e in edges"
          :key="e.a.id + '/' + e.b.id"
          class="root-link"
          :d="`M${e.a.x},${e.a.y} Q160,146 ${e.b.x},${e.b.y}`"
        />
        <g v-for="n in nodes" :key="n.id" :transform="`translate(${n.x},${n.y})`">
          <title>{{ n.name }} · {{ pct(n.health) }} health</title>
          <path
            d="M-17 0a17 22 0 0 1 34 0Z"
            :class="{ current: n.id === id, injured: n.health < 0.75 }"
          />
          <path d="M0 0v16m0-6-9 9m9-5 8 8" class="root-stem" />
          <text y="-28">{{ n.id === id ? 'This dome' : 'G' + n.gen }}</text>
        </g>
        <text v-if="!nodes.length" x="160" y="79">No living roots</text>
      </svg>
      <div class="root-integrity">
        <BiologyIcon name="roots" /><span>Roots</span
        ><progress :value="integrity" max="1" aria-label="Root integrity" /><b>{{
          pct(integrity)
        }}</b>
      </div>
      <div class="network-caption">
        <label class="bio-toggle"
          ><input
            type="checkbox"
            :disabled="pending || !health || expanded >= capacity"
            :checked="!bed?.contained"
            @change="run(() => production.containDome(id, !bed?.contained))"
          /><span>Grow side domes</span></label
        ><InfoTooltip
          label="Side dome growth help"
          text="Each bud stores 24 nutrients over 48 seconds. Growth needs a mature shell, 75% health, 50% forest and clear level ground. Joined daughters draw on reserves above 30 and can pass nutrients onward."
        />
      </div>
      <div
        class="bud-preview"
        :class="{ growing: !bed?.contained && branchState.endsWith('%') && expanded < capacity }"
      >
        <BiologyIcon name="dome" /><span class="bud-line" /><BiologyIcon name="dome" />
        <div>
          <b>{{ branchState }}</b
          ><small>{{ expanded }} / {{ capacity }} expanded</small>
        </div>
      </div>
      <progress :value="budProgress" max="1" aria-label="Next side dome progress" />
      <details v-if="group.length > 1">
        <summary>
          Connected domes <span>{{ group.length }}</span>
        </summary>
        <div v-for="n in nodes" :key="n.id" class="network-member">
          <span>{{ n.name }}</span
          ><span><BiologyIcon name="health" />{{ pct(n.health) }}</span>
        </div>
      </details>
      <details v-if="nurseries.length">
        <summary>
          Spore patches <span>{{ nurseries.length }} / 3</span>
        </summary>
        <div v-for="p in nurseries" :key="p.id" class="network-member">
          <span>{{ p.state }}</span
          ><span>{{ p.distance }} m · {{ p.quality }} soil</span>
        </div>
      </details>
    </div>
    <div v-if="living && health" class="spore-action">
      <button
        class="harvest"
        :disabled="pending || !enabled || !bed?.pods"
        @click="run(() => production.collectCulture(id, 'dome_spore'))"
      >
        <BiologyIcon name="seed" /><span>Harvest spore</span><b>{{ bed?.pods ?? 0 }} / 3</b></button
      ><InfoTooltip
        label="Spore help"
        text="Harvest a mature pod to collect a seed for a new dome. Plant from inventory on fertile ground. Place dome centres 12–16.6 m apart for a shared roof, or 26–34 m apart for a passage. Face entrances away from the join."
      />
    </div>
    <p v-if="message" class="dome-feedback" role="status">{{ message }}</p>
  </section>
</template>
<style scoped>
.dome-console {
  display: grid;
  gap: 12px;
  min-width: 0;
  padding: 14px;
  border: 1px solid #355753;
  border-radius: 12px;
  background: linear-gradient(140deg, #122e2c, #10232a);
  color: #e0efe8;
  font:
    13px/1.4 system-ui,
    sans-serif;
  color-scheme: dark;
}
.dome-heading,
.dome-title,
.dome-state,
.shell-growth,
.root-integrity,
.network-caption,
.dome-yields,
.network-member,
.network-member > span,
.spore-action {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.dome-heading {
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}
.dome-title > .biology-icon {
  color: #a1d8a2;
  width: 24px;
  height: 24px;
}
.dome-title > b {
  font-size: 15px;
  font-weight: 600;
}
.generation {
  border: 1px solid #496456;
  border-radius: 4px;
  padding: 1px 4px;
  font-size: 10px;
  color: #afc7b6;
}
.dome-state {
  font-size: 11px;
  color: #9bceac;
  gap: 5px;
}
.dome-state > i {
  width: 5px;
  height: 5px;
  background: currentColor;
  border-radius: 50%;
}
.dome-vitals {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.dome-vitals :deep(.info-tooltip-trigger) {
  width: 100%;
  justify-content: flex-start;
  gap: 8px;
  background: #173a34;
  border-color: #34584a;
  padding: 9px 7px;
  border-radius: 8px;
  color: #aed8b9;
}
.dome-vitals :deep(.info-tooltip-trigger span) {
  display: grid;
  text-align: left;
  gap: 2px;
}
.dome-vitals :deep(b) {
  color: #ecf5ee;
  font: 600 17px/1 system-ui;
  font-variant-numeric: tabular-nums;
}
.dome-vitals :deep(small) {
  font: 10px/1.2 system-ui;
  color: #a7c1b2;
}
.dome-console button:not(:disabled) {
  cursor: pointer;
}
.dome-console button:focus-visible,
.dome-console summary:focus-visible {
  outline: 2px solid #b4eac0;
  outline-offset: 3px;
}
.dome-supplies {
  display: flex;
  gap: 6px;
}
.dome-supplies > button {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 7px;
  text-align: left;
  min-width: 0;
  min-height: 44px;
  padding: 6px 7px;
  background: #17332e;
  border: 1px solid #426454;
  border-radius: 7px;
  color: #d3e8d8;
  font: 500 12px system-ui;
}
.dome-supplies :deep(.resource-item-icon) {
  height: 28px;
  width: 28px;
}
.dome-supplies > button > span {
  display: grid;
  gap: 3px;
  flex: 1;
}
.dome-supplies small {
  color: #afc4b8;
  font-size: 10px;
  font-weight: 400;
}
.dome-supplies .build-icon {
  height: 16px;
  width: 16px;
}
.dome-console button:disabled {
  opacity: 0.48;
  cursor: default;
}
.dome-tabs {
  display: flex;
  gap: 3px;
  padding: 3px;
  background: #0b211f;
  border: 1px solid #29463e;
  border-radius: 8px;
}
.dome-tabs > button {
  flex: 1;
  display: flex;
  gap: 6px;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: none;
  color: #a8beb3;
  font: 500 12px system-ui;
}
.dome-tabs > button[aria-pressed='true'] {
  color: #d5f7d9;
  background: #294f3e;
  border-color: #547c5b;
}
.dome-tabs .biology-icon {
  width: 17px;
  height: 17px;
}
.dome-warning {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 8px;
  background: #503a222e;
  border: 1px solid #97713c;
  border-radius: 6px;
  color: #f0cd93;
}
.dome-warning > b {
  flex: 1;
  font-weight: 500;
}
.warning {
  color: #f0cd93;
}
.dome-warning :deep(.info-tooltip-trigger) {
  color: #f0cd93;
}
.shell-growth,
.root-integrity {
  font-size: 12px;
  color: #b9cfbf;
}
progress {
  flex: 1;
  min-width: 30px;
  width: 100%;
  height: 5px;
  border: 0;
  border-radius: 4px;
  overflow: hidden;
  accent-color: #9bcea0;
}
progress::-webkit-progress-bar {
  background: #28433a;
}
progress::-webkit-progress-value {
  background: #9bcea0;
}
.shell-growth .biology-icon,
.root-integrity .biology-icon {
  height: 17px;
  width: 17px;
}
.dome-section {
  display: grid;
  gap: 10px;
  min-width: 0;
}
.dome-yields {
  flex-wrap: wrap;
  font-size: 12px;
  color: #bdd5c5;
  justify-content: space-between;
}
.dome-yields > span {
  display: flex;
  align-items: center;
  gap: 6px;
}
.dome-yields .biology-icon {
  width: 17px;
  height: 17px;
}
.network-caption > b {
  flex: 1;
  font-size: 13px;
}
.network-caption > span {
  color: #a9c2b3;
  font-size: 12px;
}
.root-diagram {
  width: 100%;
  border: 1px solid #2d5144;
  border-radius: 10px;
  background: radial-gradient(ellipse, #244638, #0c251f);
  overflow: visible;
}
.root-diagram g > path:first-of-type {
  fill: #466d4e;
  stroke: #86ac83;
  stroke-width: 1.4;
}
.root-diagram g > path.current {
  fill: #79a674;
  stroke: #d4f4c4;
  stroke-width: 2;
}
.root-diagram g > path.injured {
  fill: #76513b;
  stroke: #ddac74;
}
.root-diagram text {
  fill: #d2e5d1;
  font: 10px system-ui;
  text-anchor: middle;
}
.root-link {
  fill: none;
  stroke: #9cc189;
  stroke-width: 2;
  stroke-dasharray: 3 5;
}
.root-stem {
  fill: none;
  stroke: #83ae7d;
  stroke-width: 1;
}
.moving .bud-preview.growing .bud-line {
  animation: root-flow 3s linear infinite;
}
.bud-preview {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 12px;
  background: #193a2d;
  border-radius: 7px;
  color: #99c190;
}
.bud-preview > .biology-icon:first-child {
  width: 44px;
  height: 44px;
}
.bud-preview > .biology-icon:nth-of-type(2) {
  width: 27px;
  height: 27px;
}
.bud-line {
  width: 24px;
  height: 2px;
  background: repeating-linear-gradient(90deg, #94bb88 0 3px, transparent 3px 7px);
  background-size: 14px 2px;
}
.bud-preview > div {
  margin-left: auto;
  display: grid;
  gap: 3px;
  text-align: right;
}
.bud-preview b {
  font-size: 12px;
  color: #c9e5bc;
  font-weight: 500;
}
.bud-preview small {
  font-size: 11px;
  color: #a4bda3;
}
.bio-toggle {
  display: flex;
  gap: 8px;
  align-items: center;
  min-height: 44px;
  flex: 1;
  cursor: pointer;
}
.bio-toggle input {
  accent-color: #a6d3a0;
  width: 16px;
  height: 16px;
}
summary {
  display: flex;
  gap: 8px;
  align-items: center;
  list-style: none;
  cursor: pointer;
  min-height: 44px;
}
summary::before {
  content: '›';
  color: #a6bfa5;
  font-size: 21px;
  transform-origin: center;
}
details[open] > summary::before {
  transform: rotate(90deg);
}
summary > span {
  margin-left: auto;
  font-size: 11px;
  color: #a9c2ad;
}
details {
  border-top: 1px solid #315145;
}
.network-member {
  justify-content: space-between;
  font-size: 12px;
  padding: 7px 0;
  border-top: 1px solid #27493a;
  overflow-wrap: anywhere;
}
.network-member .biology-icon {
  width: 15px;
  height: 15px;
}
.spore-action {
  border-top: 1px solid #365044;
  padding-top: 10px;
}
.harvest {
  display: flex;
  align-items: center;
  gap: 9px;
  flex: 1;
  min-height: 44px;
  background: #4b3e26;
  border: 1px solid #8a7650;
  border-radius: 7px;
  padding: 7px 10px;
  color: #efd5a5;
  font: 500 12px system-ui;
}
.harvest > b {
  margin-left: auto;
  font:
    12px ui-monospace,
    monospace;
}
.dome-feedback {
  margin: 0;
  font-size: 12px;
  color: #d4e4d6;
}
@keyframes root-flow {
  to {
    stroke-dashoffset: -24;
    background-position: 28px 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .moving .bud-preview.growing .bud-line {
    animation: none;
  }
}
@media (max-width: 359px) {
  .dome-console {
    padding: 10px;
  }
  .dome-vitals :deep(.info-tooltip-trigger) {
    gap: 5px;
  }
  .dome-vitals :deep(.biology-icon) {
    height: 16px;
    width: 16px;
  }
  .dome-supplies .build-icon {
    display: none;
  }
}
</style>

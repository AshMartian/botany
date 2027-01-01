<script setup lang="ts">
import { conveyorSites } from '@/models/machines/ConveyorNetwork';
import WorldManager from '@/models/terrain/WorldManager';

import { computed, onBeforeUnmount, ref, toRaw, watch } from 'vue';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { connects } from '@/models/building/TransitPlan';
import { DOME } from '@/models/biology/Biosphere';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useColonyStore } from '@/stores/colonyStore';
import {
  district,
  districtRoutes,
  lanes,
  planRoute,
  point,
  roadPoint,
  type Pier,
  type RoutePlan,
} from '@/services/DistrictRoutes';
import { localRoads } from '@/services/RoadWorks';
import { roadBarriers } from '@/services/RoadSurvey';
import { boreTransit } from '@/services/TransitBore';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{ site: PlacedBuildingData }>();
const buildings = useBuildingStore(),
  production = useProductionStore(),
  colony = useColonyStore();
const open = ref(false),
  pending = ref(false),
  notice = ref(''),
  failed = ref(false);
const target = ref(''),
  levelA = ref(1),
  levelB = ref(1),
  rise = ref(0),
  roadLift = ref(0);
const mode = ref<RoutePlan['kind'] | 'basement'>('tube');
const reversed = ref(false);
const expanded = (id: string) => production.data.units[id]?.expanded ?? false;
const ground = (x: number, z: number) => window.terrainManager?.sampleHeightAtEngine(x, z)?.y;
const distance = (s: PlacedBuildingData) =>
  Math.hypot(s.position.x - props.site.position.x, s.position.z - props.site.position.z);
const sites = computed(() =>
  buildings.placedBuildings.filter(
    (b) => b.blueprintId !== DOME || production.data.biology?.beds[b.id]?.growth === 1
  )
);
const stops = computed(() =>
  sites.value
    .filter((s) => district(s) && s.id !== props.site.id && distance(s) <= 48)
    .sort((a, b) => distance(a) - distance(b))
);
const other = computed(() => stops.value.find((s) => s.id === target.value));
const name = (s: PlacedBuildingData) =>
  colony.data.names[s.id] || BuildRegistry.getById(s.blueprintId)?.name;
const plans = computed(() => production.data.transitPlans ?? []);
const planFor = (id: string) => plans.value.find((p) => connects(p, props.site.id, id));
const activeFor = (id: string) =>
  lanes
    .get(toRaw(window.scene))
    ?.find((l) => connects({ from: l.a.id, to: l.b.id }, props.site.id, id));
const saved = computed(() => planFor(target.value));
const underground = computed(() => mode.value === 'basement');

function load() {
  const plan = saved.value;
  // The map can open directly after placement, before the next scene
  // rebuild. Resolve the same automatic floor pair the mesh will use.
  const active =
    activeFor(target.value) ??
    (!plan && other.value
      ? districtRoutes(
          [...sites.value,...conveyorSites(production.data,WorldManager.getSpatialOrigin())],
          ground,
          plans.value,
          production.data.lines,
          roadBarriers(localRoads(production.data.roads)),
          expanded
        ).find((l) => connects({ from: l.a.id, to: l.b.id }, props.site.id, target.value))
      : undefined);
  reversed.value = (plan?.from ?? active?.a.id ?? props.site.id) !== props.site.id;
  const a = plan?.levelA ?? active?.levelA ?? 1,
    b = plan?.levelB ?? active?.levelB ?? 1;
  mode.value =
    a === -1 ? 'basement' : (plan?.kind ?? active?.kind ?? props.site.floorPlan?.link ?? 'tube');
  levelA.value = Math.max(0, reversed.value ? b : a);
  levelB.value = Math.max(0, reversed.value ? a : b);
  if (a === -1) levelA.value = levelB.value = 1;
  rise.value = plan?.rise ?? 0;
  roadLift.value = plan?.roadLift ?? 0;
  notice.value = '';
}
watch([open, () => stops.value.map((s) => s.id).join(',')], () => {
  if (!open.value) return;
  // At a crossing the nearest building may face away from this station.
  // Prefer an existing connection while preserving an explicit selection.
  if (!other.value) {
    const connected =
      stops.value.find((s) => planFor(s.id)) ?? stops.value.find((s) => activeFor(s.id));
    target.value = connected?.id ?? stops.value[0]?.id ?? '';
  }
  load();
});
const draft = computed<RoutePlan>(() => ({
  from: reversed.value ? target.value : props.site.id,
  to: reversed.value ? props.site.id : target.value,
  levelA: underground.value ? -1 : reversed.value ? levelB.value : levelA.value,
  levelB: underground.value ? -1 : reversed.value ? levelA.value : levelB.value,
  kind: mode.value === 'bridge' ? 'bridge' : 'tube',
  rise: underground.value ? 0 : rise.value,
  roadLift: underground.value ? 0 : roadLift.value,
}));
watch(draft, () => (notice.value = ''));
const refresh = ref(0);
let retry: ReturnType<typeof setTimeout>;
const preview = computed(() => {
  void refresh.value;
  return planRoute(
    [...sites.value,...conveyorSites(production.data,WorldManager.getSpatialOrigin())],
    ground,
    draft.value,
    plans.value,
    production.data.lines,
    roadBarriers(localRoads(production.data.roads)),
    expanded
  );
});
watch(
  () => open.value && preview.value.error,
  (error) => {
    clearTimeout(retry);
    if (error && error.includes('load')) retry = setTimeout(() => refresh.value++, 800);
  }
);
onBeforeUnmount(() => clearTimeout(retry));

const profile = computed(() => {
  const link = preview.value.link;
  if (!link?.deck) return;
  const deck = link.deck;
  const soil = deck.map((y, i) => {
    const p = point(link, (link.length * i) / (deck.length - 1));
    return ground(p.x, p.z) ?? y;
  });
  const road = link.road;
  const feet = [...(link.piers ?? []), ...(link.roadPiers ?? [])].map((p) => p.ground);
  const base = Math.min(...soil, ...deck, ...road, ...feet) - 0.6;
  const scale = 62 / Math.max(5, Math.max(...soil, ...deck, ...road) - base);
  const x = (d: number) => 8 + 304 * (reversed.value ? 1 - d / link.length : d / link.length);
  const y = (h: number) => 73 - (h - base) * scale;
  const path = (curve: number[], start = 0, end = link.length) =>
    curve
      .map((h, i) => {
        const d = start + ((end - start) * i) / (curve.length - 1);
        return x(d).toFixed(2) + ',' + y(h).toFixed(2);
      })
      .join(' ');
  // Draw the surveyed bearings, including off-centre footings on sloping land.
  const columns = (piers: Pier[] = [], sample = point) =>
    piers
      .map((p) => {
        const u = x(p.d),
          foot = y(p.ground);
        return `M${u},${y(sample(link, p.d).y)} V${foot} M${u - 2.5},${foot} h5`;
      })
      .join(' ');
  const grade = (values: number[], length: number) =>
    Math.round(
      (100 *
        Math.max(0, ...values.slice(1).map((y, i) => Math.abs(y - values[i]))) *
        (values.length - 1)) /
        length
    );
  return {
    deck: path(deck),
    label: `Side profile with ${link.piers?.length ?? 0} passage supports and ${link.roadPiers?.length ?? 0} road supports`,
    piers: columns(link.piers),
    roadPiers: columns(link.roadPiers, roadPoint),
    soil: path(soil) + (reversed.value ? ' 8,80 312,80' : ' 312,80 8,80'),
    road: path(road, link.roadStart, link.roadEnd),
    length: link.length.toFixed(1),
    grade: grade(deck, link.length),
    roadGrade: grade(road, (link.roadEnd ?? link.length) - (link.roadStart ?? 0)),
  };
});
async function apply(reset = false) {
  if (pending.value || !other.value) return;
  const plan = { ...draft.value };
  notice.value = '';
  pending.value = true;
  try {
    const ok = await production.transact(({ production: state }) => {
      const rest = (state.transitPlans ?? []).filter((p) => !connects(p, plan.from, plan.to));
      if (reset) {
        state.transitPlans = rest;
        return 'Automatic routing restored.';
      }
      const { link, error } = planRoute(
        [...sites.value,...conveyorSites(state,WorldManager.getSpatialOrigin())],
        ground,
        plan,
        rest,
        state.lines,
        roadBarriers(localRoads(state.roads)),
        (id) => state.units[id]?.expanded ?? false
      );
      if (!link) throw Error(error ?? 'Route unavailable.');
      if (plan.levelA === -1) boreTransit(state, link);
      state.transitPlans = [...rest, plan];
      return plan.levelA === -1 ? 'B1 connected. Use either lift.' : 'Route saved.';
    });
    if (reset && ok) {
      // The scene updates on its next survey. Close the draft so the old
      // overrides cannot be mistaken for restored automatic levels.
      open.value = false;
    }
    failed.value = !ok;
    notice.value = production.message;
  } finally {
    pending.value = false;
  }
}
</script>
<template>
  <section class="transit" aria-label="District routes">
    <button
      class="toggle"
      aria-label="Passages &amp; roads"
      :aria-expanded="open"
      @click="open = !open"
    >
      <WorldBuildIcon name="route" />Passages &amp; roads <span>{{ open ? '−' : '+' }}</span>
    </button>
    <p v-if="notice" role="status" :class="{ warning: failed }">{{ notice }}</p>
    <template v-if="open">
      <p v-if="!sites.some((s) => s.id === site.id)">Grow this dome to maturity to open a route.</p>
      <p v-else-if="!stops.length">Build another tower, factory or mature dome within 48 m.</p>
      <fieldset v-else-if="other" :disabled="pending">
        <label class="destination"
          >Connect to
          <select v-model="target" aria-label="Route destination" @change="load">
            <option v-for="s in stops" :key="s.id" :value="s.id">
              {{ planFor(s.id) ? 'Saved · ' : activeFor(s.id) ? 'Auto · ' : '' }}{{ name(s) }} ·
              {{ distance(s).toFixed(1) }} m · {{ s.position.y >= site.position.y ? '+' : ''
              }}{{ (s.position.y - site.position.y).toFixed(1) }} m
            </option>
          </select>
        </label>
        <div class="options">
          <button :aria-pressed="mode === 'tube'" @click="mode = 'tube'">Tube</button>
          <button :aria-pressed="mode === 'bridge'" @click="mode = 'bridge'">Skybridge</button>
          <button
            v-if="site.floorPlan && other.floorPlan"
            :aria-pressed="underground"
            @click="mode = 'basement'"
          >
            B1 tube
          </button>
        </div>
        <template v-if="!underground">
          <div class="options">
            <label v-for="(s, i) in [site, other]" :key="s.id">
              {{ i ? 'Destination' : 'This building' }}
              <select
                :aria-label="i ? 'Destination floor' : 'Departure floor'"
                :value="i ? levelB : levelA"
                @change="
                  i
                    ? (levelB = Number(($event.target as HTMLSelectElement).value))
                    : (levelA = Number(($event.target as HTMLSelectElement).value))
                "
              >
                <option v-for="n in s.floorPlan?.floors.length ?? 2" :key="n" :value="n - 1">
                  {{ n === 1 ? '1 · Street' : 'Floor ' + n }}
                </option>
              </select>
            </label>
          </div>
          <label class="slider"
            >Span rise<input
              v-model.number="rise"
              aria-label="Span rise"
              type="range"
              min="0"
              max="6"
              step="0.1"
            /><output>{{ rise.toFixed(1) }} m</output></label
          >
          <label class="slider"
            >Road lift<input
              v-model.number="roadLift"
              aria-label="Road lift"
              type="range"
              min="0"
              max="10"
              step="0.1"
            /><output>{{ roadLift.toFixed(1) }} m</output></label
          >
        </template>
        <p v-else>
          B1 to B1 · 6 m below each lift. Replaces this surface route. The excavation is permanent.
        </p>
        <div v-if="profile" class="survey">
          <div class="legend" title="Clear span and maximum grades">
            <b>{{ profile.length }} m span</b><span>Passage {{ profile.grade }}%</span
            ><em v-if="profile.road">Road {{ profile.roadGrade }}%</em>
          </div>
          <svg viewBox="0 0 320 80" role="img" :aria-label="profile.label">
            <path d="M8 9V75 M312 9V75 M8 42H312" stroke="#385363" stroke-dasharray="3 3" />
            <polygon :points="profile.soil" fill="#714636" stroke="#cb8965" />
            <g fill="none" stroke-width="1.65" opacity="0.8">
              <path v-if="profile.piers" :d="profile.piers" stroke="#72c1d2" />
              <path v-if="profile.roadPiers" :d="profile.roadPiers" stroke="#df9c4a" />
            </g>
            <polyline
              v-if="profile.road"
              :points="profile.road"
              stroke="#ffbf62"
              fill="none"
              stroke-width="2.5"
            />
            <polyline :points="profile.deck" stroke="#7df2ff" fill="none" stroke-width="3" />
          </svg>
        </div>
        <p v-if="preview.error" class="warning" role="status">{{ preview.error }}</p>
        <p v-else-if="!underground">
          {{
            profile?.road
              ? 'Single lane · one reversing shuttle'
              : 'Passage only · no clear road beside it'
          }}
        </p>
        <div class="options">
          <button v-if="saved" @click="apply(true)">Restore auto</button>
          <button class="save" :disabled="!production.ready || !preview.link" @click="apply()">
            {{ pending ? 'Saving…' : underground ? 'Excavate & connect B1' : 'Apply route' }}
          </button>
        </div>
      </fieldset>
    </template>
  </section>
</template>
<style scoped>
.transit,
fieldset {
  display: grid;
  min-width: 0;
  gap: 9px;
  font-size: 13px;
}
fieldset {
  padding: 0;
  border: 0;
  margin: 0;
}
.transit .toggle {
  width: 100%;
  justify-content: flex-start;
}
.toggle span {
  margin-left: auto;
  font-size: 18px;
}
.transit fieldset label {
  display: grid;
  gap: 4px;
  min-width: 0;
  font-size: 12px;
  color: #bed4e2;
}
.transit select {
  width: 100%;
  font-size: 13px;
}
.options,
.legend {
  display: flex;
  gap: 7px;
  align-items: center;
}
.options > * {
  flex: 1;
}
.transit fieldset label.slider {
  grid-template-columns: 68px 1fr 48px;
  min-height: 28px;
}
.transit fieldset input[type='range'] {
  padding: 0;
  margin: 0;
  min-height: 26px;
  width: 100%;
  accent-color: #6cdaef;
}
output {
  white-space: nowrap;
  text-align: right;
  color: white;
  font-variant-numeric: tabular-nums;
}
.transit p {
  color: #b5d0df;
  margin: 0;
  line-height: 1.5;
}
.transit .warning {
  color: #ffb289;
}
.transit .save:hover {
  background: #8cf2fc;
  color: #072333;
}
.transit .save {
  background: #63dae8;
  color: #072333;
  border-color: #63dae8;
  font-weight: 700;
  flex: 1.4;
}
.survey {
  border-radius: 6px;
  background: #061721;
  overflow: hidden;
}
.legend {
  padding: 9px 9px 0;
  font-size: 12px;
}
.legend span {
  color: #7df2ff;
  margin-left: auto;
}
.legend em {
  font-style: normal;
  color: #ffbf62;
}
svg {
  display: block;
  width: 100%;
}
</style>

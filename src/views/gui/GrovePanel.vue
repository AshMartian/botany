<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { GLASSHOUSE } from '@/models/biology/Biosphere';
import { useInventoryStore } from '@/stores/inventoryStore';
import {
  crown,
  groveCrowns,
  groveObstacles,
  growingRoom,
  trainCrown,
} from '@/models/biology/PlantSpace';
import { kindOf, originKinds, validFlower, type PlantKind } from '@/models/biology/FlowerGenes';
import { groundIssue, groundPlan, plantingBeds } from '@/models/biology/GroundPlan';
import { driftLimit, floorLimit, seedTime } from '@/models/biology/GrovePlants';
import { sowCost, ripe } from '@/models/biology/Garden';
import { indoorClimate } from '@/models/biology/PlantClimate';
import PlantVitals from './PlantVitals.vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore, suitPosition } from '@/stores/productionStore';
import type { PlantAction } from '@/stores/flowerActions';
import type { Point2 } from '@/models/machines/Spatial';
import SeedPicker from './SeedPicker.vue';
import InfoTooltip from './InfoTooltip.vue';
import BiologyIcon from './BiologyIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{ id: string }>();
const pack = useInventoryStore(),
  buildings = useBuildingStore(),
  machines = useMachineStore(),
  production = useProductionStore();
const site = computed(() => buildings.placedBuildings.find((s) => s.id === props.id));
const h = computed(() => production.data.biology?.beds[props.id]);
const plan = computed(() =>
  site.value && h.value
    ? groundPlan(
        site.value,
        h.value,
        site.value.blueprintId === GLASSHOUSE,
        buildings.placedBuildings
      )
    : undefined
);
const r = computed(() => (plan.value?.radius ?? 8) + 0.38);
const plants = computed(() => h.value?.plants ?? []);
const gen = computed(() => Math.max(1, ...plants.value.map((p) => p.genes.generation)));
const mode = ref<'inspect' | 'plant'>('inspect');
const active = ref(0),
  packet = ref(''),
  mark = ref<Point2>(),
  pending = ref(false),
  message = ref(''),
  confirmClear = ref(false);
const hasSeeds = computed(() =>
  pack.items.some(
    (i) =>
      i.id === 'flower_seed' &&
      i.quantity === 1 &&
      !i.stackable &&
      validFlower(i.flower) &&
      !!i.stackId
  )
);
const selected = computed(() => plants.value.find((p) => p.id === active.value));
const targetState = computed(() => {
  const text = issue.value;
  if (!text) return 'Open soil';
  if (
    text.includes('entrance') ||
    text.includes('path') ||
    text.includes('arch') ||
    text.includes('beds')
  )
    return 'Path reserved';
  if (text.includes('nutrients') || text.includes('Feed')) return 'Needs nutrients';
  if (text.includes('Clear')) return 'Grove full';
  if (text.includes('tree') || text.includes('space') || text.includes('fixture'))
    return 'Too close';
  return 'Outside planting area';
});
const paused = computed(() => pending.value || !machines.isMachineEnabled(props.id));
const powered = computed(
  () => machines.isMachineEnabled(props.id) && machines.powerGridStats.efficiency >= 1
);
const climate = computed(() => indoorClimate(h.value, !!plan.value?.glass, powered.value));
const ready = computed(() => plants.value.filter(ripe).length);
const issue = computed(() => {
  if (!plan.value || !h.value || !mark.value) return '';
  return (
    groundIssue(plan.value, mark.value, h.value) ||
    (plants.value.length >= floorLimit
      ? 'Clear a plant first.'
      : h.value.nutrients < sowCost
        ? 'Feed the grove before planting.'
        : '')
  );
});
// Show the projected canopy at shoulder height before spending a seed.
const canopy = computed(() => {
  const p = plan.value,
    bed = h.value,
    plant = selected.value;
  const at = plant ?? mark.value;
  if (!p || !bed || !at || (!plant && issue.value)) return;
  const genes = plant?.genes ?? pack.items.find((item) => item.stackId === packet.value)?.flower;
  if (!validFlower(genes)) return;
  const neighbours = groveCrowns(bed);
  if (plant) neighbours.delete(plant.id);
  const self = crown(at, genes);
  const room = growingRoom(self, [...neighbours.values()], groveObstacles(p), p.radius, [
    0,
    ...p.passages.map((a) => a.angle),
  ]);
  const edge: number[] = [];
  for (let i = 0; i < 40; i++) {
    const a = (i * Math.PI) / 20;
    edge.push(Math.sin(a) * self.radius, self.height * 0.63, Math.cos(a) * self.radius);
  }
  trainCrown(edge, room);
  const pairs = [];
  for (let i = 0; i < edge.length; i += 3)
    pairs.push([-(at.x + edge[i]), at.z + edge[i + 2]].join(','));
  return { points: pairs.join(' '), crowded: room.pressure > 0.005 };
});
const colors: Record<PlantKind, string> = {
  tree: '#97d580',
  vine: '#6ee0cb',
  mushroom: '#ffb487',
  flower: '#f7a3d4',
};
const symbols: Record<PlantKind, string> = {
  tree: 'M0,-.35 L.28,.15 H.05 V.32 H-.05 V.15 H-.28 Z',
  vine: 'M-.23,.29 Q.32,.04 -.04,-.04 Q-.38,-.2 .2,-.32 M-.1,.19 L-.3,.04',
  mushroom: 'M-.33,.02 Q-.27,-.52 .15,-.27 Q.31,-.21 .33,.02 H.07 V.29 H-.07 V.02 Z',
  flower:
    'M0,-.15 C-.31,-.56 -.49,-.03 -.2,0 C-.59,.13 -.15,.48 0,.2 C.17,.51 .52,.09 .22,0 C.48,-.18 .08,-.5 0,-.15',
};
const pct = (n: number) => Math.floor(n * 100) + '%';
function inspect(id: number) {
  mode.value = 'inspect';
  active.value = id;
  mark.value = undefined;
  confirmClear.value = false;
  message.value = '';
}
function target(x: number, z: number) {
  inspect(0);
  mode.value = 'plant';
  mark.value = { x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100 };
}
function selectPoint(e: MouseEvent) {
  const svg = e.currentTarget as SVGSVGElement;
  const matrix = svg.getScreenCTM();
  if (!matrix) return;
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
  target(-p.x, p.y);
}
function here() {
  const p = site.value && suitPosition(site.value);
  if (!p || Math.hypot(p.x, p.z) > r.value || Math.abs(p.y) > 1.8) {
    message.value = 'Stand on this grove’s floor first.';
    return;
  }
  target(p.x, p.z);
}
function nudge(e: KeyboardEvent) {
  const steps: Record<string, [number, number]> = {
    ArrowLeft: [1, 0],
    ArrowRight: [-1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };
  const step = steps[e.key];
  if (!step) return;
  e.preventDefault();
  e.stopPropagation();
  const p = mark.value ?? { x: 0, z: 0 },
    d = e.shiftKey ? 0.05 : 0.25;
  const bound = (n: number) => Math.max(-r.value, Math.min(r.value, n));
  target(bound(p.x + step[0] * d), bound(p.z + step[1] * d));
}
async function act(action: PlantAction) {
  if (paused.value) return;
  const id = props.id;
  pending.value = true;
  try {
    const ok = await production.managePlants(id, action);
    if (props.id !== id) return;
    if (ok && action.kind === 'plant') {
      packet.value = '';
      inspect(h.value?.plantSerial ?? 0);
    }
    if (ok && action.kind === 'thin') inspect(0);
    message.value = production.message;
  } finally {
    pending.value = false;
  }
}
watch(selected, (value) => {
  if (!value && active.value) inspect(0);
});
watch(
  () => props.id,
  () => {
    inspect(0);
    packet.value = '';
  }
);
</script>

<template>
  <section v-if="h && h.health !== 0 && plan" class="ground" aria-label="Grove floor">
    <header>
      <b
        >Grove floor <span v-if="h.plants">{{ plants.length }} / {{ floorLimit }}</span></b
      >
      <InfoTooltip
        label="Planting map help"
        text="Tap open soil to plant or tap a plant to inspect it. Arrow keys move the planting cursor 25 cm, or 5 cm with Shift. The dashed outline estimates the mature canopy and adapts to crowding. Dark circles are trees. Gold beds, entrances and paths stay clear. Vines climb trees, posts and mature living walls within about 2 m."
      />
    </header>
    <div v-if="!h.plants" class="grove-locked">
      <BiologyIcon name="seed" /><b>Wild plants at 25% forest</b
      ><InfoTooltip
        label="Wild plant unlock help"
        text="Complete Forest succession research and reach 25% forest cover to establish wild seeds. Feeding soil accelerates growth."
      />
    </div>
    <template v-else>
      <small>
        Soil {{ pct(climate.soil) }} · {{ climate.temperature }} °C ·
        {{ climate.pressure.toFixed(1) }} kPa
        <template v-if="ready"> · {{ ready }} ready to pick</template>
      </small>
      <small class="alert" v-if="!powered || !h.nutrients">
        {{ !powered ? 'Restore full power' : 'Feed the grove' }} to prevent plant loss.
      </small>
      <div class="layout">
        <div class="plot">
          <svg
            :viewBox="[-r, -r, r * 2, r * 2].join(' ')"
            tabindex="0"
            role="application"
            aria-label="Planting map. Click or use arrow keys to choose open soil."
            @click="selectPoint"
            @keydown="nudge"
          >
            <circle :r="plan.radius" fill="#284b40" stroke="#7ea58c" stroke-width=".08" />
            <circle
              v-for="k in [1, 2, 3]"
              :key="k"
              :r="(k * plan.radius) / 4"
              stroke-width=".034"
              stroke="#567464"
              fill="none"
            />
            <g fill="#655642">
              <path v-if="!plan.glass" d="M-1.16 -2.92 H1.16 L2.5 3 H-2.5Z" />
              <rect x="-1.14" y="0" width="2.28" :height="plan.radius" />
              <rect
                v-for="p in plan.passages"
                :key="p.angle"
                x="-1.23"
                y="0"
                width="2.46"
                :height="p.depth"
                :transform="'rotate(' + (-p.angle * 180) / Math.PI + ')'"
              />
            </g>
            <circle
              v-for="(f, i) in plan.fixtures"
              :key="'fixture' + i"
              :cx="-f.x"
              :cy="f.z"
              :r="f.radius"
              fill="#66594a"
              stroke="#b29f80"
              stroke-width=".06"
            />
            <g v-if="!plan.glass" fill="#5d593e" stroke="#bf9b61" stroke-width=".06">
              <circle
                v-for="b in plantingBeds"
                :key="b.x + '/' + b.z"
                :cx="-b.x"
                :cy="b.z"
                r=".89"
              />
            </g>
            <g
              v-for="(p, i) in plan.trunks"
              :key="'t' + i"
              :transform="'translate(' + -p.x + ' ' + p.z + ')'"
            >
              <circle r=".62" fill="#162f29" />
              <circle r=".21" fill="#867967" />
            </g>
            <g v-for="p in plants" :key="'p' + p.id">
              <line
                v-if="p.parent && plants.some((q) => q.id === p.parent)"
                :x1="-p.x"
                :y1="p.z"
                :x2="-(plants.find((q) => q.id === p.parent)?.x ?? 0)"
                :y2="plants.find((q) => q.id === p.parent)?.z"
                stroke="#d1e8ad"
                stroke-dasharray=".13 .13"
                stroke-width=".05"
              />
            </g>
            <polygon
              v-if="canopy"
              :points="canopy.points"
              fill="#99e1b4"
              fill-opacity=".22"
              stroke="#bafcd6"
              stroke-width=".065"
              stroke-dasharray=".16 .08"
              pointer-events="none"
            />
            <g
              v-for="p in plants"
              :key="p.id"
              :transform="'translate(' + -p.x + ' ' + p.z + ')'"
              @click.stop="inspect(p.id)"
            >
              <title>
                {{ p.genes.name }} · G{{ p.genes.generation }} · {{ pct(p.growth) }} · Health
                {{ pct(p.health ?? 1) }}{{ ripe(p) ? ' · Ripe' : '' }}
              </title>
              <circle
                r=".55"
                :fill="p.health === 0 ? '#542d24' : (p.health ?? 1) < 0.7 ? '#713e28' : '#0b262a'"
                :stroke="p.id === active ? 'white' : colors[kindOf(p.genes)]"
                :stroke-width="p.id === active ? 0.14 : 0.055"
                :stroke-dasharray="p.growth === 1 ? 'none' : '0.2 0.12'"
              />
              <path
                :d="symbols[kindOf(p.genes)]"
                :stroke="colors[kindOf(p.genes)]"
                :fill="kindOf(p.genes) === 'vine' ? 'none' : colors[kindOf(p.genes)]"
                stroke-width=".085"
                stroke-linejoin="round"
              />
              <circle
                v-if="ripe(p)"
                cx=".38"
                cy="-.38"
                r=".19"
                fill="#ffdb75"
                stroke="#734620"
                stroke-width=".055"
              />
            </g>
            <g
              v-if="mark"
              :transform="'translate(' + -mark.x + ' ' + mark.z + ')'"
              :stroke="issue ? '#ff9875' : '#ecffd2'"
              stroke-width=".08"
            >
              <circle r=".56" fill="none" />
              <path d="M-.4 0 H.4 M0 -.4 V.4" />
            </g>
          </svg>
          <div class="map-caption">
            <span>↑ Entrance</span
            ><span v-if="canopy">{{ canopy.crowded ? 'Adaptive canopy' : 'Canopy preview' }}</span>
          </div>
        </div>
        <div class="controls">
          <div class="grove-mode" aria-label="Grove action">
            <button :aria-pressed="mode === 'inspect'" @click="mode = 'inspect'">
              <WorldBuildIcon name="center" />Inspect
            </button>
            <button
              :aria-pressed="mode === 'plant'"
              @click="
                mode = 'plant';
                active = 0;
              "
            >
              <BiologyIcon name="seed" />Plant
            </button>
          </div>
          <template v-if="mode === 'inspect'">
            <select
              :value="active"
              aria-label="Inspect grove plant"
              @change="inspect(Number(($event.target as HTMLSelectElement).value))"
            >
              <option value="0">Choose a plant…</option>
              <option v-for="p in plants" :key="p.id" :value="p.id">
                #{{ p.id }} · {{ p.genes.name }} · {{ pct(p.growth) }}
              </option>
            </select>
            <div v-if="selected" class="specimen-card">
              <div class="plant-heading">
                <BiologyIcon
                  :name="
                    kindOf(selected.genes) === 'tree'
                      ? 'tree'
                      : kindOf(selected.genes) === 'vine'
                        ? 'vine'
                        : kindOf(selected.genes) === 'mushroom'
                          ? 'mushroom'
                          : 'flower'
                  "
                /><strong>{{ selected.genes.name }}</strong
                ><InfoTooltip
                  label="Plant ancestry"
                  :text="
                    originKinds(selected.genes).join(' × ') +
                    '. Generation ' +
                    selected.genes.generation +
                    '. ' +
                    (selected.source === 'wild'
                      ? 'Wild source.'
                      : selected.parent
                        ? 'Descended from plant #' + selected.parent + '.'
                        : 'Hand planted.')
                  "
                />
              </div>
              <div class="specimen-stats">
                <span
                  >G{{ selected.genes.generation }} ·
                  {{
                    selected.source === 'wild'
                      ? 'Wild'
                      : selected.parent
                        ? 'Parent #' + selected.parent
                        : 'Sown'
                  }}</span
                ><span>{{ pct(selected.growth) }}</span>
              </div>
              <progress :value="selected.growth" max="1" aria-label="Selected plant growth" />
              <PlantVitals :plot="selected" :climate="climate" :disabled="paused" :starved="!h.nutrients" @pick="act({ kind: 'fruit', plantId: selected.id })" />
              <small v-if="ripe(selected)">Pick fruit before harvesting seeds to keep both.</small>
              <div v-if="selected.source !== 'wild'" class="seed-cycle">
                <BiologyIcon name="seed" /><span>{{ selected.offspring }} / 2 offspring</span
                ><progress
                  v-if="selected.offspring < 2 && selected.growth === 1"
                  :value="selected.age"
                  :max="seedTime"
                  aria-label="Offspring seed cycle"
                />
              </div>
              <div class="buttons">
                <button
                  :disabled="paused || selected.growth !== 1 || selected.health === 0"
                  @click="act({ kind: 'collect', plantId: selected.id })"
                >
                  <WorldBuildIcon name="collect" />Harvest ×2</button
                ><button
                  v-if="selected.source !== 'wild'"
                  class="thin"
                  :disabled="paused"
                  :aria-label="confirmClear ? 'Confirm removal, no seeds' : 'Remove plant'"
                  @click="
                    confirmClear
                      ? act({ kind: 'thin', plantId: selected.id })
                      : (confirmClear = true)
                  "
                >
                  <WorldBuildIcon name="remove" />{{ confirmClear ? 'Confirm' : 'Remove' }}</button
                ><InfoTooltip
                  label="Harvest and removal help"
                  text="A mature plant yields two seeds and regrows. Removing a planted specimen frees its space and destroys it without giving seeds. Wild seed sources cannot be removed."
                />
              </div>
            </div>
          </template>
          <template v-else>
            <div class="seed-choice">
              <SeedPicker v-if="hasSeeds" v-model="packet" :disabled="paused" /><span
                v-else
                class="no-seeds"
                ><BiologyIcon name="seed" />No seeds held</span
              ><InfoTooltip
                label="Seed packet help"
                text="Harvest a mature plant or flower bed to collect seeds. Choose a packet from your backpack, then a patch of open soil. The seed stays in your backpack until you confirm planting."
              />
            </div>
            <div class="buttons">
              <button aria-label="Use my position" @click="here">
                <WorldBuildIcon name="pin" />My position</button
              ><button
                :disabled="paused || !packet || !mark || !!issue"
                @click="mark && act({ kind: 'plant', point: mark, stackId: packet })"
              >
                <BiologyIcon name="seed" />Plant<span class="cost"
                  ><BiologyIcon name="nutrients" />{{ sowCost }}</span
                >
              </button>
            </div>
            <div v-if="mark" class="target-state" :class="{ blocked: !!issue }">
              <WorldBuildIcon :name="issue ? 'warning' : 'check'" /><span>{{ targetState }}</span
              ><small>{{ mark.x.toFixed(1) }}, {{ mark.z.toFixed(1) }} m</small
              ><InfoTooltip v-if="issue" label="Planting blocked help" :text="issue" />
            </div>
            <div v-else class="target-state">
              <WorldBuildIcon name="center" /><span>Choose a spot</span>
            </div>
          </template>
          <small v-if="message" role="status">{{ message }}</small>
        </div>
      </div>
      <div class="spread-row">
        <label
          ><input
            type="checkbox"
            :disabled="paused"
            :checked="!h.pauseSeeding"
            @change="act({ kind: 'spread', enabled: !!h.pauseSeeding })"
          />Natural spread</label
        >
        <svg class="spread-diagram" viewBox="0 0 56 28" aria-hidden="true">
          <path d="M8 14h17m0 0 14-8m-14 8 14 8" />
          <circle cx="8" cy="14" r="4" />
          <circle cx="44" cy="6" r="3" />
          <circle cx="44" cy="22" r="3" />
        </svg>
        <span class="spread-status">{{
          h.pauseSeeding ? 'Paused' : plants.length >= driftLimit ? 'Crowded' : 'On'
        }}</span>
        <InfoTooltip
          label="Natural spread help"
          :text="
            'Each sown plant can raise two descendants. Each seedling costs 2 nutrients and requires 75% health with 14 nutrients in reserve. Dotted map lines show parentage. Natural spread stops at ' +
            driftLimit +
            ' plants, leaving ' +
            (floorLimit - driftLimit) +
            ' spaces for hand planting. Generation ' +
            gen +
            '.'
          "
        />
      </div>
    </template>
  </section>
</template>
<style scoped>
.ground {
  display: grid;
  container-type: inline-size;
  gap: 8px;
  min-width: 0;
  padding: 0;
  font: 13px/1.45 system-ui;
  color: #daf4e9;
}
header,
.buttons {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
header b {
  display: flex;
  gap: 10px;
  align-items: center;
  font-size: 13px;
}
.layout,
.controls {
  display: grid;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.plot {
  text-align: center;
  min-width: 0;
}
.plot > svg {
  display: block;
  width: min(100%, 252px);
  margin: auto;
  cursor: crosshair;
  touch-action: manipulation;
  background: radial-gradient(ellipse, #152b2b, #0c2129);
  border: 1px solid #34544f;
  border-radius: 10px;
}
g[transform] {
  cursor: pointer;
}
small,
header span {
  font-size: 12px;
  color: #bad2cb;
}
button,
select {
  min-width: 0;
  cursor: pointer;
  font: inherit;
  border-radius: 6px;
  padding: 7px;
  color: #b6f3da;
  background: #133537;
  border: 1px solid #41655e;
}
button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 44px;
  flex-grow: 1;
}
button:enabled:hover {
  border-color: #aaeec3;
}
select {
  width: 100%;
}
button:disabled {
  cursor: default;
  opacity: 0.5;
}
button.thin,
small.alert {
  color: #f9be9d;
}
label input {
  accent-color: #84dbb4;
}
@container (min-width:540px) {
  .layout {
    grid-template-columns: 1fr 1fr;
    gap: 18px;
  }
}
.grove-locked,
.spread-row,
.seed-cycle,
.map-caption,
.target-state,
.plant-heading,
.specimen-stats,
.cost,
.grove-mode {
  display: flex;
  gap: 7px;
  align-items: center;
  min-width: 0;
}
.grove-locked {
  color: #c2d5b5;
}
.grove-locked b {
  flex: 1;
  font-size: 12px;
}
.grove-mode {
  background: #102a25;
  padding: 3px;
  border: 1px solid #335347;
  border-radius: 7px;
  gap: 3px;
}
.grove-mode button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex: 1;
  min-height: 44px;
  border: 1px solid transparent;
  background: none;
  color: #a9c6b5;
}
.grove-mode button[aria-pressed='true'] {
  background: #2a4a39;
  color: #dcf6d6;
  border-color: #567354;
}
.grove-mode .build-icon,
.grove-mode .biology-icon {
  width: 16px;
  height: 16px;
}
.map-caption {
  font-size: 10px;
  color: #a6bcaa;
  justify-content: space-between;
  height: 30px;
}

.specimen-card {
  display: grid;
  gap: 7px;
  padding: 9px;
  border: 1px solid #3d5f48;
  border-radius: 8px;
  background: #1d372a;
}
.plant-heading > strong {
  flex: 1;
  overflow-wrap: anywhere;
  font-weight: 500;
}
.plant-heading > .biology-icon {
  color: #afd499;
}
.specimen-stats {
  justify-content: space-between;
  font-size: 11px;
  color: #afc5b1;
}
progress {
  width: 100%;
  min-width: 20px;
  accent-color: #9aca8e;
  height: 4px;
  border: 0;
  border-radius: 4px;
  overflow: hidden;
}
.seed-cycle {
  font-size: 11px;
  color: #b3c9b0;
}
.seed-cycle > progress {
  flex: 1;
}
.seed-cycle .biology-icon {
  width: 16px;
  height: 16px;
}
.spread-row {
  border-top: 1px solid #34503f;
  padding-top: 3px;
}
.spread-row > label {
  display: flex;
  gap: 6px;
  align-items: center;
  min-height: 44px;
  font-size: 12px;
  cursor: pointer;
  flex: 1;
}
.spread-diagram {
  width: 49px;
  height: 28px;
  stroke: #8eb97c;
  fill: #345b38;
  stroke-width: 1.4;
}
.spread-status {
  font-size: 11px;
  color: #b4c9b1;
}
.spread-row > label:has(input:not(:checked)) ~ .spread-diagram {
  opacity: 0.35;
}
.target-state {
  font-size: 12px;
  color: #b4d0ad;
  min-height: 30px;
}
.target-state > small {
  margin-left: auto;
  font:
    10px ui-monospace,
    monospace;
}
.target-state .build-icon {
  width: 16px;
  height: 16px;
}
.blocked {
  color: #efbd89;
}
.cost {
  font-size: 11px;
  color: #b2cfaa;
}
.cost > .biology-icon {
  width: 15px;
  height: 15px;
}
button:focus-visible,
select:focus-visible,
svg:focus-visible {
  outline: 2px solid #b4eac0;
  outline-offset: 2px;
}
@container (min-width:540px) {
  .map-caption {
    justify-content: center;
    gap: 12px;
  }
  .plot > svg {
    width: min(100%, 320px);
  }
}
.seed-choice {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.seed-choice > :first-child {
  flex: 1;
  min-width: 0;
}
.seed-choice :deep(.inventory-picker > small) {
  display: none;
}
.no-seeds {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 12px 8px;
  border: 1px dashed #44603f;
  border-radius: 7px;
  color: #b6c9ad;
  font-size: 12px;
}
</style>

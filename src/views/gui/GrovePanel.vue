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
const active = ref(0),
  packet = ref(''),
  mark = ref<Point2>(),
  pending = ref(false),
  message = ref(''),
  confirmClear = ref(false);
const selected = computed(() => plants.value.find((p) => p.id === active.value));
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
  active.value = id;
  mark.value = undefined;
  confirmClear.value = false;
  message.value = '';
}
function target(x: number, z: number) {
  inspect(0);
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
      <b>Grove floor</b><span v-if="h.plants">{{ plants.length }} plants · Gen {{ gen }}</span>
    </header>
    <small v-if="!h.plants"
      >Grow the forest to 25% to establish wild seed sources. Feed soil to accelerate growth.</small
    >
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
          <small v-if="canopy"
            >Canopy estimate ·
            {{ canopy.crowded ? 'Bends toward open space' : 'Room to spread' }}</small
          >
          <small v-else>↑ From the entrance</small>
        </div>
        <div class="controls">
          <select
            :value="active"
            aria-label="Inspect grove plant"
            @change="inspect(Number(($event.target as HTMLSelectElement).value))"
          >
            <option value="0">Select a plant to harvest…</option>
            <option v-for="p in plants" :key="p.id" :value="p.id">
              #{{ p.id }} · {{ p.genes.pioneer ?? kindOf(p.genes) }} · G{{ p.genes.generation }} ·
              {{ pct(p.growth) }}
              {{
                p.health === 0
                  ? '· Withered'
                  : ripe(p)
                    ? '· Ripe'
                    : (p.health ?? 1) < 0.7
                      ? '· Weak'
                      : ''
              }}
            </option>
          </select>
          <template v-if="selected">
            <strong :style="{ color: colors[kindOf(selected.genes)] }">{{
              selected.genes.name
            }}</strong>
            <small
              >{{ selected.genes.pioneer ?? originKinds(selected.genes).join(' × ') }} · Gen
              {{ selected.genes.generation }} ·
              {{
                selected.source === 'wild'
                  ? 'Wild source'
                  : selected.parent
                    ? 'From #' + selected.parent
                    : 'Hand planted'
              }}
              · {{ pct(selected.growth) }}</small
            >
            <PlantVitals
              :plot="selected"
              :climate="climate"
              :disabled="paused"
              :starved="!h.nutrients"
              @pick="act({ kind: 'fruit', plantId: selected.id })"
            />
            <small v-if="ripe(selected)">Pick fruit before harvesting seeds to keep both.</small>
            <small v-if="selected.source !== 'wild' && selected.health !== 0"
              >Offspring {{ selected.offspring }} / 2
              <span v-if="selected.offspring < 2 && selected.growth === 1"
                >· Seed cycle {{ selected.age }} / {{ seedTime }} s</span
              ></small
            >
            <button
              :disabled="paused || selected.growth !== 1 || selected.health === 0"
              @click="act({ kind: 'collect', plantId: selected.id })"
            >
              Harvest 2 seeds
            </button>
            <button
              v-if="selected.source !== 'wild'"
              class="thin"
              :disabled="paused"
              @click="
                confirmClear ? act({ kind: 'thin', plantId: selected.id }) : (confirmClear = true)
              "
            >
              {{ confirmClear ? 'Confirm removal · no seeds' : 'Remove plant' }}
            </button>
          </template>
          <small v-else
            >Tap open soil or use the arrow keys. Dark circles mark trunks. Plant vines within 2 m
            of a tree, post or mature living wall to climb.</small
          >
          <SeedPicker
            v-model="packet"
            @update:model-value="
              (value) => {
                if (value) active = 0;
              }
            "
          />
          <div class="buttons">
            <button @click="here">My position</button>
            <button
              :disabled="paused || !packet || !mark || !!issue"
              @click="mark && act({ kind: 'plant', point: mark, stackId: packet })"
            >
              Plant · {{ sowCost }} nutrients
            </button>
          </div>
          <small v-if="mark"
            >{{ mark.x.toFixed(2) }} / {{ mark.z.toFixed(2) }} m · {{ issue || 'Open soil' }}</small
          >
          <small v-if="message" role="status">{{ message }}</small>
        </div>
      </div>
      <label
        ><input
          type="checkbox"
          :disabled="paused"
          :checked="!h.pauseSeeding"
          @change="act({ kind: 'spread', enabled: !!h.pauseSeeding })"
        />
        Allow natural spread</label
      >
      <small v-if="plants.length >= driftLimit"
        >Crowded · clear a plant for natural dispersal. {{ floorLimit - plants.length }} hand
        planting spaces remain.</small
      >
      <small v-else
        >Plants you sow can raise two descendants each. Each spends 2 nutrients and needs 75% health
        with 14 nutrients in reserve. Dotted lines trace parentage.</small
      >
    </template>
  </section>
</template>
<style scoped>
.ground {
  display: grid;
  container-type: inline-size;
  gap: 9px;
  min-width: 0;
  border-top: 1px solid #3c5e59;
  padding: 12px 0 4px;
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
  font-size: 15px;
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
svg {
  display: block;
  width: min(100%, 320px);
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
  min-height: 36px;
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
</style>

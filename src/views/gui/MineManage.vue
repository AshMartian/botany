<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useProductionStore } from '@/stores/productionStore';
import { useMineStore } from '@/stores/mineStore';
import { useMaterialStore } from '@/stores/materialStore';
import { MINE_HOPPER, MINE_SECTION, mineAtDepth } from '@/models/terrain/MinePath';
import { hopperSize } from '@/models/machines/TerrCLocal';
import ResourceItemIcon from './ResourceItemIcon.vue';
import { mineLiftSurvey } from '@/services/MineNavigation';
import { quarryPlanIssue } from '@/models/terrain/QuarryPlan';
const props = defineProps<{ id: string }>();
const production = useProductionStore(),
  mines = useMineStore(),
  materials = useMaterialStore();
const unit = computed(() => production.data.units[props.id]);
const mine = computed(() => unit.value?.mine),
  plan = computed(() => unit.value?.quarryPlan),
  lift = computed(() => mine.value?.lift);
const quote = computed(() => plan.value?.mine && mineLiftSurvey(plan.value));
const liftDetails=ref<HTMLDetailsElement>();
const deeper = ref(80);
watch(
  () => plan.value?.mine?.depth,
  (depth) => {
    deeper.value = Math.min(120, (depth ?? 60) + (plan.value?.mine?.pattern === 'ramp' ? 4 : 20));
  },
  { immediate: true }
);
const extensionIssue = computed(() =>
  plan.value?.mine
    ? quarryPlanIssue({ ...plan.value, mine: { ...plan.value.mine, depth: deeper.value } })
    : ''
);
function preview(e: Event) {
  mines.previewId = (e.target as HTMLDetailsElement).open && !lift.value ? props.id : '';
}
watch(lift, () => {
  if (lift.value && mines.previewId === props.id) mines.previewId = '';
  else if (!lift.value && liftDetails.value?.open) mines.previewId=props.id;
});
watch(mine, (active) => {
  if (!active && mines.previewId === props.id) mines.previewId = '';
});
onBeforeUnmount(() => {
  if (mines.previewId === props.id) mines.previewId = '';
});
const extraSections = computed(() =>
  Math.max(
    0,
    Math.ceil((deeper.value + (lift.value?.headRise ?? 0)) / 4) -
      Math.ceil(((plan.value?.mine?.depth ?? 0) + (lift.value?.headRise ?? 0)) / 4)
  )
);
const liftIssue = computed(() => (quote.value ? quote.value.issue : ''));
const size = computed(() => (unit.value ? hopperSize(unit.value) : 0));
const busy = computed(() => mines.pending || !production.ready);
const finished = computed(() => mineAtDepth(plan.value, mine.value));
const parts = computed(() =>
  quote.value
    ? Object.entries(quote.value.cost).map(([name, n]) => ({
        name,
        n,
        have: materials.count(name),
      }))
    : []
);
</script>
<template>
  <div v-if="mine && plan?.mine" class="mine-management" data-testid="mine-management">
    <div class="mine-row">
      <b
        >{{ plan.mine.pattern === 'spiral' ? 'Spiral mine' : 'Ramp & cavern' }} ·
        {{ plan.mine.depth }} m</b
      >
      <button
        type="button"
        :disabled="busy || finished"
        data-testid="mine-running"
        @click="mines.setRunning(id, !mine.enabled)"
      >
        {{ finished ? 'Depth reached' : mine.enabled ? 'Pause mine' : 'Resume mine' }}
      </button>
    </div>
    <span
      >Hopper {{ size }}/{{ MINE_HOPPER }} ·
      {{ finished ? 'Extend plan to continue' : mine.enabled ? 'Automatic' : 'Paused' }}</span
    >
    <details>
      <summary>Plan options</summary>
      <template v-if="plan.mine.depth < 120">
        <label
          >New stopping depth
          <input
            type="number"
            :min="plan.mine.depth + 1"
            max="120"
            v-model.number="deeper"
            data-testid="mine-extend-depth"
          />
          m</label
        >
        <p v-if="lift">
          Additional sections · {{ extraSections * 2 }} Iron · {{ extraSections }} Wire
        </p>
        <p v-if="extensionIssue" class="short" role="status">{{ extensionIssue }}</p>
        <button
          type="button"
          data-testid="mine-extend"
          :disabled="busy || !!extensionIssue || deeper <= plan.mine.depth || deeper > 120"
          @click="mines.extend(id, deeper)"
        >
          Extend and resume
        </button>
      </template>
      <p>Retiring keeps the terrain and stock. Return home and remove the lift first.</p>
      <button
        type="button"
        data-testid="mine-retire"
        :disabled="busy || !!unit?.terrC || !!lift"
        @click="mines.retire(id)"
      >
        Retire plan
      </button>
    </details>
    <details v-if="plan.mine.pattern === 'spiral'" ref="liftDetails" @toggle="preview">
      <summary>
        Material lift · {{ lift ? lift.built * MINE_SECTION + ' m built' : 'not installed' }}
      </summary>
      <template v-if="lift">
        <p v-if="lift.status">{{ lift.status }}</p>
        <p>
          {{ lift.sections }} reserved sections ·
          {{ lift.parcels.reduce((n, p) => n + p.amount, 0) }}/16 in transit
        </p>
        <details>
          <summary>Remove lift</summary>
          <p>
            Returns {{ lift.sections * 2 }} Iron and {{ lift.sections }} Wire. Installed parts are
            consumed.
          </p>
          <button
            type="button"
            data-testid="mine-remove-lift"
            :disabled="busy"
            @click="mines.removeLift(id)"
          >
            Remove lift
          </button>
        </details>
      </template>
      <template v-else-if="quote">
        <p v-if="liftIssue" class="short" role="status">{{ liftIssue }}</p>
        <p>
          Prepay {{ quote.sections }} sections and the outlined surface feeder. Extends as digging
          descends.
        </p>
        <div class="parts">
          <span v-for="p in parts" :key="p.name" :class="{ short: p.have < p.n }"
            ><ResourceItemIcon :item="p.name" decorative />{{ p.n }} {{ p.name
            }}<small v-if="p.have < p.n"> · need {{ p.n - p.have }} more</small></span
          >
        </div>
        <button
          type="button"
          data-testid="mine-install-lift"
          :disabled="busy || !!liftIssue || !materials.canFund(quote.cost)"
          @click="mines.installLift(id, quote.sections)"
        >
          Build lift · reserve parts
        </button>
      </template>
    </details>
  </div>
</template>
<style scoped>
input {
  min-height: 44px;
  width: 88px;
  background: #18394c;
  border: 1px solid #688e9f;
  color: #e3f0f7;
  padding: 6px 8px;
  border-radius: 5px;
  font: inherit;
}
label {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.mine-management {
  width: 100%;
  min-width: 0;
  display: grid;
  gap: 8px;
  color: #bcd3dc;
  font-size: 14px;
}
.mine-row,
.parts,
.parts span {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.mine-row {
  justify-content: space-between;
}
b {
  color: #e3f0f7;
}
button,
summary {
  min-height: 44px;
  cursor: pointer;
}
button {
  background: #18394c;
  border: 1px solid #688e9f;
  border-radius: 5px;
  color: #e3f0f7;
  padding: 8px 12px;
  font: inherit;
}
button:disabled {
  opacity: 0.55;
  cursor: default;
}
summary {
  align-content: center;
}
details {
  border-top: 1px solid #385b6d;
  padding-top: 4px;
}
details > * + * {
  margin-top: 8px;
}
p {
  margin: 0;
  max-width: 42ch;
}
.parts img {
  width: 24px;
  height: 24px;
}
.short {
  color: #ffc58d;
}
button:focus-visible,
summary:focus-visible {
  outline: 2px solid #97eeec;
  outline-offset: 2px;
}
</style>

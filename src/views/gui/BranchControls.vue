<script setup lang="ts">
import { conveyorSites,networkSpan } from '@/models/machines/ConveyorNetwork';
import { conveyorRate } from './ConveyorRates';
import WorldManager from '@/models/terrain/WorldManager';
import { computed, ref, watch } from 'vue';
import { useSitePlanStore } from '@/stores/sitePlanStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore, routeIrrigation } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import { previewEnergy } from '@/models/machines/FactoryEnergy';
import { stationName } from '@/models/machines/ConnectionReadout';
import { percentages, type Split } from '@/models/machines/BranchFlow';
import { waterSpans } from '@/models/machines/WaterSpans';
import { transferFlow, productionPower } from '@/models/machines/TransferFlow';
import { gasPipe, gases } from '@/models/machines/PipeMedia';
import type { SiteLine } from '@/models/building/SitePlan';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import InfoTooltip from './InfoTooltip.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
const props = defineProps<{ lines: SiteLine[] }>();
const emit = defineEmits<{ (event: 'rates', values: Record<string, string>): void }>();
const plan = useSitePlanStore(),
  buildings = useBuildingStore(),
  machines = useMachineStore(),
  production = useProductionStore(),
  colony = useColonyStore();
const first = computed(() => props.lines[0]);
const title = computed(() => {
  const l = first.value;
  return gasPipe(l)
    ? gases[l.item].name
    : l.kind === 'belt'
      ? (l.auto ? 'Auto' : getItemDisplayName(l.item))
      : l.kind === 'pipe'
        ? 'Water'
        : 'Power';
});
const pending = ref<Split[]>(),
  error = ref('');
const policy = computed(() => pending.value ?? percentages(props.lines));
const manual = computed(() => props.lines.some((l) => l.split));
const palette = ['#67ecc5', '#ffbd69', '#9ac7ff', '#eba9ff', '#ebf28b'];
const idleStatuses = new Set(['No work queued', 'Inputs supplied', 'Inputs en route', 'Cargo en route', 'Waiting for priority', 'Route busy']);
function adjust(index: number, event: Event) {
  const value = Number((event.target as HTMLInputElement).value);
  pending.value = percentages(
    props.lines.map((l, i) => ({ ...l, split: policy.value[i] })),
    { id: props.lines[index].id, value }
  );
}
async function commit(next?: Split[]) {
  error.value = '';
  if (!(await plan.setSplit(props.lines, next))) error.value = plan.message;
  pending.value = undefined;
}
function priority(i: number, e: Event) {
  pending.value = policy.value.map((s, k) =>
    k === i ? { ...s, priority: Number((e.target as HTMLSelectElement).value) } : s
  );
  void commit(pending.value);
}
const rows = computed(() => {
  const sites = buildings.placedBuildings,
    all = new Map(sites.map((s) => [s.id, s]));
  for (const s of conveyorSites(production.data,WorldManager.getSpatialOrigin())) all.set(s.id,s);
  const draft = new Map(props.lines.map((l, i) => [l.id, policy.value[i]]));
  const lines = pending.value
    ? plan.lines.map((l) => (draft.has(l.id) ? { ...l, split: draft.get(l.id) } : l))
    : plan.lines;
  const data = { ...production.data, lines },
    off = machines.disabledBuildingIds;
  const kind = first.value.kind,
    water = kind === 'pipe' && !gasPipe(first.value);
  const energy = kind === 'wire' && pending.value
    ? previewEnergy(data, sites, off, machines.renewableFactors, machines.growLightTargets)
    : machines.powerDispatch;
  const grid = energy.gridEfficiency;
  const flow = water
    ? waterSpans(
        pending.value ? routeIrrigation(lines, grid, energy?.siteEfficiency) : machines.irrigation
      )
    : undefined;
  const drive =
    water || kind === 'wire'
      ? undefined
      : transferFlow(data, all, productionPower(off, grid, energy), grid, energy).meters;
  return props.lines.map((l, i) => {
    const dest = all.get(l.to),
      meter = drive?.get(l.id);
    const amount = l.paused
      ? 0
      : flow
        ? flow(l.from, l.to)
        : kind === 'wire'
          ? (energy?.wireKw?.get(l.id) ?? 0)
          : conveyorRate(meter?.drive ?? 0, networkSpan(data, l) ? l : undefined);
    const unit = water
      ? ' L/min'
      : kind === 'wire'
        ? ' kW'
        : kind === 'belt'
          ? ' items/min'
          : ' units/min';
    const rate = networkSpan(data, l)
      ? 'Max ' + Math.floor(amount * 100) / 100 + unit
      : (amount < 0 ? '← ' : '') + Number(Math.abs(amount).toFixed(2)) + unit;
    const status = l.paused
      ? 'Paused'
      : off[l.to] || off[l.from]
        ? 'Offline'
        : amount
          ? ''
          : !policy.value[i].weight
            ? 'Closed'
            : (meter?.status ?? 'No draw');
    return {
      id: l.id,
      name: dest ? stationName(dest, colony.data.names) : 'Missing port',
      rate,
      status,
      neutral: idleStatuses.has(status),
      ...policy.value[i],
      color: palette[i % palette.length],
    };
  });
});
watch(
  rows,
  (values) =>
    emit(
      'rates',
      Object.fromEntries(
        values.map((v, i) => [v.id, i + 1 + ' · ' + v.rate.replace(/ (items|units)\//, '/')])
      )
    ),
  { immediate: true }
);
</script>
<template>
  <section class="splitter" :aria-label="title + ' split'" data-testid="branch-controls">
    <header>
      <strong><WorldBuildIcon :name="first.kind" /> {{ title }} split</strong>
      <small>{{ pending ? 'Preview' : manual ? 'Custom' : 'Auto' }}</small>
      <InfoTooltip
        label="How to split"
        :text="
          'Drag a slider to set its share. First is served before Normal, then Last. At equal priority, Auto feeds queued work, stock targets, then overflow. Peers share by percentage. Unused capacity goes to open branches. Set 0% to close an outlet.' +
          (first.kind === 'belt'
            ? ' Custom splits share one feed at the fastest available belt speed. Max is the span limit. Other belts and demand can slow delivery.'
            : '')
        "
      />
    </header>
    <div class="strip" aria-hidden="true">
      <i v-for="r in rows" :key="r.id" :style="{ width: r.weight + '%', background: r.color }" />
    </div>
    <div
      v-for="(r, i) in rows"
      :key="r.id"
      :style="{ '--tint': r.color }"
      class="leg"
      :data-outlet="r.id"
    >
      <div class="target">
        <b>{{ i + 1 }}</b
        ><span>{{ r.name }}</span
        ><output :class="{ stopped: !!r.status, neutral: r.neutral }">{{ r.status || r.rate }}</output>
      </div>
      <div class="tune">
        <input
          type="range"
          min="0"
          max="100"
          step="1"
          :aria-label="'Share ' + (i + 1) + ' ' + r.name"
          :value="r.weight"
          :disabled="plan.pending || rows.length < 2"
          @input="adjust(i, $event)"
          @change="pending && commit(pending)"
          @pointercancel="pending = undefined"
        />
        <b>{{ r.weight }}%</b>
        <select
          :value="r.priority"
          :aria-label="'Priority ' + (i + 1) + ' ' + r.name"
          :disabled="plan.pending"
          @change="priority(i, $event)"
        >
          <option value="2">First</option>
          <option value="1">Normal</option>
          <option value="0">Last</option>
        </select>
      </div>
    </div>
    <div class="actions">
      <button
        :disabled="plan.pending"
        aria-label="Split equally"
        title="Split equally"
        @click="commit(percentages(lines.map((l) => ({ ...l, split: undefined }))))"
      >
        <WorldBuildIcon name="flow" />Equal
      </button>
      <button
        :disabled="plan.pending || !manual"
        aria-label="Restore auto"
        title="Restore automatic flow"
        @click="commit()"
      >
        <WorldBuildIcon name="reset" />Auto
      </button>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
  </section>
</template>
<style scoped>
.splitter {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr));
  min-width: 0;
  gap: 8px;
  padding: 12px;
  background: #0b2130;
  border: 1px solid #385668;
  border-radius: 10px;
  font-size: 14px;
}
header,
.target,
.tune,
.strip,
.actions,
header strong {
  display: flex;
  align-items: center;
  gap: 8px;
}
header {
  justify-content: space-between;
  gap: 4px;
}
header strong {
  margin-right: auto;
  font-size: 16px;
}
header :deep(svg) {
  width: 18px;
  height: 18px;
}
.strip {
  height: 7px;
  gap: 0;
  border-radius: 4px;
  overflow: hidden;
}
.strip i {
  height: 100%;
}
.target span {
  flex: 1;
  overflow-wrap: anywhere;
}
.leg b,
output {
  font-variant-numeric: tabular-nums;
  color: var(--tint);
  font-weight: bold;
}
.target b {
  border: 1px solid;
  border-radius: 5px;
  min-width: 20px;
  text-align: center;
}
.tune {
  gap: 4px;
}
.tune b {
  min-width: 40px;
  text-align: right;
}
.splitter .tune input {
  flex: 1;
  width: 0;
  min-width: 0;
  height: 44px;
  margin: 0;
  padding: 0;
  cursor: pointer;
  accent-color: var(--tint);
  touch-action: pan-y;
}
.splitter .tune select {
  width: 94px;
  padding-inline: 6px;
  height: 44px;
}
.splitter p,
small {
  color: #bcd5e3;
  margin: 0;
  font-size: 13px;
  line-height: 1.35;
}
.target output.stopped,
[role='alert'] {
  color: #ffca85;
}
.target output {
  max-width: 60%;
  text-align: right;
  overflow-wrap: anywhere;
}
.target output.stopped.neutral {
  color: #bcd5e3;
}
.actions button {
  flex: 0 0 auto;
  min-width: 88px;
  white-space: normal;
}
@media (pointer: coarse), (max-width: 820px) {
  .splitter {
    padding: 5px 10px;
    gap: 4px;
  }
}
.splitter > :not(.leg) {
  grid-column: 1 / -1;
}
</style>

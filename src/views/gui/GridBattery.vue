<script setup lang="ts">
import { computed, ref } from 'vue';
import { POWERPACK, powerpackModules } from '@/models/machines/Powerpack';
import { GRID_BATTERY as bank } from '@/models/machines/FactoryEnergy';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
import { useMaterialQuote } from './useMaterialQuote';
import ResidentFabCost from './ResidentFabCost.vue';
import GridOutlook from './GridOutlook.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{ id: string; stack?: boolean }>();
const production = useProductionStore();
const machines = useMachineStore();
const cost = computed(() => (props.stack ? POWERPACK.cost : bank.cost));
const { rows } = useMaterialQuote(() => cost.value);
const unit = computed(() => production.data.units[props.id]);
const count = computed(() => powerpackModules(unit.value));
const capacity = computed(() =>
  props.stack ? count.value * POWERPACK.capacityKwh : bank.capacityKwh
);
const rate = computed(() => (props.stack ? count.value * POWERPACK.rateKw : bank.rateKw));
const charge = computed(() =>
  props.stack ? (unit.value?.reserveKwh ?? 0) : unit.value?.reserveKwh
);
const full = computed(() => props.stack && count.value >= POWERPACK.maxModules);
const pending = ref(false);
const error = ref('');
async function install() {
  if (pending.value) return;
  pending.value = true;
  error.value = '';
  try {
    const ok = props.stack
      ? await production.addPowerpackModule(props.id)
      : await production.installBattery(props.id);
    if (!ok) error.value = production.message;
  } finally {
    pending.value = false;
  }
}
const flow = computed(() => {
  if (!machines.isMachineEnabled(props.id)) return 'Standby';
  const kw = machines.powerDispatch?.batteryKw?.get(props.id) ?? 0;
  if (Math.abs(kw) > 0.0001)
    return (kw > 0 ? 'Supplying ' : 'Charging · ') + +Math.abs(kw).toFixed(2) + ' kW';
  if (!charge.value) return 'Waiting for spare power';
  return charge.value >= capacity.value - 1e-8 ? 'Full' : 'Ready';
});
</script>
<template>
  <section class="bank" aria-label="Grid battery" data-testid="grid-battery">
    <header>
      <h3 tabindex="-1">
        <WorldBuildIcon name="battery" />
        {{ stack ? count + ' / ' + POWERPACK.maxModules + ' modules' : 'Grid battery' }}
      </h3>
      <span v-if="charge === undefined">{{ bank.capacityKwh }} kWh · {{ bank.rateKw }} kW</span>
      <span v-else>{{ flow }}</span>
    </header>
    <template v-if="charge !== undefined">
      <progress aria-label="Stored energy" :max="capacity" :value="charge" />
      <header>
        <span v-if="stack">{{ charge.toFixed(3) }} / {{ capacity }} kWh</span>
        <span v-else>{{ Math.round(charge * 1000) }} / {{ capacity * 1000 }} Wh</span>
        <span>{{ rate }} kW max</span>
      </header>
    </template>
    <GridOutlook v-if="charge !== undefined && machines.isMachineEnabled(id)" :site-id="id" />
    <template v-if="!full && (stack || charge === undefined)">
      <span v-if="!stack">Store spare power to cover grid shortages.</span>
      <ResidentFabCost named :cost="cost" />
      <small v-if="rows.some((r) => r.id === 'lithium' && r.missing)"
        >No water? Refine 10 Aluminium batches at one Refinery for 1 Lithium. Take it from the
        buffer.</small
      >
      <button
        type="button"
        :data-testid="stack ? 'stack-module' : undefined"
        :disabled="!production.ready || pending || rows.some((r) => r.missing)"
        @click="install"
      >
        <WorldBuildIcon name="build" />{{
          pending
            ? 'Installing…'
            : stack
              ? 'Stack module · +' + POWERPACK.capacityKwh + ' kWh'
              : 'Install battery'
        }}
      </button>
      <span v-if="error" role="alert">{{ error }}</span>
    </template>
  </section>
</template>
<style scoped>
.bank {
  display: grid;
  gap: 8px;
  padding: 10px;
  background: #102735;
  border: 1px solid #345361;
  border-radius: 8px;
}
header,
h3,
button {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
h3 {
  margin: 0;
  font-size: inherit;
}
header {
  justify-content: space-between;
}
h3,
header span {
  color: #92f3e0;
}
progress {
  width: 100%;
  height: 12px;
  accent-color: #72edcb;
}
button {
  justify-self: end;
  padding: 6px 12px;
  min-height: 44px;
  justify-content: center;
  font: inherit;
  color: #102331;
  background: #89e3e7;
  border: 0;
  border-radius: 6px;
  cursor: pointer;
}
button:disabled {
  opacity: 0.65;
  cursor: default;
}
small {
  font-size: 0.9em;
  color: #ffd495;
}
</style>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { GRID_BATTERY as bank } from '@/models/machines/FactoryEnergy';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
import { useMaterialQuote } from './useMaterialQuote';
import ResidentFabCost from './ResidentFabCost.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{ id: string }>();
const production = useProductionStore();
const machines = useMachineStore();
const { rows } = useMaterialQuote(() => bank.cost);
const charge = computed(() => production.data.units[props.id]?.reserveKwh);
const pending = ref(false);
const error = ref('');
async function install() {
  if (pending.value) return;
  pending.value = true;
  error.value = '';
  try {
    if (!(await production.installBattery(props.id))) error.value = production.message;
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
  return charge.value >= bank.capacityKwh - 1e-8 ? 'Full' : 'Ready';
});
</script>
<template>
  <section class="bank" aria-label="Grid battery" data-testid="grid-battery">
    <header>
      <strong><WorldBuildIcon name="battery" /> Grid battery</strong>
      <span v-if="charge === undefined">{{ bank.capacityKwh }} kWh · {{ bank.rateKw }} kW</span>
      <span v-else>{{ flow }}</span>
    </header>
    <template v-if="charge === undefined">
      <span>Store spare power to cover grid shortages.</span>
      <ResidentFabCost named :cost="bank.cost" />
      <small v-if="rows.some((r) => r.id === 'lithium' && r.missing)"
        >Refinery → Lithium · collect into your pack or Storage.</small
      >
      <button
        type="button"
        :disabled="!production.ready || pending || rows.some((r) => r.missing)"
        @click="install"
      >
        <WorldBuildIcon name="build" />{{ pending ? 'Installing…' : 'Install battery' }}
      </button>
      <span v-if="error" role="alert">{{ error }}</span>
    </template>
    <template v-else>
      <progress aria-label="Stored energy" :max="bank.capacityKwh" :value="charge" />
      <header>
        <span>{{ Math.round(charge * 1000) }} / {{ bank.capacityKwh * 1000 }} Wh</span>
        <span>{{ bank.rateKw }} kW max</span>
      </header>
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
strong,
button {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
header {
  justify-content: space-between;
}
strong,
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

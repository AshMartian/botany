<script setup lang="ts">
import { computed } from 'vue';
import { emissionReadout } from '@/models/machines/EmissionLedger';
import { atmosphericProcess } from '@/models/machines/AtmosphericProcessing';
import { bufferCapacity, usedCapacity } from '@/models/machines/Production';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
import ResourceItemIcon from './ResourceItemIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = withDefaults(defineProps<{ id: string; blueprintId: string; controls?: boolean }>(), {
  controls: true,
});
const production = useProductionStore(),
  machines = useMachineStore();
const process = computed(() => atmosphericProcess(props.blueprintId));
const unit = computed(() => production.data.units[props.id]);
const enabled = computed(() => machines.isMachineEnabled(props.id));
const status = computed(() =>
  !production.ready
    ? 'Loading saved process…'
    : !enabled.value
      ? 'Paused · progress and stock retained'
      : unit.value?.status || 'Preparing process'
);
const progress = computed(() =>
  Math.min(process.value?.seconds ?? 0, Math.max(0, unit.value?.progress ?? 0))
);
const emissions = computed(() => emissionReadout(production.data, props.id));
const ledger = computed(() => unit.value?.atmosphere);
const relevantStock = computed(() => [
  ...new Set([
    ...Object.keys(process.value?.inputs ?? {}),
    ...Object.keys(process.value?.outputs ?? {}),
  ]),
]);
</script>
<template>
  <section
    v-if="process"
    class="atmospheric"
    data-testid="atmospheric-panel"
    :aria-label="process.name"
  >
    <header>
      <h3>{{ process.name }}</h3>
      <span>{{ process.powerKw }} kW · {{ process.seconds }} powered seconds / cycle</span>
    </header>
    <p class="process-status" role="status">{{ status }}</p>
    <div class="process-flow" aria-label="Process per cycle">
      <div class="process-stage">
        <strong>Inputs</strong>
        <span class="resource"
          ><span class="air-symbol" aria-hidden="true">CO₂</span>{{ process.co2 }} CO₂ from
          air</span
        >
        <span v-for="(quantity, item) in process.inputs" :key="item" class="resource">
          <ResourceItemIcon :item="String(item)" decorative />
          {{ quantity }} {{ getItemDisplayName(String(item))
          }}{{ item === 'water' ? ' · net use' : '' }}
        </span>
        <span class="resource"><WorldBuildIcon name="power" />Electricity</span>
      </div>
      <span class="flow-arrow" aria-hidden="true">→</span>
      <div class="process-stage">
        <strong>Stored outputs</strong>
        <span v-for="(quantity, item) in process.outputs" :key="item" class="resource">
          <ResourceItemIcon :item="String(item)" decorative />{{ quantity }}
          {{ getItemDisplayName(String(item)) }}
        </span>
      </div>
    </div>
    <p>{{ process.description }}</p>
    <p v-if="process.recycledWater" data-testid="atmospheric-water-balance">
      {{ process.inputs.water }} L water consumed net per cycle. {{ process.recycledWater }} L is
      recycled internally; it stays inside the process and is not extra water to collect.
    </p>
    <p v-if="process.coVented">
      {{ process.coVented }} CO vented per cycle; vented gas is not stored oxygen.
    </p>
    <div class="cycle-label">
      <span>Powered cycle</span><span>{{ progress.toFixed(1) }} / {{ process.seconds }} s</span>
    </div>
    <progress :max="process.seconds" :value="progress" aria-label="Atmospheric process progress" />
    <p v-if="Object.keys(process.outputs).length > 1" class="headroom">
      Both outputs must fit together in the shared buffer. Collect or route both methane and oxygen
      if work stops at full output.
    </p>
    <div class="buffer-label">
      Shared buffer · {{ usedCapacity(unit) }} / {{ bufferCapacity(blueprintId) }}
    </div>
    <ul class="current-stock" aria-label="Current process stock">
      <li v-for="item in relevantStock" :key="item">
        <ResourceItemIcon :item="item" decorative />
        <span>{{ getItemDisplayName(item) }}</span
        ><strong>{{ unit?.stock[item] ?? 0 }}</strong>
      </li>
    </ul>
    <button
      v-if="controls"
      type="button"
      :disabled="!production.ready"
      @click="machines.toggleMachineEnabled(id)"
    >
      <WorldBuildIcon :name="!machines.manuallyDisabled[id] ? 'pause' : 'play'" />{{
        !machines.manuallyDisabled[id] ? 'Pause process' : 'Resume process'
      }}
    </button>
    <p class="transfer-help">
      <template v-if="process.inputs.water"
        >Load Water canisters using Move items, a conveyor or Terr-D. Utility tank water is
        separate.</template
      >
      Collect gases from the item buffer or route them through gas pipes.
    </p>
    <small>Gas counts are normalized canister units; Water counts are litres.</small>
    <details>
      <summary>Process ledger · {{ ledger?.cycles ?? 0 }} completed cycles</summary>
      <dl>
        <div>
          <dt>Atmospheric CO₂ captured</dt>
          <dd>{{ ledger?.co2Captured ?? 0 }}</dd>
        </div>
        <div v-if="process.coVented">
          <dt>CO vented</dt>
          <dd>{{ ledger?.coVented ?? 0 }}</dd>
        </div>
        <div v-if="process.recycledWater">
          <dt>Net water consumed</dt>
          <dd>{{ ledger?.waterConsumed ?? 0 }} L</dd>
        </div>
        <div v-if="process.recycledWater">
          <dt>Water recycled internally</dt>
          <dd>{{ ledger?.waterRecycled ?? 0 }} L</dd>
        </div>
        <div>
          <dt title="Base power × productive cycle time; excludes standby and grid distribution.">Nominal process energy</dt>
          <dd>{{ (ledger?.workKwh ?? 0).toFixed(3) }} kWh</dd>
        </div>
      </dl>
    </details>
    <details data-testid="atmospheric-budget">
      <summary>Atmospheric budget · this save</summary>
      <p>
        Gross process counts in normalized batch units, not tonnes or atmospheric concentration. CO
        exhaust is reported separately from CO₂ capture.
      </p>
      <dl>
        <div>
          <dt>Local gross CO₂ captured</dt>
          <dd>{{ emissions.local.co2Captured }}</dd>
        </div>
        <div>
          <dt>Local CO vented</dt>
          <dd>{{ emissions.local.coVented }}</dd>
        </div>
        <div>
          <dt>Global gross CO₂ captured</dt>
          <dd>{{ emissions.global.co2Captured }}</dd>
        </div>
        <div>
          <dt>Global CO vented</dt>
          <dd>{{ emissions.global.coVented }}</dd>
        </div>
      </dl>
    </details>
    <p data-testid="temperature-effect">
      Temperature effect: {{ emissions.temperatureEffect.toLowerCase() }}.
    </p>
  </section>
</template>
<style scoped>
.atmospheric {
  display: grid;
  gap: 10px;
  min-width: 0;
  padding: 12px;
  border: 1px solid #456b7b;
  border-radius: 10px;
  background: #102a36;
  color: #e0eff6;
  font:
    13px/1.45 system-ui,
    sans-serif;
  overflow-wrap: anywhere;
}
.atmospheric header,
.cycle-label {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  justify-content: space-between;
}
.atmospheric h3 {
  font-size: 15px;
  margin: 0;
}
.atmospheric p {
  margin: 0;
}
.process-status {
  color: #b8e7f5;
  font-weight: 600;
}
.process-flow {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  gap: 8px;
  align-items: center;
}
.process-stage {
  display: grid;
  gap: 6px;
  min-width: 0;
  align-content: start;
}
.resource {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.resource :deep(img),
.current-stock :deep(img) {
  width: 28px;
  height: 28px;
}
.resource :deep(svg),
.atmospheric button :deep(svg) {
  width: 20px;
  height: 20px;
  flex: none;
}
.air-symbol {
  min-width: 28px;
  color: #bce5ee;
  font-size: 12px;
}
.atmospheric progress {
  width: 100%;
  height: 8px;
  accent-color: #80d5cd;
}
.headroom,
.transfer-help {
  color: #bed1da;
}
.buffer-label {
  font-weight: 600;
}
.current-stock {
  display: grid;
  gap: 5px;
  list-style: none;
  padding: 0;
  margin: 0;
}
.current-stock li {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr) auto;
  align-items: center;
  gap: 7px;
}
.atmospheric button,
.atmospheric summary {
  min-height: 44px;
  min-width: 44px;
  box-sizing: border-box;
  cursor: pointer;
}
.atmospheric button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 8px;
  border: 1px solid #6596a6;
  border-radius: 7px;
  color: inherit;
  background: #204558;
  font: inherit;
}
.atmospheric button:disabled {
  opacity: 0.5;
  cursor: default;
}
.atmospheric button:focus-visible,
.atmospheric summary:focus-visible {
  outline: 2px solid #9aefdf;
  outline-offset: 2px;
}
.atmospheric summary {
  padding: 10px 0;
}
.atmospheric dl {
  display: grid;
  gap: 6px;
  margin: 0;
}
.atmospheric dl div {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
.atmospheric dd {
  margin: 0;
  flex: none;
}
@media (max-width: 360px) {
  .process-flow {
    grid-template-columns: minmax(0, 1fr);
  }
  .flow-arrow {
    transform: rotate(90deg);
    justify-self: center;
  }
}
</style>

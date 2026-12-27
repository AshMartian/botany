<template>
  <MachineJobPanel v-if="site" class="trade" data-testid="trade-panel">
    <h3>Funded orbital trade</h3>
    <p>
      Each {{ colony.flightTime }}-second powered flight reserves its exports before launch. Repeats
      need fresh goods; starter aid is separate.
    </p>
    <div v-if="job" class="trade-job-state" data-testid="trade-job-state">
      <p class="trade-job-status" data-testid="trade-job-status">
        <span role="status">{{ job.status }} · {{ job.completed }} manifests delivered</span>
        <span v-if="job.phase === 'flying'" role="timer">
          ·
          {{
            Math.ceil(((TRADE_SECONDS - job.elapsed) * colony.flightTime) / TRADE_SECONDS - 1e-8)
          }}
          s of powered flight left
        </span>
      </p>
      <progress
        aria-label="Orbital trade flight progress"
        :value="job.elapsed"
        :max="TRADE_SECONDS"
      />
      <p class="trade-cargo" role="status">
        <template v-if="job.escrow">
          {{ job.escrow.kind === 'export' ? 'Reserved exports' : 'Held imports' }}:
          {{
            Object.entries(job.escrow.stock)
              .map(([id, q]) => `${q} ${productionItem(id).name}`)
              .join(' · ')
          }}
        </template>
        <template v-else>No cargo reserved · new flights require funded exports.</template>
      </p>
      <div class="trade-actions">
        <button :disabled="production.busy" @click="production.pauseTrade(site.id)">
          {{ job.enabled ? 'Pause' : 'Resume' }} trade
        </button>
        <button
          :disabled="production.busy || !job.escrow"
          @click="production.recoverTrade(site.id)"
        >
          {{
            !job.escrow
              ? 'No cargo to recover'
              : job.escrow.kind === 'export'
                ? 'Cancel and recover exports'
                : 'Collect held imports'
          }}
        </button>
      </div>
    </div>
    <form @submit.prevent="production.configureTrade(site.id, offer, source, destination, repeat)">
      <label
        >Barter offer<select v-model="offer">
          <option v-for="o in TRADE_OFFERS" :key="o.id" :value="o.id">{{ o.name }}</option>
        </select></label
      >
      <label
        >Export Storage Zone<select v-model="source">
          <option value="">Choose source</option>
          <option v-for="s in zones" :key="s.id" :value="s.id">
            {{ zoneName(s.id) }}
          </option>
        </select></label
      >
      <label
        >Import Storage Zone<select v-model="destination">
          <option value="">Choose destination</option>
          <option v-for="s in zones" :key="s.id" :value="s.id">
            {{ zoneName(s.id) }}
          </option>
        </select></label
      >
      <label><input v-model="repeat" type="checkbox" />Repeat while exports are available</label>
      <p class="trade-summary" data-testid="trade-offer-summary" role="status">
        <strong>Per flight: {{ selectedOffer?.name }}</strong>
        <span>From {{ zoneName(source) }} → {{ zoneName(destination) }}</span>
      </p>
      <button :disabled="production.busy || !!job?.escrow || !production.ready">
        Save paid trade
      </button>
    </form>
    <p v-if="production.message" role="status">{{ production.message }}</p>
  </MachineJobPanel>
</template>
<script setup lang="ts">
import MachineJobPanel from './MachineJobPanel.vue';
import { computed, ref, watch } from 'vue';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import { localStorageSites } from '@/models/machines/MaterialAccess';
import { worldPosition } from '@/models/machines/Spatial';
import WorldManager from '@/models/terrain/WorldManager';
import { TRADE_OFFERS, TRADE_SECONDS } from '@/models/machines/Trade';
import { productionItem } from '@/models/machines/Production';
const production = useProductionStore(),
  machines = useMachineStore(),
  buildings = useBuildingStore(),
  colony = useColonyStore(),
  offer = ref('silicon'),
  source = ref(''),
  destination = ref(''),
  repeat = ref(false);
const site = computed(() =>
  buildings.placedBuildings.find(
    (s) => s.id === machines.activeBuildingId && s.blueprintId === 'landing_pad_01'
  )
);
const selectedOffer = computed(() => TRADE_OFFERS.find((o) => o.id === offer.value));
function zoneName(id: string) {
  if (!id) return 'choose a Storage Zone';
  if (colony.data.names[id]) return colony.data.names[id];
  const zone = buildings.placedBuildings.find((s) => s.id === id);
  return zone
    ? `Storage Zone at ${Math.round(zone.position.x)}, ${Math.round(zone.position.z)}`
    : 'unavailable Storage Zone';
}
const job = computed(() => (site.value ? production.data.trades?.[site.value.id] : undefined));
const zones = computed(() =>
  site.value
    ? localStorageSites(
        buildings.placedBuildings,
        worldPosition(site.value, WorldManager.getGlobalPlayerPosition()),
        WorldManager.getGlobalPlayerPosition()
      )
    : []
);
watch(
  () => site.value?.id,
  () => {
    const o = job.value;
    offer.value = o?.offerId ?? 'silicon';
    source.value = o?.sourceId ?? '';
    destination.value = o?.destinationId ?? '';
    repeat.value = o?.repeat ?? false;
  },
  { immediate: true }
);
</script>
<style scoped>
.trade {
  padding: 16px;
  border: 1px solid #365869;
  border-radius: 10px;
  background: #102331;
  color: #d5e8f0;
}
.trade-job-state {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.trade-job-status,
.trade-cargo {
  min-height: 3em;
}
.trade-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.trade-actions button {
  width: 100%;
  margin: 0;
}
@media (max-width: 600px) {
  .trade-job-status {
    min-height: 4.5em;
  }
  .trade-actions button {
    min-height: 96px;
  }
}
form {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
label {
  display: flex;
  flex-direction: column;
  max-width: 100%;
}
select {
  max-width: 100%;
  min-width: 0;
}
button {
  padding: 8px;
  margin: 4px;
  max-width: 100%;
  white-space: normal;
}
p {
  overflow-wrap: anywhere;
}
.trade-summary {
  flex: 1 1 100%;
  display: grid;
  gap: 6px;
  padding: 10px;
  border-left: 3px solid #6bc6ce;
  background: #152c39;
}
</style>

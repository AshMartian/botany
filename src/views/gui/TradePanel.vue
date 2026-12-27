<template>
  <MachineJobPanel v-if="site" class="trade" data-testid="trade-panel" :aria-busy="busyHere">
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
          <span class="manifest-resources"
            ><span v-for="(quantity, id) in job.escrow.stock" :key="id"
              ><ResourceItemIcon :item="String(id)" decorative />{{ quantity }}
              {{ productionItem(String(id)).name }}</span
            ></span
          >
        </template>
        <template v-else>No cargo reserved · new flights require funded exports.</template>
      </p>
      <div class="trade-actions">
        <button type="button" :disabled="busyHere || !production.ready" @click="pause">
          <WorldBuildIcon :name="job.enabled ? 'pause' : 'play'" /><span>{{
            pendingAction === 'pause' ? 'Saving…' : job.enabled ? 'Pause trade' : 'Resume trade'
          }}</span>
        </button>
        <button
          type="button"
          :disabled="busyHere || !production.ready || !job.escrow"
          @click="recover"
        >
          <WorldBuildIcon :name="job.escrow?.kind === 'export' ? 'undo' : 'collect'" /><span
            >{{
              pendingAction === 'recover'
                ? 'Recovering cargo…'
                : !job.escrow
                  ? 'No cargo to recover'
                  : job.escrow.kind === 'export'
                    ? 'Cancel and recover exports'
                    : 'Collect held imports'
            }}
          </span>
        </button>
      </div>
    </div>
    <form @submit.prevent="saveTrade">
      <IconSelect
        v-model="offer"
        label="Barter offer"
        :options="offerOptions"
        :disabled="busyHere || !production.ready"
      />
      <IconSelect
        v-model="source"
        label="Export Storage Zone"
        :options="sourceOptions"
        placeholder="Choose source"
        :disabled="busyHere || !production.ready"
      />
      <IconSelect
        v-model="destination"
        label="Import Storage Zone"
        :options="destinationOptions"
        placeholder="Choose destination"
        :disabled="busyHere || !production.ready"
      />
      <label
        ><input v-model="repeat" type="checkbox" :disabled="busyHere || !production.ready" />Repeat
        while exports are available</label
      >
      <p class="trade-range">
        Source and destination Storage Zones must be within 80 m of this pad.
      </p>
      <p class="trade-summary" data-testid="trade-offer-summary" role="status">
        <strong>Per flight: {{ selectedOffer?.name }}</strong>
        <span>From {{ zoneName(source) }} → {{ zoneName(destination) }}</span>
      </p>
      <button
        type="submit"
        :disabled="busyHere || !!job?.escrow || !production.ready || !selectionValid"
      >
        <WorldBuildIcon name="save" />{{
          pendingAction === 'save' ? 'Saving paid trade…' : 'Save paid trade'
        }}
      </button>
    </form>
    <p v-if="feedback || production.message" role="status" aria-live="polite">
      {{ feedback || production.message }}
    </p>
  </MachineJobPanel>
</template>
<script setup lang="ts">
import MachineJobPanel from './MachineJobPanel.vue';
import IconSelect, { type IconSelectOption } from './IconSelect.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import { computed, ref, watch } from 'vue';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import { worldPosition } from '@/models/machines/Spatial';
import WorldManager from '@/models/terrain/WorldManager';
import { TRADE_OFFERS, TRADE_SECONDS } from '@/models/machines/Trade';
import { productionItem, bufferCapacity, stockSize } from '@/models/machines/Production';
const production = useProductionStore(),
  machines = useMachineStore(),
  buildings = useBuildingStore(),
  colony = useColonyStore(),
  offer = ref('silicon'),
  source = ref(''),
  destination = ref(''),
  repeat = ref(false);
const pendingAction = ref<'' | 'save' | 'pause' | 'recover'>(''),
  feedback = ref('');
const busyHere = computed(() => pendingAction.value !== '');
const offerOptions = computed<IconSelectOption[]>(() =>
  TRADE_OFFERS.map((o) => ({ value: o.id, label: o.name, item: o.id }))
);
const props = defineProps<{ siteId?: string }>();
const site = computed(() =>
  buildings.placedBuildings.find(
    (s) => s.id === (props.siteId ?? machines.activeBuildingId) && s.blueprintId === 'landing_pad_01'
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
const zones = computed(() => {
  if (!site.value) return [];
  // Match configureTrade's pad-local80m rule; construction supply remains300m.
  const origin = WorldManager.getGlobalPlayerPosition(),
    pad = worldPosition(site.value, origin);
  return buildings.placedBuildings
    .filter((zone) => {
      if (zone.blueprintId !== 'storage_depot_01') return false;
      const point = worldPosition(zone, origin);
      return Math.hypot(point.x - pad.x, point.z - pad.z) <= 80;
    })
    .sort((a, b) => a.id.localeCompare(b.id));
});
const selectionValid = computed(
  () =>
    zones.value.some((zone) => zone.id === source.value) &&
    zones.value.some((zone) => zone.id === destination.value)
);
function zoneOptions(selected: string, direction: 'export' | 'import'): IconSelectOption[] {
  return [
    {
      value: '',
      label: direction === 'export' ? 'Choose source' : 'Choose destination',
      icon: 'cargo',
    },
    ...(selected && !zones.value.some((zone) => zone.id === selected)
      ? [
          {
            value: selected,
            label: zoneName(selected),
            description: 'Saved zone unavailable or beyond 80 m of this pad',
            icon: 'warning' as const,
            disabled: true,
          },
        ]
      : []),
    ...zones.value.map((zone) => {
      const stock = production.data.units[zone.id]?.stock ?? {};
      const exports = Object.keys(selectedOffer.value?.inputs ?? {})
        .map((id) => `${stock[id] ?? 0} ${productionItem(id).name}`)
        .join(' · ');
      return {
        value: zone.id,
        label: zoneName(zone.id),
        icon: 'cargo' as const,
        description:
          direction === 'export'
            ? exports
            : `${Math.max(0, bufferCapacity('storage_depot_01') - stockSize(stock))} free slots`,
      };
    }),
  ];
}
const sourceOptions = computed(() => zoneOptions(source.value, 'export'));
const destinationOptions = computed(() => zoneOptions(destination.value, 'import'));
async function act(
  kind: 'save' | 'pause' | 'recover',
  operation: (id: string) => Promise<boolean>
) {
  if (!site.value || busyHere.value || !production.ready) return;
  const id = site.value.id;
  pendingAction.value = kind;
  feedback.value = '';
  try {
    const ok = await operation(id);
    if (site.value?.id === id)
      feedback.value =
        production.message || (ok ? 'Trade action saved.' : 'Trade action could not be saved.');
  } catch (error) {
    if (site.value?.id === id)
      feedback.value =
        error instanceof Error
          ? error.message
          : 'Trade action could not be confirmed. Review cargo before retrying.';
  } finally {
    pendingAction.value = '';
  }
}
function saveTrade() {
  if (job.value?.escrow) return;
  if (!selectionValid.value) {
    feedback.value = 'Choose source and destination Storage Zones within 80 m of this pad.';
    return;
  }
  return act('save', (id) =>
    production.configureTrade(id, offer.value, source.value, destination.value, repeat.value)
  );
}
function pause() {
  return act('pause', (id) => production.pauseTrade(id));
}
function recover() {
  if (!job.value?.escrow) return;
  return act('recover', (id) => production.recoverTrade(id));
}
watch(
  () => site.value?.id,
  () => {
    feedback.value = '';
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
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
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
.trade-range {
  flex: 1 1 100%;
  font-size: 0.85rem;
}
.trade-actions button span {
  min-width: 0;
  overflow-wrap: anywhere;
}
.manifest-resources,
.manifest-resources > span {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.manifest-resources :deep(.resource-item-icon) {
  width: 26px;
  height: 26px;
}
</style>

<template>
  <MachineJobPanel v-if="site" class="trade" data-testid="trade-panel" :aria-busy="busyHere">
    <h3>Funded orbital trade</h3>
    <div v-for="route in arrivals" :key="route.sourceId" class="trade-range">
      <WorldBuildIcon name="route" /> {{ zoneName(route.sourceId) }} →
      {{ zoneName(route.destinationId) }}
      <span v-if="route.shipment"
        ><ResourceItemIcon :item="route.shipment.item" decorative /> {{ route.shipment.quantity }}
        {{ productionItem(route.shipment.item).name }} · {{ route.status }}</span
      >
    </div>
    <p>Powered flight · {{ colony.flightTime }} s · Cargo reserved at launch</p>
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
      <div v-if="job.phase !== 'complete'" class="trade-actions">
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
                  : job.shipment
                    ? 'Return to sending depot'
                    : job.escrow.kind === 'export'
                      ? 'Cancel and recover exports'
                      : 'Collect held imports'
            }}
          </span>
        </button>
      </div>
    </div>
    <form @submit.prevent="saveTrade">
      <button
        class="transfer"
        type="button"
        :disabled="busyHere || !production.ready"
        @click="offer = shipping ? 'silicon' : 'shipment'"
      >
        <WorldBuildIcon :name="shipping ? 'orbit' : 'route'" />{{
          shipping ? 'Switch to Earth trade' : 'Ship to another base'
        }}
      </button>
      <IconSelect
        v-model="offer"
        label="Barter offer"
        :options="offerOptions"
        :disabled="busyHere || !production.ready"
      />
      <template v-if="shipping">
        <IconSelect
          v-model="receiver"
          label="Receiving pad"
          placeholder="Choose another base"
          :options="receivers"
          :disabled="busyHere || !production.ready"
        />
        <small v-if="!receivers.length">Place a second landing pad over 300 m away.</small>
        <IconSelect
          v-model="item"
          label="Ship cargo"
          :options="items"
          :disabled="busyHere || !production.ready"
        />
        <QuantityControl
          v-model="quantity"
          label="Units per flight"
          :min="1"
          :max="SHIPMENT_LIMIT"
          :increments="[5, 10]"
          :disabled="busyHere || !production.ready"
        />
      </template>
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
        <template v-if="shipping">Power both pads. Place storage within 80 m of each.</template>
        <template v-else
          >Source and destination Storage Zones must be within 80 m of this pad.</template
        >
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
          pendingAction === 'save'
            ? 'Saving paid trade…'
            : shipping
              ? 'Schedule shipment'
              : 'Save paid trade'
        }}
      </button>
    </form>
    <p v-if="feedback || production.message" ref="actionStatus" role="status" aria-live="polite">
      {{ feedback || production.message }}
    </p>
  </MachineJobPanel>
</template>
<script setup lang="ts">
import MachineJobPanel from './MachineJobPanel.vue';
import IconSelect, { type IconSelectOption } from './IconSelect.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import { computed, nextTick, ref, watch } from 'vue';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import { servesDepot, distantPad, padDistance } from '@/models/machines/TradeRoutes';
import QuantityControl from './QuantityControl.vue';
import WorldManager from '@/models/terrain/WorldManager';
import { TRADE_OFFERS, TRADE_SECONDS, SHIPMENT_LIMIT, tradeOffer } from '@/models/machines/Trade';
import {
  productionItem,
  productionItemIds,
  bufferCapacity,
  stockSize,
} from '@/models/machines/Production';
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
const actionStatus = ref<HTMLElement>();
const busyHere = computed(() => pendingAction.value !== '');
const offerOptions = computed<IconSelectOption[]>(() => [
  {
    value: 'shipment',
    label: 'Inter-base shipment',
    description: 'Send materials to another landing pad',
    icon: 'route',
  },
  ...TRADE_OFFERS.map((o) => ({ value: o.id, label: o.name, item: o.id })),
]);
const props = defineProps<{ siteId?: string }>();
const site = computed(() =>
  buildings.placedBuildings.find(
    (s) =>
      s.id === (props.siteId ?? machines.activeBuildingId) && s.blueprintId === 'landing_pad_01'
  )
);
const item = ref('iron'),
  quantity = ref(4),
  receiver = ref('');
const shipping = computed(() => offer.value === 'shipment');
const shipment = computed(() =>
  shipping.value ? { item: item.value, quantity: quantity.value, padId: receiver.value } : undefined
);
const arrivals = computed(() =>
  Object.values(production.data.trades ?? {}).filter(
    (o) => o.shipment?.padId === site.value?.id && o.escrow
  )
);
const items = computed(() =>
  [...new Set(productionItemIds())].map((id) => ({
    value: id,
    label: productionItem(id).name,
    item: id,
  }))
);
const selectedOffer = computed(() => {
  const selected = tradeOffer(offer.value, shipment.value);
  return selected && shipping.value
    ? { ...selected, name: quantity.value + ' ' + productionItem(item.value).name }
    : selected;
});
const remote = computed(() => {
  const start = site.value;
  if (!start) return [];
  const origin = WorldManager.getSpatialOrigin();
  return buildings.placedBuildings
    .filter((s) => distantPad(start, s, origin))
    .map((pad) => ({ pad, distance: padDistance(start, pad, origin) }))
    .sort((a, b) => a.distance - b.distance);
});
const receivers = computed<IconSelectOption[]>(() =>
  remote.value.map(({ pad, distance }) => ({
    value: pad.id,
    label:
      colony.data.names[pad.id] ||
      'Landing pad · ' +
        Math.round(pad.globalPosition?.x ?? pad.position.x) +
        ', ' +
        Math.round(pad.globalPosition?.z ?? pad.position.z),
    description:
      distance >= 1000 ? (distance / 1000).toFixed(1) + ' km' : Math.round(distance) + ' m',
    icon: 'orbit',
  }))
);
function zoneName(id: string) {
  if (!id) return 'choose a Storage Zone';
  if (colony.data.names[id]) return colony.data.names[id];
  const zone = buildings.placedBuildings.find((s) => s.id === id);
  return zone
    ? `Storage Zone at ${Math.round(zone.globalPosition?.x ?? zone.position.x)}, ${Math.round(zone.globalPosition?.z ?? zone.position.z)}`
    : 'unavailable Storage Zone';
}
const job = computed(() => (site.value ? production.data.trades?.[site.value.id] : undefined));
function depots(receiving: boolean) {
  const end =
    receiving && shipping.value
      ? remote.value.find((r) => r.pad.id === receiver.value)?.pad
      : site.value;
  if (!end) return [];
  const origin = WorldManager.getSpatialOrigin();
  return buildings.placedBuildings
    .filter((s) => servesDepot(end, s, origin))
    .sort((a, b) => a.id.localeCompare(b.id));
}
const selectionValid = computed(
  () =>
    !!selectedOffer.value &&
    depots(false).some((zone) => zone.id === source.value) &&
    depots(true).some((zone) => zone.id === destination.value)
);
function zoneOptions(selected: string, direction: 'export' | 'import'): IconSelectOption[] {
  const zones = depots(direction === 'import');
  return [
    {
      value: '',
      label: direction === 'export' ? 'Choose source' : 'Choose destination',
      icon: 'cargo',
    },
    ...(selected && !zones.some((zone) => zone.id === selected)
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
    ...zones.map((zone) => {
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
  if (kind === 'save') {
    await nextTick();
    if (site.value?.id === id) actionStatus.value?.scrollIntoView?.({ block: 'nearest' });
  }
}
function saveTrade() {
  if (job.value?.escrow) return;
  if (!selectionValid.value) {
    feedback.value = 'Choose source and destination Storage Zones within 80 m of this pad.';
    return;
  }
  return act('save', (id) =>
    production.configureTrade(
      id,
      offer.value,
      source.value,
      destination.value,
      repeat.value,
      ...(shipment.value ? [shipment.value] : [])
    )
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
    item.value = o?.shipment?.item ?? 'iron';
    quantity.value = o?.shipment?.quantity ?? 4;
    receiver.value = o?.shipment?.padId ?? '';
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
.transfer {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 44px;
  width: 100%;
  margin: 0;
  color: #94f1ff;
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

<template>
  <MachineJobPanel
    v-if="site?.blueprintId === 'water_tank_01' || pending.length || outgoing.length"
    class="utilities"
    data-testid="utility-panel"
  >
    <template v-if="site?.blueprintId === 'water_tank_01'">
      <h3><ResourceItemIcon item="water" decorative /> Water tank</h3>
      <div class="water-ledger" aria-label="Water inventory">
        <span><WorldBuildIcon name="pack" /> Pack · {{ carried }} bottles</span>
        <span
          ><WorldBuildIcon name="pipe" /> Available · {{ tank.availableLitres.toFixed(2) }} /
          {{ tank.capacityLitres }} L</span
        >
      </div>
      <progress
        aria-label="Available tank water"
        :value="tank.availableLitres"
        :max="tank.capacityLitres"
      />
      <small>
        {{ tank.freeLitres.toFixed(2) }} L free for refill<span v-if="tank.reservedLitres">
          · {{ tank.reservedLitres.toFixed(2) }} L reserved by pending refills</span
        >. The sight gauge shows available liquid. Each Water bottle holds 1 L.
      </small>
      <QuantityControl
        v-model="litres"
        label="Litres"
        :min="1"
        :max="tank.capacityLitres"
        :step="1"
        :increments="[5, 10]"
        :disabled="utilities.busy"
        data-testid="water-litres"
        hint="Choose whole litres. The same amount applies to either direction."
      />
      <div class="water-actions">
        <div>
          <button
            type="button"
            :disabled="utilities.busy || !!fillReason"
            data-testid="water-fill"
            :aria-describedby="fillReason ? 'water-fill-reason' : undefined"
            @click="utilities.transfer(site.id, 'fill', litres)"
          >
            <WorldBuildIcon name="load" /> Refill from bottles
          </button>
          <small v-if="fillReason" id="water-fill-reason">{{ fillReason }}</small>
          <small v-else>Move {{ litres }} bottles from pack into the tank.</small>
        </div>
        <div>
          <button
            type="button"
            :disabled="utilities.busy || !!bottleReason"
            data-testid="water-bottle"
            :aria-describedby="bottleReason ? 'water-bottle-reason' : undefined"
            @click="utilities.transfer(site.id, 'bottle', litres)"
          >
            <WorldBuildIcon name="collect" /> Bottle tank water
          </button>
          <small v-if="bottleReason" id="water-bottle-reason">{{ bottleReason }}</small>
          <small v-else
            >Move {{ litres }} L into pack. If the pack is full, bottles wait safely below.</small
          >
        </div>
      </div>
    </template>
    <section
      v-if="pending.length || outgoing.length"
      class="recovery"
      aria-label="Recoverable water transfers"
    >
      <h4><WorldBuildIcon name="transfer" /> Recoverable water transfers</h4>
      <p>
        These transfers already hold water. Retry them or return held refill bottles; do not pay
        again.
      </p>
      <div v-for="credit in pending" :key="credit.id" class="recovery-row">
        <p>
          <ResourceItemIcon item="water" decorative /> {{ credit.litres }} L held for
          {{ tankName(credit.tankId) }} refill
        </p>
        <button type="button" :disabled="utilities.busy" @click="utilities.refund(credit.id)">
          <WorldBuildIcon name="undo" /> Return bottles
        </button>
      </div>
      <p v-for="out in outgoing" :key="out.id">
        <ResourceItemIcon item="water" decorative /> {{ out.litres }} L reserved as bottles. Make
        room in the pack, then retry delivery.
      </p>
      <button
        type="button"
        :disabled="utilities.busy"
        data-testid="water-retry"
        @click="utilities.reconcile()"
      >
        <WorldBuildIcon name="reset" /> Retry all transfers
      </button>
    </section>
    <p v-if="utilities.busy || utilities.message" role="status">
      {{ utilities.busy ? 'Saving water transfer…' : utilities.message }}
    </p>
  </MachineJobPanel>
</template>
<script setup lang="ts">
import MachineJobPanel from './MachineJobPanel.vue';
import QuantityControl from './QuantityControl.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import { computed, ref } from 'vue';
import { tankPresentation } from '@/models/machines/TankPresentation';
import { useUtilityStore } from '@/stores/utilityStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useInventoryStore } from '@/stores/inventoryStore';
const utilities = useUtilityStore(),
  colony = useColonyStore(),
  production = useProductionStore(),
  machines = useMachineStore(),
  buildings = useBuildingStore(),
  inventory = useInventoryStore(),
  litres = ref(1);
const props = defineProps<{ siteId?: string }>();
const site = computed(() =>
  buildings.placedBuildings.find((s) => s.id === (props.siteId ?? machines.activeBuildingId))
);
const tank = computed(() =>
  tankPresentation({
    id: site.value?.id ?? '',
    stored: colony.data.stored,
    credits: production.data.waterCredits,
    receipts: colony.data.waterReceipts,
  })
);
const carried = computed(() =>
  inventory.items.reduce((sum, item) => sum + (item.id === 'water' ? item.quantity : 0), 0)
);
const amountReason = computed(() =>
  Number.isInteger(litres.value) && litres.value >= 1 && litres.value <= tank.value.capacityLitres
    ? ''
    : `Choose 1–${tank.value.capacityLitres} whole litres.`
);
const fillReason = computed(
  () =>
    amountReason.value ||
    (litres.value > tank.value.freeLitres
      ? `Only ${tank.value.freeLitres.toFixed(2)} L of refill space remains. Bottle water or return pending refills first.`
      : litres.value > carried.value
        ? `Need ${litres.value} Water bottles in the pack; carrying ${carried.value}.`
        : '')
);
const bottleReason = computed(
  () =>
    amountReason.value ||
    (litres.value > tank.value.availableLitres
      ? `Only ${tank.value.availableLitres.toFixed(2)} L is available. Refill the tank or choose a smaller amount.`
      : '')
);
const pending = computed(() =>
  Object.values(production.data.waterCredits ?? {}).filter(
    (x) => x.status === 'pending' && !colony.data.waterReceipts[x.id]
  )
);
const outgoing = computed(() =>
  Object.entries(colony.data.waterOutbox).map(([id, out]) => ({ ...out, id }))
);
function tankName(id: string) {
  return (
    colony.data.names[id] ||
    (buildings.placedBuildings.some((s) => s.id === id) ? 'water tank' : 'a missing tank')
  );
}
</script>
<style scoped>
.utilities {
  min-width: 0;
  color: #d5e8f0;
  background: #102331;
}
.utilities :is(h3, h4),
.water-ledger,
.water-ledger span,
.recovery-row p {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.water-ledger {
  gap: 8px 18px;
}
.water-actions {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
  gap: 12px;
}
.water-actions > div,
.recovery {
  display: grid;
  gap: 8px;
  min-width: 0;
}
.water-actions button,
.recovery button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  white-space: normal;
}
.recovery {
  padding-top: 12px;
  border-top: 1px solid #365869;
}
.recovery-row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
}
.recovery-row p {
  flex: 1 1 180px;
}
.utilities progress {
  width: 100%;
  accent-color: #72d7f2;
}
.utilities small {
  display: block;
  font-size: 0.8rem;
  line-height: 1.45;
  color: #b8d1df;
  overflow-wrap: anywhere;
}
</style>

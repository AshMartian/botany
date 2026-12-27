<template>
  <MachineJobPanel
    v-if="
      site?.blueprintId === 'water_tank_01' ||
      pending.length ||
      Object.keys(colony.data.waterOutbox).length
    "
    class="utilities"
    data-testid="utility-panel"
  >
    <template v-if="site?.blueprintId === 'water_tank_01'">
      <h3>Bottled water ↔ utility tank</h3>
      <p>
        1 inventory Water = 1 L. Stored {{ tank.availableLitres.toFixed(2) }} /
        {{ tank.capacityLitres }} L.
      </p>
      <progress
        aria-label="Available tank water"
        :value="tank.availableLitres"
        :max="tank.capacityLitres"
      />
      <small
        >{{ tank.freeLitres.toFixed(2) }} L free for refill<span v-if="tank.reservedLitres">
          · {{ tank.reservedLitres.toFixed(2) }} L reserved by pending refills</span
        >. Sight gauge shows available liquid; bottles and refill credits are separate.</small
      >
      <label
        >Litres<input
          v-model.number="litres"
          type="number"
          min="1"
          :max="tank.capacityLitres"
          step="1"
      /></label>
      <button :disabled="utilities.busy" @click="utilities.transfer(site.id, 'fill', litres)">
        Refill from bottles
      </button>
      <button :disabled="utilities.busy" @click="utilities.transfer(site.id, 'bottle', litres)">
        Bottle tank water
      </button>
    </template>
    <template v-if="pending.length || Object.keys(colony.data.waterOutbox).length">
      <h4>Recoverable water transfers</h4>
      <p v-for="credit in pending" :key="credit.id">
        {{ credit.litres }} L held for tank refill
        <button :disabled="utilities.busy" @click="utilities.reconcile()">Retry refill</button
        ><button :disabled="utilities.busy" @click="utilities.refund(credit.id)">
          Return bottles
        </button>
      </p>
      <p v-for="(out, id) in colony.data.waterOutbox" :key="id">
        {{ out.litres }} L reserved as bottles
        <button :disabled="utilities.busy" @click="utilities.reconcile()">Retry delivery</button>
      </p>
    </template>
    <p v-if="utilities.message" role="status">{{ utilities.message }}</p>
  </MachineJobPanel>
</template>
<script setup lang="ts">
import MachineJobPanel from './MachineJobPanel.vue';
import { computed, ref } from 'vue';
import { tankPresentation } from '@/models/machines/TankPresentation';
import { useUtilityStore } from '@/stores/utilityStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
const utilities = useUtilityStore(),
  colony = useColonyStore(),
  production = useProductionStore(),
  machines = useMachineStore(),
  litres = ref(1);
const site = computed(() =>
  useBuildingStore().placedBuildings.find((s) => s.id === machines.activeBuildingId)
);
const tank = computed(() =>
  tankPresentation({
    id: site.value?.id ?? '',
    stored: colony.data.stored,
    credits: production.data.waterCredits,
    receipts: colony.data.waterReceipts,
  })
);
const pending = computed(() =>
  Object.values(production.data.waterCredits ?? {}).filter(
    (x) => x.status === 'pending' && !colony.data.waterReceipts[x.id]
  )
);
</script>
<style scoped>
.utilities {
  padding: 16px;
  border: 1px solid #365869;
  border-radius: 10px;
  color: #d5e8f0;
  background: #102331;
}
.utilities input {
  width: 5rem;
}
.utilities button {
  padding: 8px;
  margin: 4px;
  max-width: 100%;
  white-space: normal;
}
p {
  overflow-wrap: anywhere;
}
.utilities progress {
  width: 100%;
  accent-color: #72d7f2;
}
.utilities small {
  display: block;
  font-size: 0.8rem;
  color: #a4c3ce;
  overflow-wrap: anywhere;
}
</style>

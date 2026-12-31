<template>
  <MachineJobPanel
    v-if="site?.blueprintId === 'water_tank_01' || pending.length || outgoing.length"
    class="utilities"
    data-testid="utility-panel"
  >
    <template v-if="site?.blueprintId === 'water_tank_01'">
      <div class="water-ledger" aria-label="Water inventory">
        <strong
          >Available · {{ tank.availableLitres.toFixed(2) }} / {{ tank.capacityLitres }} L</strong
        >
        <progress
          aria-label="Available tank water"
          :value="tank.availableLitres"
          :max="tank.capacityLitres"
        />
      </div>
      <small>
        {{ tank.freeLitres.toFixed(2) }} L free for refill<span v-if="tank.reservedLitres">
          · {{ tank.reservedLitres.toFixed(2) }} L reserved by pending refills</span
        >
      </small>
      <StockView
        :key="site.id"
        :stock="{ water: Math.floor(tank.availableLitres) }"
        :allowed="['water']"
        selected="water"
        :source="source"
        :storage="false"
        here-label="In tank · L"
        :disabled="utilities.busy"
        @select="chooseWater"
        @transfer="dropWater"
      />
      <small v-if="!amountReason" class="water-guide">
        <WorldBuildIcon name="transfer" /> Drag {{ litres }} L · 1 bottle = 1 L
      </small>
      <div class="water-controls" ref="controls">
        <QuantityControl
          v-model="litres"
          label="Litres"
          :min="1"
          :max="24"
          :step="1"
          :increments="[5, 10]"
          :disabled="utilities.busy"
          data-testid="water-litres"
        />
        <div class="water-actions">
          <button
            type="button"
            ref="fillButton"
            :class="{ chosen: source === 'pack' }"
            :disabled="utilities.busy || !!fillReason"
            data-testid="water-fill"
            :aria-describedby="fillReason ? 'water-fill-reason' : undefined"
            @click="moveWater('pack')"
          >
            <WorldBuildIcon name="load" /> Refill from bottles
          </button>
          <button
            type="button"
            ref="bottleButton"
            :class="{ chosen: source === 'here' }"
            :disabled="utilities.busy || !!bottleReason"
            data-testid="water-bottle"
            :aria-describedby="
              amountReason ? 'water-fill-reason' : bottleReason ? 'water-bottle-reason' : undefined
            "
            @click="moveWater('here')"
          >
            <WorldBuildIcon name="collect" /> Bottle tank water
          </button>
        </div>
      </div>
      <div class="water-reasons" aria-live="polite" v-if="fillReason || bottleReason">
        <small v-if="fillReason" id="water-fill-reason">{{ fillReason }}</small>
        <small v-if="bottleReason && !amountReason" id="water-bottle-reason">{{
          bottleReason
        }}</small>
      </div>
    </template>
    <section
      v-if="pending.length || outgoing.length"
      class="recovery"
      aria-label="Recoverable water transfers"
    >
      <h4><WorldBuildIcon name="transfer" /> Recoverable water transfers</h4>
      <p>Retry delivery or return held bottles. No second payment is needed.</p>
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
import {pendingWater} from '@/models/machines/UtilityTransfers';

import MachineJobPanel from './MachineJobPanel.vue';
import QuantityControl from './QuantityControl.vue';
import StockView from './StockView.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import { computed, ref } from 'vue';
import { tankCapacity } from '@/models/building/StructureUpgrades';
import { tankPresentation } from '@/models/machines/TankPresentation';
import { useUtilityStore } from '@/stores/utilityStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useStockTransferLimits,type StockMove } from './stockTransfer';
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
    capacity: tankCapacity(site.value),
    stored: colony.data.stored,
    credits: pendingWater(production.data),
    receipts: colony.data.waterReceipts,
  })
);
const carried = computed(() =>
  inventory.items.reduce((sum, item) => sum + (item.id === 'water' ? item.quantity : 0), 0)
);
const amountReason = computed(() =>
  Number.isInteger(litres.value) && litres.value >= 1 && litres.value <= 24
    ? ''
    : 'Choose 1–24 whole litres per transfer.'
);
const fillReason = computed(
  () =>
    amountReason.value ||
    (litres.value > tank.value.freeLitres
      ? `Only ${tank.value.freeLitres.toFixed(2)} L of refill space remains.`
      : litres.value > carried.value
        ? `Need ${litres.value} Water bottles in the pack. Carrying ${carried.value}.`
        : '')
);
const bottleReason = computed(
  () =>
    amountReason.value ||
    (litres.value > tank.value.availableLitres
      ? `Only ${tank.value.availableLitres.toFixed(2)} L is available to bottle.`
      : '')
);
type WaterSource = 'pack' | 'here';
const preferred = ref<WaterSource>();
const source = computed(
  () => preferred.value ?? (fillReason.value && !bottleReason.value ? 'here' : 'pack')
);
const controls = ref<HTMLElement>();
const fillButton = ref<HTMLButtonElement>();
const bottleButton = ref<HTMLButtonElement>();

function chooseWater(id: string, shelf: WaterSource) {
  if (id !== 'water' || utilities.busy) return;
  preferred.value = shelf;
  const action = shelf === 'pack' ? fillButton.value : bottleButton.value;
  const focus = action?.disabled ? controls.value?.querySelector('input') : action;
  focus?.focus();
}

// A bottle represents a whole litre. Pending credits reserve headroom and
// outgoing water stays recoverable even when the pack cannot accept delivery.
const waterLimits=useStockTransferLimits(
  ()=>({water:Math.floor(tank.value.availableLitres)}),()=>Math.floor(tank.value.freeLitres)
);
function dropWater(id: string, shelf: WaterSource,gesture:StockMove) {
  if(id!=='water'||utilities.busy) return;
  if(gesture.quantity!==undefined) {
    const plan=waterLimits.planDrop(id,shelf,gesture.quantity,gesture.stack);
    if (!plan.quantity) {
      utilities.message=plan.reason;
      return;
    }
    litres.value=plan.quantity;
  }
  moveWater(shelf,gesture.stack?.stackId);
}
function moveWater(shelf: WaterSource,stackId?:string) {
  if (utilities.busy || site.value?.blueprintId !== 'water_tank_01') return;
  preferred.value = shelf;
  if (shelf === 'pack' ? fillReason.value : bottleReason.value) {
    controls.value?.querySelector('input')?.focus();
    return;
  }
  if(stackId) void utilities.transfer(site.value.id,'fill',litres.value,stackId);
  else void utilities.transfer(site.value.id, shelf === 'pack' ? 'fill' : 'bottle', litres.value);
}
const pending = computed(() =>
  pendingWater(production.data).filter(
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
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  color: #d5e8f0;
  background: #102331;
}
.utilities h4,
.water-ledger,
.water-guide,
.recovery-row p {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.water-ledger {
  justify-content: space-between;
  gap: 4px 12px;
}
.water-controls {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
  align-items: center;
  gap: 10px;
}
.water-actions,
.water-reasons,
.recovery {
  display: grid;
  gap: 6px;
  min-width: 0;
}
.water-actions {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 130px), 1fr));
}
.water-actions button.chosen:enabled {
  color: #91f8ff;
  border-color: #7bdfef;
}
.utilities :deep(.pack-cell) {
  padding: 0;
}
.utilities .water-guide {
  display: flex;
}
.utilities .water-reasons small {
  color: #ffce99;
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
.utilities .water-ledger progress {
  min-width: 48px;
  flex: 1;
  width: 0;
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

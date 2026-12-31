<script setup lang="ts">
import { computed, ref } from 'vue';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import { BACKHOE_CYCLE_SECONDS } from '@/models/terrain/BackhoeWorkPlan';
import { DRILL_TRAVEL_SECONDS } from '@/models/machines/OreDrill';
import { ORE_CYCLE_SECONDS } from '@/models/machines/OreTargets';
import { oreItemName } from '@/models/machines/OreSurveyPresentation';
import { ORE_VOLUME_PER_UNIT } from '@/models/terrain/UndergroundOre';
import { groundDeposit } from '@/models/machines/Production';
import { polarSurfaceAt } from '@/models/terrain/PolarBiome';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { useTransitStore } from '@/stores/transitStore';
import ResourceItemIcon from './ResourceItemIcon.vue';
const props = defineProps<{ site: PlacedBuildingData }>();
const production = useProductionStore(),
  pack = useInventoryStore(),
  transit = useTransitStore();
const unit = computed(() => production.data.units[props.site.id]);
const ground = computed(() =>
  groundDeposit(
    unit.value?.terrC ? { ...props.site, globalPosition: unit.value.terrC.work } : props.site,
    production.data.groundSpent,
    production.data.groundCapacity,
    production.data.groundAliases
  )
);
const polar = computed(() =>
  polarSurfaceAt(props.site.globalPosition || props.site.position, pack.polarSpent)
);
const ore = computed(() =>
  unit.value?.oreDepositId ? production.data.ore?.deposits[unit.value.oreDepositId] : undefined
);
const trip = computed(() => {
  const d = unit.value?.drill;
  if (!d || d.phase === 'boring') return;
  const returning = d.phase === 'return';
  return {
    label: returning ? 'To station' : 'To shaft',
    elapsed: ((returning ? 1 - d.travel : d.travel) * DRILL_TRAVEL_SECONDS).toFixed(1),
    item: d.item,
  };
});
const pending = ref(false),
  message = ref('');
async function flight(action: 'refuel' | 'refuelGas' | 'toggle') {
  if (pending.value || !production.ready) return;
  const id = props.site.id;
  pending.value = true;
  try {
    await transit[action](id);
    if (id === props.site.id) message.value = production.message;
  } finally {
    pending.value = false;
  }
}
</script>
<template>
  <section
    v-if="site.blueprintId === 'excavator_01' && unit?.borer"
    data-testid="building-borer-status"
    aria-label="Tunnel borer production"
  >
    <p>TBM-1 dock · 6 kW · {{ unit.borer.extracted }} ore recovered</p>
    <p>Surface work paused. Recover the kit to resume the saved order.</p>
  </section>
  <section
    v-else-if="site.blueprintId === 'excavator_01'"
    data-testid="building-extraction-status"
    aria-label="Finite collection reserve"
  >
    <template v-if="unit?.oreDepositId"
      ><p v-if="ore" data-testid="ore-production-reserve">
        <ResourceItemIcon :item="ore.itemId" decorative />
        {{ oreItemName(ore.itemId) }} · {{ Math.max(0, ore.capacity - ore.spent) }} /
        {{ ore.capacity }} raw units in this vein
      </p>
      <p v-else>Saved ore target unavailable. Choose another collection target.</p>
      <p v-if="ore && production.data.ore?.loose[unit.oreDepositId]">
        {{ (production.data.ore?.loose[unit.oreDepositId] ?? 0).toFixed(2) }} m³ exposed ·
        {{ ORE_VOLUME_PER_UNIT }} m³ per raw unit
      </p></template
    >
    <p
      v-else-if="
        unit?.quarryPlan && unit.excavationPlan?.mode !== 'tunnel' && unit.excavationResourceKey
      "
    >
      {{
        Math.max(
          0,
          (production.data.groundCapacity?.[unit.excavationResourceKey] ?? 360) -
            (production.data.groundSpent[unit.excavationResourceKey] ?? 0)
        )
      }}
      / {{ production.data.groundCapacity?.[unit.excavationResourceKey] ?? 360 }} Regolith in the
      current rock layer
    </p>
    <p v-else-if="unit?.quarryPlan && unit.excavationPlan?.mode !== 'tunnel'">
      Planned quarry · 4 m³ per Regolith
    </p>
    <p v-else>{{ ground.left }} / {{ ground.capacity }} regolith remaining · shared 12 m cell</p>
    <p v-if="trip" data-testid="drill-travel">
      {{ trip.label }} · {{ trip.elapsed }} / {{ DRILL_TRAVEL_SECONDS }} powered seconds
      <template v-if="trip.item"> · 1 aboard</template>
    </p>
    <p v-else>
      {{ unit?.drill ? 'Drill stroke' : 'Work cycle' }} · {{ (unit?.progress ?? 0).toFixed(1) }} /
      {{ unit?.oreDepositId ? ORE_CYCLE_SECONDS : BACKHOE_CYCLE_SECONDS }} powered seconds · 6 kW
    </p>
  </section>
  <section
    v-else-if="site.blueprintId === 'polar_harvester_01'"
    data-testid="building-polar-status"
    aria-label="Finite polar reserve"
  >
    <p><ResourceItemIcon item="frozen_co2" decorative />{{ polar.co2.left }} kg Frozen CO₂</p>
    <p><ResourceItemIcon item="water_ice" decorative />{{ polar.water.left }} kg Water Ice</p>
    <p>
      1 kg / 10 powered seconds · 6 kW. Frozen CO₂ cover is removed before underlying water ice.
      Shares finite stock with hand harvesting.
    </p>
  </section>
  <section v-else-if="site.blueprintId === 'rover_pad_01'" data-testid="building-depot-status">
    <h3>Charging and maintenance</h3>
    <p>
      5 kW service demand · 18 m range. Load Maintenance Kits in Inventory. Charging takes priority.
    </p>
    <p>
      Repair target: {{ unit?.maintenanceTarget || 'No repair waiting' }} ·
      {{ (unit?.maintenanceProgress ?? 0).toFixed(1) }} / 20 powered seconds
    </p>
    <p>One Maintenance Kit repairs 25 condition. Keep dock approaches clear.</p>
  </section>
  <details
    v-else-if="site.blueprintId === 'industrial_factory_01'"
    :key="site.id"
    data-testid="flight-deck"
  >
    <summary>District drones · {{ transit.fuel }} / 96 flights</summary>
    <p>
      {{ production.data.flightDeck?.flights ?? 0 }} launches ·
      {{
        transit.enabled
          ? transit.fuel
            ? 'Dispatch active'
            : 'Awaiting fuel'
          : production.data.flightDeck?.dispatch
            ? 'Waiting for power'
            : 'Departures paused'
      }}
    </p>
    <p>1 Frozen CO₂ + 2 Water from your pack fuels 8 flights.</p>
    <div class="actions">
      <button :disabled="pending || !production.ready" @click="flight('refuel')">
        Produce methalox</button
      ><button :disabled="pending || !production.ready" @click="flight('refuelGas')">
        Use stored gases · 1 Methane + 2 Oxygen</button
      ><button :disabled="pending || !production.ready" @click="flight('toggle')">
        {{ production.data.flightDeck?.dispatch ? 'Pause flights' : 'Enable flights' }}
      </button>
    </div>
    <p v-if="message" role="status">{{ message }}</p>
  </details>
</template>
<style scoped>
summary {
  min-height: 44px;
  padding: 12px 0;
  box-sizing: border-box;
  font-weight: 600;
  cursor: pointer;
}
details {
  padding-inline: 10px;
  margin-bottom: 8px;
  background: #102735;
  border: 1px solid #35596b;
  border-radius: 8px;
}
details .actions {
  margin-block: 8px;
}
details button {
  color: #def3ff;
  background: #18394c;
  border: 1px solid #42677a;
  border-radius: 7px;
  cursor: pointer;
}
section {
  display: grid;
  gap: 8px;
  min-width: 0;
  margin-block: 12px;
  padding: 10px;
  border: 1px solid #35596b;
  border-radius: 8px;
}
h3,
p {
  margin: 0;
  overflow-wrap: anywhere;
  line-height: 1.45;
}
h3 {
  font-size: 14px;
}
p {
  color: #bfd5df;
  font-size: 13px;
}
p:has(img) {
  display: flex;
  align-items: center;
  gap: 8px;
}
img {
  width: 28px;
  height: 28px;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
button {
  min-height: 44px;
  min-width: 44px;
  max-width: 100%;
  padding: 8px;
  white-space: normal;
  font: inherit;
}
</style>

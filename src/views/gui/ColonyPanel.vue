<template>
  <AtmospherePanel
    v-if="id === 'terr_a' || (type && climateTypes.includes(type))"
    :site-id="id"
    :key="id"
  />
  <section
    v-if="
      id === 'terr_a' ||
      type === PAD ||
      type === LANDER ||
      type === 'habitat_dome_01' ||
      type === FARM ||
      type === 'commons_01'
    "
    class="ops"
    data-testid="colony-ops"
  >
    <button
      v-if="id === 'terr_a'"
      type="button"
      class="journal-shortcut"
      :disabled="buildings.isPlacementPending"
      @click="openQuestJournal"
    >
      Open quest journal
    </button>
    <template v-if="type !== PAD">
      <header>
        Settlement · {{ d.settlers }} residents <strong>Capacity {{ support.capacity }}</strong>
      </header>
      <p v-if="d.shortage.active" role="alert">
        {{ d.shortageReasons.join(' · ') }} unavailable. Evacuation in
        {{ String(Math.floor(d.shortage.remaining / 60)).padStart(2, '0') }}:{{
          String(d.shortage.remaining % 60).padStart(2, '0')
        }}. Restore essential services to cancel.
      </p>
      <p v-if="d.evacuationNotice" role="status">{{ d.evacuationNotice }}</p>
      <div class="stats">
        <span v-for="(value, label) in stats" :key="label"
          >{{ label }} <b>{{ value }}</b></span
        >
      </div>
      <p>
        Each arrival needs a home, a job, recreation, 2 L in tanks and one ration. Keep a landing
        pad enabled and the grid fully powered. Residents consume water and food.
      </p>
      <progress
        v-if="support.capacity > d.settlers"
        aria-label="Next arrival"
        :value="d.arrival"
        max="30"
      />
    </template>
    <template v-if="id === 'terr_a'">
      <header>
        Terr-A · Field upgrades <strong>{{ d.xp }} XP available</strong>
      </header>
      <p>Level {{ colony.level }} · {{ colony.lifetimeXP }} lifetime XP. Spending keeps your level. Gathering, crafting, building and supplying sites earn XP.</p>
      <div class="row">
        Chassis
        <button
          v-for="(color, name) in paints"
          :key="color"
          :aria-pressed="paint === color"
          @click="choosePaint(color)"
        >
          <i :style="{ background: color }"></i>{{ name }}
        </button>
      </div>
      <p v-if="colony.activeCore !== 'Standard'">
        Equipped · {{ colony.activeCore }} · {{ colony.mossRate }} L/min per bed ·
        {{ colony.flightTime }} s per flight
      </p>
      <CrewRigs />
      <div class="tree">
        <button
          v-for="(skill, key) in skills"
          :key="key"
          :disabled="owned(key) || d.xp < skill.cost || (!!skill.parent && !owned(skill.parent))"
          @click="colony.upgrade(key)"
        >
          <b>{{ skill.name }} · {{ owned(key) ? 'Installed' : skill.cost + ' XP' }}</b>
          <span>{{ skill.detail }}</span>
          <small v-if="skill.parent && !owned(skill.parent)"
            >Requires {{ skills[skill.parent as Skill].name }}</small
          >
        </button>
      </div>
      <header>
        Fleet <strong>{{ +machine.powerGridStats.netPowerKw.toFixed(2) }} kW spare</strong>
      </header>
      <p v-if="!buildings.placedBuildings.length">
        Use V to survey for ice and B to build a generator, extractor and water tank.
      </p>
      <div class="row fleet">
        <button
          v-for="b in buildings.placedBuildings"
          :key="b.id"
          @click="machine.openMachine(b.id, b.blueprintId)"
        >
          {{ d.names[b.id] }} · {{ BuildRegistry.getById(b.blueprintId)?.name
          }}<span>{{
            machine.irrigation.get(b.id)?.status || (d.disabled[b.id] ? 'Standby' : 'Inspect')
          }}</span>
        </button>
      </div>
    </template>
    <template v-if="type === PAD">
      <header>Foundation · {{ d.names[id] }}</header>
      <p>
        Aim at the surface deck to snap a supported module onto it. For physical quarries, caverns
        and tunnels, craft a Field Auger at the Replicator and equip it, or use the Terr-A · 3D excavation controls above, then return to the world and dig at your reticle.
      </p>
      <details v-if="mine" data-testid="legacy-survey-record">
        <summary>Legacy survey record · {{ mine.cells.length }} recorded cells</summary>
        <div class="mine">
          <svg viewBox="-126 -126 252 252" aria-label="Legacy survey record">
            <defs>
              <pattern
                id="rock"
                width="28"
                height="28"
                x="-14"
                y="-14"
                patternUnits="userSpaceOnUse"
              >
                <rect x="1" y="1" width="26" height="26" rx="3" fill="#2c3744" />
              </pattern>
            </defs>
            <rect x="-126" y="-126" width="252" height="252" fill="url(#rock)" />
            <g
              v-for="cell in cells"
              :key="cell.key"
              :transform="'translate(' + cell.x + ' ' + cell.z + ')'"
            >
              <rect x="-14" y="-14" width="28" height="28" fill="#58848c" />
              <rect x="-11" y="-11" width="22" height="22" rx="3" fill="#173747" stroke="#91d8dc" />
              <path v-if="cell.key === '0,0'" d="M-7 -7H7V7H-7Z" fill="#f6b660" />
            </g>
            <circle r="7" fill="#ddffff" stroke="#15b6d1" stroke-width="3" />
          </svg>
          <div>
            <b>Saved survey history</b>
            <p>
              These cells are records from an older save and do not represent physical tunnels. Gold
              marks the old survey origin; white marks its last recorded position. Use the 3D auger
              above to excavate the actual terrain.
            </p>
          </div>
        </div>
      </details>
    </template>
    <details
      v-if="type === LANDER"
      class="starter-aid"
      :open="
        !!flight?.waiting || (d.aidState !== 'used' && !paidFlight?.enabled && !paidFlight?.escrow)
      "
    >
      <summary>
        Starter aid ·
        {{
          flight?.waiting
            ? 'Ready to unload'
            : d.aidState === 'used'
              ? 'Used'
              : paidFlight?.enabled || paidFlight?.escrow
                ? 'Available after paid trade'
                : 'One shipment per world'
        }}
      </summary>
      <div class="starter-aid-content">
        <header>
          Earth → {{ d.names[id] }}
          <strong>4 units of starter aid · {{ colony.flightTime }} s</strong>
        </header>
        <p>
          Choose one starter shipment per world. After this delivery, Terr-C collectors, Terr-B
          processors and Terr-D rovers supply the base. Changing cargo restarts the flight.
        </p>
        <p v-if="d.aidState === 'used' && !flight?.waiting">
          Starter aid used · mine and refine locally. Funded barter is available in the orbital
          trade panel.
        </p>
        <p v-else-if="paidFlight?.enabled || paidFlight?.escrow">
          Pause paid trade and deliver or recover any reserved manifest before requesting starter
          aid.
        </p>
        <p v-else-if="pioneerUsingPad && !flight?.waiting" role="status">
          Pioneer is using this landing pad. Choose a free pad.
        </p>
        <p v-else-if="!canRequestAid && !flight?.waiting">
          Starter aid is reserved at another landing pad.
        </p>
        <div class="row">
          <button
            v-for="item in cargo"
            :key="item"
            :disabled="!canRequestAid || !!flight?.waiting || flight?.item === item"
            @click="colony.setRoute(id, item)"
          >
            {{ item }}
          </button>
        </div>
        <template v-if="flight">
          <p>
            {{ flight.item }} ·
            {{
              flight.waiting
                ? 'Landed'
                : !flight.enabled
                  ? d.aidState === 'used'
                    ? 'Starter aid used'
                    : 'Paused'
                  : d.disabled[id] || machine.powerGridStats.efficiency === 0
                    ? 'Awaiting power'
                    : Math.max(
                        0,
                        Math.ceil(
                          (colony.baseFlightTime - flight.elapsed) / colony.flightRate - 1e-8
                        )
                      ) + ' s of powered flight left'
            }}
          </p>
          <progress
            :max="colony.baseFlightTime"
            :value="flight.waiting ? colony.baseFlightTime : flight.elapsed"
          />
          <button v-if="flight.waiting" :disabled="colony.busy" @click="colony.unload(id)">
            Unload {{ flight.waiting }} × {{ flight.item }}
          </button>
          <button
            v-else-if="canRequestAid"
            @click="colony.toggleRoute(id)"
          >
            {{ flight.enabled ? 'Pause' : 'Resume' }} route
          </button>
        </template>
      </div>
    </details>

    <ResidentRoster
      v-if="type === 'habitat_dome_01' || id === 'terr_a'"
      :home="id === 'terr_a' ? undefined : id"
      :powered="machine.isCrewPowered"
    />
    <details v-if="type === 'habitat_dome_01'">
      <summary>Habitat layout</summary>
      <HabitatPlan :layout="layout" @change="saveRooms" />
      <label v-for="(bay, i) in layout" :key="i" class="row">
        Bay {{ i + 1 }}
        <select :value="bay" @change="changeBay(i, $event)">
          <option
            v-for="(name, n) in ['Hydroponics', 'Workstation', 'Sleeping pod', 'Commons']"
            :value="n"
            :key="name"
          >
            {{ name }}
          </option>
        </select>
      </label>
    </details>
    <p v-if="preview !== undefined" role="status">Saving…</p>
    <p v-else-if="choiceError" role="alert">{{ choiceError }}</p>
    <p v-else-if="colony.message" role="status">{{ colony.message }}</p>
  </section>
</template>
<script setup lang="ts">
import { isPioneerPadReserved } from '@/models/starship/LandingPads';
import { PLANET_INDUSTRY } from '@/models/machines/PlanetIndustry';
import AtmospherePanel from './AtmospherePanel.vue';
import { EXCHANGE } from '@/models/scene/Climate';
import { DOME, GLASSHOUSE } from '@/models/biology/Biosphere';
import { paints } from '@/models/common/character/Workshop';
import { useGuidanceStore } from '@/stores/guidanceStore';
import HabitatPlan from './HabitatPlan.vue';
import { defaultLayout, swapBay } from '@/services/CrewRoute';
import ResidentRoster from './ResidentRoster.vue';
import CrewRigs from './CrewRigs.vue';
import { computed, ref, watch } from 'vue';
import { useSupplyStore } from '@/stores/supplyStore';
import { useColonyStore, skills, Skill, cargo, readiness } from '@/stores/colonyStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { LANDER, PAD, FARM, SEEDER } from '@/models/machines/Irrigation';
const climateTypes = [
  ...PLANET_INDUSTRY.map((s) => s.id),
  EXCHANGE,
  SEEDER,
  FARM,
  LANDER,
  GLASSHOUSE,
  DOME,
  'habitat_dome_01',
  'residential_tower_01',
];
const colony = useColonyStore(),
  d = colony.data,
  machine = useMachineStore(),
  buildings = useBuildingStore();
const id = computed(() => machine.activeBuildingId ?? ''),
  type = computed(() => machine.activeBlueprintId);
function openQuestJournal() {
  if (buildings.isPlacementPending) return;
  machine.closeMachine();
  useGuidanceStore().openJournal();
  document.exitPointerLock?.();
}
// Landing leases also expire by wall clock. Observe only the inspected pad
// while its console is open, including release without a colony ledger edit.
const pioneerUsingPad = ref(false);
watch(
  () => machine.isOpen && type.value === LANDER ? id.value : '',
  (pad, _, onCleanup) => {
    pioneerUsingPad.value = !!pad && isPioneerPadReserved(pad);
    if (!pad) return;
    const timer = setInterval(() => {
      pioneerUsingPad.value = isPioneerPadReserved(pad);
    }, 500);
    onCleanup(() => clearInterval(timer));
  },
  { immediate: true }
);
const canRequestAid = computed(() => !pioneerUsingPad.value && colony.canRequestAid(id.value));
const paidFlight = computed(() => useProductionStore().data.trades?.[id.value]);
const preview = ref<string>(),
  choiceError = ref('');
let revision = 0;
watch(
  id,
  () => {
    revision++;
    preview.value = undefined;
    choiceError.value = '';
  },
  { flush: 'sync' }
);
const paint = computed(() => preview.value ?? d.paint);
const layout = computed(() => preview.value ?? d.layouts[id.value] ?? defaultLayout);
async function select(value: string, save: () => Promise<boolean>) {
  const request = ++revision;
  preview.value = value;
  choiceError.value = '';
  const ok = await save();
  if (request !== revision) return;
  preview.value = undefined;
  if (!ok) choiceError.value = 'Change not saved. Try again.';
}
function choosePaint(color: string) {
  if (paint.value !== color)
    void select(color, () =>
      colony.edit((data) => {
        data.paint = color;
      })
    );
}
function saveRooms(value: string) {
  const target = id.value;
  if (value !== layout.value) void select(value, () => colony.setSite('layouts', target, value));
}

function changeBay(slot: number, event: Event) {
  saveRooms(swapBay(layout.value, slot, Number((event.target as HTMLSelectElement).value)));
}
const owned = (key: string) => d.upgrades.includes(key as Skill);
const mine = computed(() => d.mines[id.value]),
  flight = computed(() => d.flights[id.value]);
const cells = computed(() =>
  (mine.value?.cells ?? [])
    .map((key) => {
      const [x, z] = key.split(',').map(Number);
      return { key, x: (x - (mine.value?.x ?? 0)) * 28, z: (z - (mine.value?.z ?? 0)) * 28 };
    })
    .filter((c) => Math.abs(c.x) < 126 && Math.abs(c.z) < 126)
);
const support = computed(() =>
  readiness(
    buildings.placedBuildings,
    d.disabled,
    d.stored,
    useSupplyStore().food.admission,
    machine.powerGridStats.efficiency,
    useProductionStore().data.biology
  )
);
const stats = computed(() => {
  const s = support.value;
  return {
    Homes: s.homes,
    Jobs: s.jobs,
    Recreation: s.recreation,
    Water: s.water.toFixed(1) + ' L',
    Food: s.food.toFixed(1),
  };
});
</script>
<style scoped>
.ops {
  display: grid;
  gap: 12px;
  padding: 18px;
  background: #102033;
  border: 1px solid #345063;
  border-radius: 12px;
  color: #dbeaf2;
  font-size: 14px;
}
header,
.stats,
.row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 9px;
}
header {
  justify-content: space-between;
  font-weight: 700;
  letter-spacing: 0.04em;
  border-bottom: 1px solid #30485c;
  padding-bottom: 9px;
}
strong,
.stats b {
  color: #81ead9;
}
.stats {
  justify-content: space-between;
}
p,
span,
small {
  margin: 0;
  color: #adc4d4;
  line-height: 1.45;
}
button {
  background: #193649;
  color: #e8f5fc;
  border: 1px solid #436678;
  border-radius: 7px;
  padding: 9px 12px;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
button:hover:enabled,
button[aria-pressed='true'] {
  border-color: #83eddc;
  background: #205363;
}
button:disabled {
  opacity: 0.65;
  cursor: default;
}
button span,
small {
  display: block;
}
i {
  display: inline-block;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  margin-right: 6px;
}
.tree,
.directions,
.mine {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
}
.tree {
  grid-auto-flow: column;
  grid-template-rows: auto auto;
}
.mine {
  align-items: center;
}
svg {
  width: 100%;
  max-height: 250px;
}
.directions {
  margin-top: 10px;
}
.fleet {
  max-height: 185px;
  overflow: auto;
}
progress {
  width: 100%;
  accent-color: #83eddc;
}
@media (max-width: 580px) {
  .mine {
    grid-template-columns: 1fr;
  }
}

.ops {
  min-width: 0;
  box-sizing: border-box;
  overflow-wrap: anywhere;
}
.ops :deep(button),
.ops :deep(input),
.ops :deep(select) {
  max-width: 100%;
  box-sizing: border-box;
}
.ops :deep(button) {
  min-height: 44px;
  white-space: normal;
  overflow-wrap: anywhere;
}
.fleet button {
  min-width: 0;
  max-width: 100%;
}
@media (max-width: 420px) {
  .tree {
    grid-auto-flow: row;
    grid-template-columns: 1fr;
  }
}

.starter-aid > summary {
  min-height: 44px;
  padding: 10px 0;
  box-sizing: border-box;
  cursor: pointer;
}
.starter-aid-content {
  display: grid;
  gap: 12px;
  padding-top: 8px;
}
</style>

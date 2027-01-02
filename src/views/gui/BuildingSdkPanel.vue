<script setup lang="ts">
import { solarVisualStatus } from '@/services/SolarAnimation';
import { solarOperation } from '@/models/machines/SolarArray';
import { FLOODLIGHT } from '@/models/building/FloodlightSpec';
import { computed, ref } from 'vue';
import { lightingReading } from '@/stores/growLights';
import { lampKw } from '@/models/machines/GrowLights';
import { climateAt } from '@/models/MarsClimate';
import { worldPosition } from '@/models/machines/Spatial';
import WorldManager from '@/models/terrain/WorldManager';
import { tankCapacity } from '@/models/building/StructureUpgrades';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import { definitionForSite } from '@/models/machines/BuildingCapabilities';
import {
  getMachineDemandKw,
  getMachineGenerationKw,
  getMachineInternalPowerKw,
} from '@/models/machines/MachineSDK';
import { surveyIntakeCells } from '@/models/machines/Irrigation';
import { activeOreFrame } from '@/models/terrain/OreCoordinates';
import { useColonyStore } from '@/stores/colonyStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
import WorldBuildIcon from './WorldBuildIcon.vue';
const props = withDefaults(
  defineProps<{ site: PlacedBuildingData; mode?: 'overview' | 'actions' | 'power' }>(),
  { mode: 'overview' }
);
const machines = useMachineStore(),
  production = useProductionStore(),
  colony = useColonyStore();
const sky = computed(() =>
  climateAt(props.site.globalPosition ?? worldPosition(props.site, WorldManager.getSpatialOrigin()))
);
const def = computed(() => definitionForSite(props.site));
const lights = computed(() =>
  lampKw(props.site.blueprintId)
    ? lightingReading(props.site.id, props.site.blueprintId)
    : undefined
);
const powerMode = computed(() =>
  machines.getMachinePowerMode(props.site.id, props.site.blueprintId)
);
const powerSource = computed(() => {
  if (powerMode.value !== 'grid' || getMachineDemandKw(def.value) <= 0) return powerMode.value;
  const supplied =
    machines.powerDispatch.siteEfficiency?.get(props.site.id) ??
    machines.powerDispatch.gridEfficiency;
  return `Grid · ${Math.round(100 * supplied)}% supplied`;
});
const visibleStatus = computed(() => {
  const status = production.data.units[props.site.id]?.status;
  return status === 'Select recipe and batches' ? '' : status;
});
const actions = computed(() =>
  def.value.widgets
    .flatMap((w) => (w.type === 'action-buttons' ? w.actions : []))
    .filter((a) => !['toggle-power', 'dismantle'].includes(a.id))
);
const pending = ref(false),
  message = ref('');
const water = computed(() =>
  props.site.blueprintId === 'water_extractor_01'
    ? surveyIntakeCells(props.site, colony.data.spent, colony.waterContext()).find(
        (cell) => production.data.surveyEquipment?.waterSignals[activeOreFrame() + '/' + cell.key]
      )
    : undefined
);
async function act(id: string) {
  if (pending.value) return;
  const site = props.site;
  pending.value = true;
  try {
    const result = await machines.runMachineAction(id, site.id, site.blueprintId);
    if (props.site.id === site.id) message.value = result;
  } finally {
    pending.value = false;
  }
}
</script>
<template>
  <section class="building-sdk" data-testid="building-sdk-panel">
    <template v-if="mode !== 'actions'">
      <p v-if="mode === 'overview' && site.blueprintId !== FLOODLIGHT.id">
        {{
          site.blueprintId === 'water_tank_01'
            ? `Stores up to ${tankCapacity(site)} L of utility water. Upgrade for more capacity, or bottle water for crafting.`
            : def.subtitle
        }}
      </p>
      <dl aria-label="Station power">
        <div v-if="getMachineGenerationKw(def)">
          <dt>Generation</dt>
          <dd>
            {{ +(machines.powerDispatch.generationKw.get(site.id) ?? 0).toFixed(2) }} /
            {{ getMachineGenerationKw(def) }} kW
          </dd>
        </div>
        <div v-if="site.blueprintId === 'solar_array_01'">
          <dt>
            {{
              solarVisualStatus(site.id) ??
              solarOperation(sky, machines.isMachineEnabled(site.id)).label
            }}
          </dt>
          <dd>Dust {{ Math.round(100 * sky.dust) }}%</dd>
        </div>
        <div v-if="site.blueprintId === 'wind_turbine_01'">
          <dt>{{ sky.valleyWind ? 'Valley wind' : 'Wind' }}</dt>
          <dd>{{ sky.windMps.toFixed(1) }} m/s</dd>
        </div>
        <div v-if="getMachineDemandKw(def)">
          <dt>{{ lights ? 'Power supplied' : 'Demand' }}</dt>
          <dd>
            {{
              lights?.power ??
              (machines.isMachineEnabled(site.id) ? getMachineDemandKw(def) : 0) + ' kW'
            }}
          </dd>
        </div>
        <div v-if="lights">
          <dt>{{ site.blueprintId === FLOODLIGHT.id ? 'Beam' : 'Canopy' }}</dt>
          <dd>{{ lights.label }}</dd>
        </div>
        <div v-if="getMachineInternalPowerKw(def)">
          <dt>Auxiliary capacity</dt>
          <dd>
            {{ getMachineInternalPowerKw(def) }} kW ·
            {{ powerMode === 'auxiliary' ? 'Active' : 'Inactive · ' + powerMode }}
          </dd>
        </div>
        <div v-if="mode !== 'power' && site.blueprintId !== FLOODLIGHT.id">
          <dt>Power source</dt>
          <dd>
            {{
              ['water_tank_01', 'pipe_joint_01'].includes(site.blueprintId)
                ? 'Passive · no power required'
                : powerSource
            }}
          </dd>
        </div>
      </dl>
      <p v-if="water" data-testid="inspector-water-reserve">
        Best surveyed lens in reach · {{ water.left.toFixed(1) }} / {{ water.capacity }} L.
        Extraction requires power; depleted lenses do not refill.
      </p>
      <p v-else-if="site.blueprintId === 'water_extractor_01'">
        Scan nearby ground to see water in reach.
      </p>
      <p v-if="mode === 'overview' && visibleStatus" role="status">
        {{ visibleStatus }}
      </p>
    </template>
    <template v-if="mode !== 'power'">
      <div v-if="actions.length" class="sdk-actions">
        <button
          v-for="action in actions"
          :key="action.id"
          type="button"
          :disabled="pending"
          :title="action.description"
          @click="act(action.id)"
        >
          <WorldBuildIcon name="play" />{{ action.label }}
        </button>
      </div>
      <p v-if="message" role="status">{{ message }}</p>
    </template>
  </section>
</template>
<style scoped>
.building-sdk {
  min-width: 0;
  display: grid;
  gap: 10px;
}
.building-sdk p {
  margin: 0;
  overflow-wrap: anywhere;
}
dl {
  margin: 0;
  display: grid;
  gap: 5px;
}
dl > div {
  display: flex;
  justify-content: space-between;
  gap: 10px;
}
dt {
  color: #adc9d5;
}
dd {
  margin: 0;
}
.sdk-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}
button {
  min-width: 44px;
  min-height: 44px;
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
  display: flex;
  align-items: center;
  gap: 6px;
}
</style>

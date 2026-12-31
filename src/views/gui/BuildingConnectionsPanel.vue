<script setup lang="ts">
import { gases } from '@/models/machines/PipeMedia';
import { waterHubStatus } from '@/models/machines/WaterPresentation';
import { computed } from 'vue';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { useProductionStore } from '@/stores/productionStore';
import { useSitePlanStore } from '@/stores/sitePlanStore';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import {
  PIPE,
  TANK,
  EXTRACTOR,
  FARM,
  SEEDER,
  HOSE_RANGE,
  separation,
} from '@/models/machines/Irrigation';
import IconSelect, { type IconSelectOption } from './IconSelect.vue';
import type { LineKind } from '@/models/building/SitePlan';
import { buildingConnections } from '@/models/machines/BuildingCapabilities';
import WorldBuildIcon from './WorldBuildIcon.vue';
const props = defineProps<{ site: PlacedBuildingData }>();
defineEmits<{ connect: [kind: LineKind, source: boolean, item?: string] }>();
const buildings = useBuildingStore(),
  machines = useMachineStore(),
  colony = useColonyStore(),
  plan = useSitePlanStore(),
  production = useProductionStore(),
  glance = useMachineGlanceStore();
const circuit = computed(() => machines.irrigation.get(props.site.id));
const tankPipes = computed(() =>
  plan.lines.filter(
    (l) =>
      l.kind === 'pipe' &&
      l.item === 'water' &&
      (l.from === props.site.id || l.to === props.site.id)
  )
);

const consumer = computed(() => [FARM, SEEDER].includes(props.site.blueprintId));
const dedicated = computed(() =>
  plan.lines.some(
    (l) => l.kind === 'pipe' && l.item === 'water' && !l.paused && l.to === props.site.id
  )
);
const sources = computed(() =>
  buildings.placedBuildings.filter(
    (s) =>
      s.id !== props.site.id &&
      [PIPE, TANK, EXTRACTOR].includes(s.blueprintId) &&
      separation(s.position, props.site.position) <= HOSE_RANGE
  )
);
import { useWaterInlet } from './useWaterInlet';
const {
  selected: selected,
  busy: inletBusy,
  error: inletError,
} = useWaterInlet(() => props.site.id);
const options = computed<IconSelectOption[]>(() => [
  { value: '', label: 'Automatic · nearest enabled', icon: 'pipe' },
  ...(selected.value && !sources.value.some((s) => s.id === selected.value)
    ? [
        {
          value: String(selected.value),
          label: 'Saved inlet unavailable',
          description: 'Choose another source or Automatic',
          icon: 'warning' as const,
          disabled: true,
        },
      ]
    : []),
  ...sources.value.map((s) => ({
    value: s.id,
    label: colony.data.names[s.id] || BuildRegistry.getById(s.blueprintId)?.name || s.id,
    description: separation(s.position, props.site.position).toFixed(1) + ' m',
    item: 'water',
  })),
]);
const ports = computed(() => buildingConnections(props.site));
const gasPorts = computed(() =>
  ports.value.filter((port) => port.kind === 'pipe' && port.item && port.item in gases)
);
const groupedGases = computed(() => gasPorts.value.length > 2);
const directPorts = computed(() =>
  ports.value.filter((port) => !groupedGases.value || !gasPorts.value.includes(port))
);
const refineryFeeds = computed(() =>
  plan.lines.filter((l) => l.kind === 'pipe' && l.item === 'water' && l.to === props.site.id)
);
const refineryWater = computed(() => production.data.units[props.site.id]?.stock.water ?? 0);
function sourceName(id: string) {
  const source = buildings.placedBuildings.find((s) => s.id === id);
  return (
    colony.data.names[id] ||
    (source && BuildRegistry.getById(source.blueprintId)?.name) ||
    'Unknown source'
  );
}
</script>
<template>
  <section aria-label="Building connections">
    <slot />
    <section
      v-if="circuit"
      :data-testid="site.blueprintId === SEEDER ? undefined : 'irrigation'"
      aria-label="Water network"
    >
      <h3>Water network</h3>
      <p v-if="site.blueprintId === TANK">
        {{ (colony.data.stored[site.id] ?? 0).toFixed(2) }} L stored · {{ tankPipes.length }}
        {{ tankPipes.length === 1 ? 'pipe' : 'pipes' }} connected
      </p>
      <p v-else-if="site.blueprintId === PIPE">
        {{ waterHubStatus(site.id, site.blueprintId, circuit, plan.lines) }} ·
        {{ tankPipes.length }} {{ tankPipes.length === 1 ? 'pipe' : 'pipes' }} connected
      </p>
      <p v-else>
        {{ circuit.status }} · {{ circuit.litresPerMinute.toFixed(2) }} L/min ·
        {{ circuit.clients }} consumers
      </p>
      <template v-if="consumer"
        ><p v-if="dedicated">
          Dedicated pipe controls this inlet. Edit or pause that pipe to restore automatic routing.
        </p>
        <IconSelect
          v-else
          v-model="selected"
          label="Water inlet"
          :options="options"
          :busy="inletBusy"
        />
        <p v-if="inletError" role="alert">{{ inletError }}</p>
        <p>Each water span reaches {{ HOSE_RANGE }} m.</p></template
      >
    </section>
    <section
      v-if="site.blueprintId === 'refinery_01'"
      aria-label="Refinery water supply"
      data-testid="refinery-water-supply"
    >
      <h3>Water supply</h3>
      <template v-if="refineryFeeds.length">
        <p>{{ refineryWater }} L buffered</p>
        <template v-for="line in refineryFeeds" :key="line.id">
          <p v-if="['blocked', 'paused'].includes(glance.network.lines.get(line.id)?.state || '')">
            From {{ sourceName(line.from) }} · {{ glance.network.lines.get(line.id)?.label }} ·
            {{
              line.paused
                ? 'Aim at this pipe in the world to resume it.'
                : glance.network.lines.get(line.id)?.detail
            }}
          </p>
        </template>
      </template>
      <p v-else>Connect a Water Extractor, Water Tank or water junction to the water inlet.</p>
      <p>Wet batches draw 1 L automatically; ore uses none.</p>
    </section>
    <p v-else>Choose an inlet or outlet, then connect it in the world.</p>
    <div class="ports">
      <button
        v-for="(port, index) in directPorts"
        :key="index"
        @click="$emit('connect', port.kind, port.source, port.item)"
      >
        <WorldBuildIcon :name="port.kind" />{{ port.label }}
      </button>
    </div>
    <details v-if="groupedGases" class="gas-ports">
      <summary><WorldBuildIcon name="pipe" />Gas pipes</summary>
      <div class="ports">
        <button
          v-for="port in gasPorts"
          :key="port.label"
          @click="$emit('connect', port.kind, port.source, port.item)"
        >
          <WorldBuildIcon :name="port.kind" />{{ port.label }}
        </button>
      </div>
    </details>
  </section>
</template>
<style scoped>
.ports {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
p {
  color: #b4ccd8;
  line-height: 1.4;
}
button,
summary {
  box-sizing: border-box;
  cursor: pointer;
  min-width: 44px;
  min-height: 44px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px;
  white-space: normal;
  color: #d5edf3;
  background: #163342;
  border: 1px solid #426b7a;
  border-radius: 6px;
}
button:hover,
button:focus-visible,
summary:hover,
summary:focus-visible {
  border-color: #8adbe9;
}
.gas-ports {
  margin-top: 8px;
}
.gas-ports summary {
  width: fit-content;
}
.gas-ports summary::after {
  content: '▾';
}
.gas-ports[open] summary::after {
  content: '▴';
}
.gas-ports .ports {
  margin-top: 8px;
}
svg {
  width: 20px;
  flex: none;
}
</style>

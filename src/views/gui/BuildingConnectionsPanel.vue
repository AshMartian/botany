<script setup lang="ts">
import { computed } from 'vue';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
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
import IconSelect, { type IconSelectOption, type IconSelectValue } from './IconSelect.vue';
import type { LineKind } from '@/models/building/SitePlan';
import { buildingConnections } from '@/models/machines/BuildingCapabilities';
import WorldBuildIcon from './WorldBuildIcon.vue';
const props = defineProps<{ site: PlacedBuildingData }>();
const emit = defineEmits<{ connect: [kind: LineKind, source: boolean, item?: string] }>();
const buildings = useBuildingStore(),
  machines = useMachineStore(),
  colony = useColonyStore(),
  plan = useSitePlanStore();
const circuit = computed(() => machines.irrigation.get(props.site.id));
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
const selected = computed<IconSelectValue>({
  get: () => colony.data.inlets[props.site.id] ?? '',
  set(value) {
    if (value) colony.data.inlets[props.site.id] = String(value);
    else delete colony.data.inlets[props.site.id];
  },
});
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
</script>
<template>
  <section aria-label="Building connections">
    <slot />
    <section v-if="circuit" data-testid="irrigation" aria-label="Water network">
      <h3>Water network</h3>
      <p>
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
          @change="colony.save()"
        />
        <p>Each water span reaches {{ HOSE_RANGE }} m.</p></template
      >
    </section>
    <p>
      Choose an inlet or outlet, then connect it in the world. Stock stays in its current buffer
      until transported.
    </p>
    <div class="ports">
      <button
        v-for="(port, index) in ports"
        :key="index"
        @click="$emit('connect', port.kind, port.source, port.item)"
      >
        <WorldBuildIcon :name="port.kind" />{{ port.label }}
      </button>
    </div>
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
button {
  min-width: 44px;
  min-height: 44px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px;
  white-space: normal;
}
svg {
  width: 20px;
  flex: none;
}
</style>

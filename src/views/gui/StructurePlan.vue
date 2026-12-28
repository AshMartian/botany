<script setup lang="ts">
import { computed, ref, toRaw } from 'vue';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { forkKey } from '@/models/machines/BranchFlow';
import { gasPipe, gases, isGas } from '@/models/machines/PipeMedia';
import { stationName } from '@/models/machines/ConnectionReadout';
import { bufferCapacity, productionItemIds, usedCapacity } from '@/models/machines/Production';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import { kinds, port, type LineKind, type SiteLine } from '@/models/building/SitePlan';
import type { ConstructionView } from '@/services/ConstructionView';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useSitePlanStore } from '@/stores/sitePlanStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useMachineStore } from '@/stores/machineStore';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { useProductionStore } from '@/stores/productionStore';
import { structureFeatures, pipeMedia, approach } from './structureFeatures';
import SpatialEditor from './SpatialEditor.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import WorldStation from './WorldStation.vue';
import HaulerDispatch from './HaulerDispatch.vue';
import ServicePanel from './ServicePanel.vue';
import TradePanel from './TradePanel.vue';
import ExcavatorWorkPanel from './ExcavatorWorkPanel.vue';
import UtilityPanel from './UtilityPanel.vue';
import BiologyPanel from './BiologyPanel.vue';
import TransitDesigner from './TransitDesigner.vue';
import BranchControls from './BranchControls.vue';
import IconSelect from './IconSelect.vue';

const props = defineProps<{
  site: PlacedBuildingData;
  view: ConstructionView;
  surface: HTMLElement;
  revision: number;
}>();
const emit = defineEmits<{
  back: [];
  console: [];
  connect: [kind: LineKind, source: boolean, item?: string];
  edit: [line: SiteLine];
  haul: [];
  fit: [];
}>();
const colony = useColonyStore(),
  machines = useMachineStore(),
  buildings = useBuildingStore();
const plan = useSitePlanStore(),
  production = useProductionStore(),
  glance = useMachineGlanceStore();
const selected = ref('');
defineExpose({ selected });
const id = computed(() => props.site.blueprintId);
const unit = computed(() => production.data.units[props.site.id]);
const enabled = computed(() => machines.isMachineEnabled(props.site.id));
const status = computed(() =>
  enabled.value
    ? unit.value?.status ||
      machines.irrigation.get(props.site.id)?.status ||
      machines.getMachinePowerMode(props.site.id, id.value)
    : 'Paused'
);
const lines = computed(() =>
  plan.lines.filter((l) => l.from === props.site.id || l.to === props.site.id)
);
const points = computed(() =>
  structureFeatures(props.site).map((point) => {
    const kind = kinds.find((k) => k === point.id);
    if (kind) {
      const ports = lines.value.filter((l) => l.kind === kind);
      if (ports.length === 1) {
        const line = ports[0];
        const other = buildings.placedBuildings.find(
          (s) => s.id === (line.from === props.site.id ? line.to : line.from)
        );
        if (other) Object.assign(point, approach(props.site, other, line));
      }
      if (ports.length) {
        const ids = new Set(ports.map((line) => line.id));
        const meshes = toRaw(window.scene)?.meshes?.filter(
          (m) => m.isVisible && m.isEnabled() && ids.has(m.metadata?.siteLineId)
        );
        if (meshes?.length) point.meshes = meshes;
      }
      const paused = ports.filter((l) => l.paused).length;
      point.detail = paused
        ? paused + ' paused'
        : ports.length
          ? ports.length + ' connected'
          : 'Connect';
    } else if (point.id === 'cargo') {
      point.detail = usedCapacity(unit.value) + ' / ' + bufferCapacity(id.value);
    } else if (point.id === 'service') {
      point.detail = (unit.value?.condition ?? 100).toFixed() + '%';
    }
    return point;
  })
);
const kind = computed(() => kinds.find((k) => k === selected.value));
const connected = computed(() => lines.value.filter((l) => l.kind === kind.value));
const forks = computed(() => {
  const groups = new Map<string, SiteLine[]>();
  for (const line of connected.value) {
    if (line.from !== props.site.id) continue;
    const key = forkKey(line);
    const group = groups.get(key) ?? [];
    group.push(line);
    groups.set(key, group);
  }
  return [...groups.values()].filter((group) => group.length > 1 || group.some((l) => l.split));
});
const cargo = ref(''),
  fluid = ref('');
const choices = computed(() => {
  if (kind.value === 'pipe') {
    const line = connected.value[0];
    if (id.value === 'pipe_joint_01' && line) return [gasPipe(line) ? line.item : 'water'];
    return pipeMedia(id.value);
  }
  if (kind.value !== 'belt') return [];
  if (id.value === 'rover_pad_01') return ['maintenance_kit'];
  return productionItemIds()
    .slice()
    .sort((a, b) => (unit.value?.stock[b] ?? 0) - (unit.value?.stock[a] ?? 0));
});
const item = computed(() => {
  const chosen = kind.value === 'pipe' ? fluid.value : cargo.value;
  const existing = connected.value[0]?.item;
  if (choices.value.includes(chosen)) return chosen;
  return choices.value.includes(existing) ? existing : choices.value[0];
});
function changeItem(value: string | number | boolean) {
  if (kind.value === 'pipe') fluid.value = String(value);
  else cargo.value = String(value);
}
const directions = computed(() => {
  const k = kind.value;
  if (!k) return [];
  // Farms and seeders have one inlet. Always offer editing it instead of starting an invalid duplicate.
  if (k === 'pipe' && connected.value.some(l => !gasPipe(l)) && !port(k, id.value, true, item.value)) return [];
  return [false, true].filter((source) => port(k, id.value, source, item.value));
});
function endpoint(line: SiteLine) {
  const from = line.from === props.site.id;
  const other = buildings.placedBuildings.find((s) => s.id === (from ? line.to : line.from));
  const signal = glance.network.lines.get(line.id);
  const direction =
    line.kind === 'pipe' && !gasPipe(line) && !signal?.speed
      ? '↔'
      : from !== !!signal?.reverse
        ? 'To'
        : 'From';
  const material =
    line.kind === 'belt'
      ? getItemDisplayName(line.item)
      : gasPipe(line)
        ? gases[line.item].name
        : '';
  return (
    (material ? material + ' · ' : '') +
    direction +
    ' ' +
    (other ? stationName(other, colony.data.names) : 'Missing station')
  );
}
const error = ref('');
async function toggle(line: SiteLine) {
  error.value = '';
  if (!(await plan.changeLine(line.id, false, { ...line }))) error.value = plan.message;
}
</script>
<template>
  <SpatialEditor
    v-model="selected"
    :site="site"
    :view="view"
    :surface="surface"
    :revision="revision"
    :points="points"
    :clear-radius="BuildRegistry.getById(id)?.footprintRadius ?? 2"
    labels="all"
    :title="stationName(site, colony.data.names)"
    @back="emit('back')"
  >
    <template #actions>
      <button
        class="tool"
        type="button"
        :aria-label="enabled ? 'Pause station' : 'Resume station'"
        :title="enabled ? 'Pause station' : 'Resume station'"
        @click="machines.toggleMachineEnabled(site.id)"
      >
        <WorldBuildIcon :name="enabled ? 'pause' : 'play'" />
      </button>
      <button
        class="tool"
        type="button"
        aria-label="Full console"
        title="Full console"
        @click="emit('console')"
      >
        <WorldBuildIcon name="console" />
      </button>
    </template>
    <template #before
      ><small class="state">{{ status }}</small></template
    >
    <div class="feature" data-testid="structure-plan" :data-feature="selected">
      <KeepAlive>
        <WorldStation
          v-if="selected === 'recipe' || selected === 'cargo'"
          :key="selected"
          :site="site"
          :feature="selected"
          @connect="(k, source, resource) => emit('connect', k, source, resource)"
          @console="emit('console')"
        />
      </KeepAlive>
      <HaulerDispatch
        v-if="selected === 'dispatch'"
        :id="site.id"
        @haul="emit('haul')"
        @fit="emit('fit')"
      />
      <TradePanel v-else-if="selected === 'trade'" :site-id="site.id" />
      <ExcavatorWorkPanel v-else-if="selected === 'excavate'" :site-id="site.id" />
      <UtilityPanel v-else-if="selected === 'water'" :site-id="site.id" />
      <ServicePanel v-else-if="selected === 'service'" :site-id="site.id" />
      <BiologyPanel v-else-if="selected === 'biology'" :id="site.id" />
      <TransitDesigner v-else-if="selected === 'transit'" :site="site" />
      <div v-else-if="kind" class="ports">
        <IconSelect
          v-if="choices.length > 1"
          :label="kind === 'belt' ? 'Conveyor item' : 'Pipe fluid'"
          :model-value="item"
          :options="
            choices.map((resource) => ({
              value: resource,
              item: resource,
              label: isGas(resource) ? gases[resource].name : getItemDisplayName(resource),
              description: kind === 'belt' ? (unit?.stock[resource] ?? 0) + ' here' : undefined,
            }))
          "
          @change="changeItem"
        />
        <strong v-else-if="choices.length === 1">{{ getItemDisplayName(item) }}</strong>
        <div class="actions create" v-if="directions.length">
          <button
            class="tool"
            v-for="source in directions"
            :key="String(source)"
            :disabled="plan.pending"
            @click="emit('connect', kind, source, item)"
          >
            <WorldBuildIcon :name="source ? 'collect' : 'load'" />{{
              source ? 'Add outlet' : 'Add supply'
            }}
          </button>
        </div>
        <div class="actions" v-for="line in connected" :key="line.id">
          <button class="tool endpoint" :disabled="plan.pending" @click="emit('edit', line)">
            <WorldBuildIcon :name="line.kind" />
            <span
              >{{ endpoint(line)
              }}<small>{{
                line.paused
                  ? 'Paused'
                  : glance.network.lines.get(line.id)?.label || line.status || 'Checking'
              }}</small></span
            >
          </button>
          <button
            class="tool"
            :disabled="plan.pending || !production.ready"
            :aria-label="(line.paused ? 'Resume ' : 'Pause ') + endpoint(line)"
            @click="toggle(line)"
          >
            <WorldBuildIcon :name="line.paused ? 'play' : 'pause'" />
          </button>
        </div>
        <small v-if="error" role="alert">{{ error }}</small>
        <BranchControls
          v-for="group in forks"
          :key="group.map((l) => l.id).join()"
          :lines="group"
        />
      </div>
    </div>
  </SpatialEditor>
</template>
<style scoped>
.feature,
.ports {
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}
.actions {
  display: flex;
  gap: 6px;
}
.tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 44px;
  min-width: 44px;
  background: #153445;
  border: 1px solid #50758a;
  border-radius: 7px;
  color: #d7eff8;
  cursor: pointer;
  font: inherit;
}
.tool:not(:disabled):hover {
  border-color: #76ecff;
  color: #76ecff;
}
.tool:disabled {
  opacity: 0.5;
  cursor: default;
}
.actions .endpoint,
.actions.create .tool {
  flex: 1;
}
.tool.endpoint {
  justify-content: flex-start;
  text-align: left;
  overflow-wrap: anywhere;
}
.endpoint small {
  display: block;
}
.state,
.endpoint small {
  color: #9ccfdd;
}
</style>

<script setup lang="ts">
import { planningSites } from '@/models/machines/Worksite';
import WorldManager from '@/models/terrain/WorldManager';
import { gasPipe, gases } from '@/models/machines/PipeMedia';
import { computed, ref } from 'vue';
import { useProductionStore } from '@/stores/productionStore';
import { useSitePlanStore } from '@/stores/sitePlanStore';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import type { SiteLine } from '@/models/building/SitePlan';
import { stationName } from '@/models/machines/ConnectionReadout';
import InfoTooltip from './InfoTooltip.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{ hub: string; kind: 'wire' | 'pipe' | 'belt' }>();
defineEmits<{ (e: 'branch', merge: boolean): void; (e: 'edit', line: SiteLine): void }>();
const plan = useSitePlanStore(),
  buildings = useBuildingStore(),
  glance = useMachineGlanceStore(),
  colony = useColonyStore();
const error = ref('');
const gas = computed(() => {
  const l = plan.lines.find((l) => gasPipe(l) && (l.from === props.hub || l.to === props.hub));
  return l && gasPipe(l) ? gases[l.item] : undefined;
});
const sites = computed(() =>
  props.kind === 'belt'
    ? planningSites(
        useProductionStore().data,
        buildings.placedBuildings,
        WorldManager.getSpatialOrigin()
      )
    : buildings.placedBuildings
);
const branches = computed(() =>
  plan.lines
    .filter((l) => l.kind === props.kind && (l.from === props.hub || l.to === props.hub))
    .map((line) => {
      const other = sites.value.find(
        (s) => s.id === (line.from === props.hub ? line.to : line.from)
      );
      const signal = glance.network.lines.get(line.id);
      const out = (line.from === props.hub) !== !!signal?.reverse;
      return {
        line,
        signal,
        other: other ? stationName(other, colony.data.names) : 'Missing station',
        direction:
          props.kind === 'pipe' && !gas.value && !signal?.speed ? '↔' : out ? 'To' : 'From',
      };
    })
);
async function toggle(line: SiteLine) {
  error.value = '';
  if (!(await plan.changeLine(line.id, false, { ...line }))) error.value = plan.message;
}
</script>
<template>
  <section class="branches" aria-label="Junction connections">
    <div class="add">
      <button :disabled="plan.pending" @click="$emit('branch', false)">
        <WorldBuildIcon name="load" />Add outlet
      </button>
      <button :disabled="plan.pending" @click="$emit('branch', true)">
        <WorldBuildIcon name="collect" />Add supply
      </button>
    </div>
    <p v-if="!branches.length">Choose a supply to feed this junction, then add an outlet.</p>
    <details v-if="branches.length" :open="branches.length < 3">
      <summary>Connections · {{ branches.length }}</summary>
      <div v-for="b in branches" :key="b.line.id" class="arm" :data-branch="b.line.id">
        <button
          class="open"
          :class="b.signal?.state"
          :disabled="plan.pending"
          @click="$emit('edit', b.line)"
        >
          <span>{{ b.direction }} {{ b.other }}</span>
          <strong>{{ b.signal?.label ?? 'Checking' }}</strong>
        </button>
        <button
          :disabled="plan.pending"
          :aria-label="b.line.paused ? 'Resume' : 'Pause'"
          :title="b.line.paused ? 'Resume' : 'Pause'"
          @click="toggle(b.line)"
        >
          <WorldBuildIcon :name="b.line.paused ? 'play' : 'pause'" />
        </button>
      </div>
      <InfoTooltip
        label="Connection help"
        :text="
          gas
            ? 'One gas per junction. Supply from storage, a replicator or a factory.'
            : kind === 'pipe'
              ? 'Automatic hoses can take over when a pipe pauses.'
              : 'Select a branch to change its route. Connected sources share demand.'
        "
      />
    </details>
    <p v-if="error" role="alert">{{ error }}</p>
  </section>
</template>
<style scoped>
.branches {
  display: grid;
  gap: 8px;
  min-width: 0;
}
.branches p {
  margin: 0;
  line-height: 1.4;
}
.branches summary {
  cursor: pointer;
  min-height: 44px;
  line-height: 44px;

  font-size: 16px;
}
.branches p {
  font-size: 13px;
  color: #b4ced7;
}
.add,
.arm {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.arm {
  margin-bottom: 5px;
  grid-template-columns: minmax(0, 1fr) auto;
}
.branches button {
  white-space: normal;
  overflow-wrap: anywhere;
  min-width: 0;
}
.branches .arm button {
  min-width: 44px;
}
.branches .open {
  display: grid;
  gap: 3px;
  text-align: left;
  justify-content: start;
  border-left: 3px solid var(--state);
  --state: #80c8f8;
}
.open strong {
  color: var(--state);
  font-size: 12px;
}
.open.running {
  --state: #69ffd0;
}
.open.blocked {
  --state: #ffb856;
}
.open.paused {
  --state: #c3a3ff;
}
</style>

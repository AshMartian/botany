<template>
  <MachineJobPanel
    v-if="site && !unit?.borer"
    data-testid="excavator-work-panel"
    aria-label="Terr-C collection"
  >
    <p v-if="!production.ready">Loading saved collection targets…</p>

    <div class="work-order">
      <IconSelect
        :model-value="savedTarget"
        label="Collection target"
        :options="targetOptions"
        :disabled="!production.ready || saving || locked"
        :busy="assigning"
        @change="assign"
        data-testid="excavator-resource-target"
      />
      <p v-if="assigning" role="status">Switching target…</p>
      <p v-else-if="targetError" role="alert" class="notice">{{ targetError }}</p>
      <p v-if="unit && bufferFull" class="notice" data-testid="excavator-ore-full">
        Full {{ stockSize(unit.stock) }} / {{ bufferCapacity('excavator_01') }} · Collect in
        Inventory
      </p>
      <p v-if="selectedOre?.assignable && !locked" data-testid="excavator-ore-summary">
        <template v-if="selectedOre.deposit.id !== unit?.oreDepositId">Next vein · </template>
        {{ selectedOre.distance?.toFixed(1) }} m away · {{ selectedOre.burialDepth.toFixed(1) }} m
        deep
      </p>
      <p v-if="rows.length" class="ore-overlay-key">Terrain outlines: cyan selected · amber in reach · gray out of reach. Blue ring: home.</p>
      <p v-if="targetHint" data-testid="excavator-target-hint">{{ targetHint }}</p>
      <div v-if="selectedOre?.assignable || !props.siteId" class="target-actions">
        <button
          v-if="selectedOre?.assignable"
          type="button"
          @click="markOreSurface(selectedOre.deposit)"
        >
          <WorldBuildIcon name="pin" />Mark vein surface
        </button>
        <button v-if="!props.siteId" type="button" @click="openSurvey">
          <WorldBuildIcon name="survey" />View discoveries
        </button>
      </div>
    </div>
    <form v-if="!unit?.oreDepositId && !locked" class="work-order" @submit.prevent="save">
      <p data-testid="excavator-rubble-credit">
        {{ rubbleCredit.toFixed(2) }} m³ loose rock · 4 m³ per Regolith
      </p>
      <IconSelect
        v-model="mode"
        label="Excavation pattern"
        :options="patternOptions"
        :disabled="!production.ready || busyHere"
        data-testid="excavator-work-mode"
      />
      <p v-if="mode === 'quarry' && unit?.quarryPlan">
        Planned quarry · boundary and depth in Manage
      </p>
      <QuantityControl
        v-else
        v-model="yaw"
        label="Heading (degrees)"
        :min="0"
        :max="359"
        :step="1"
        :increments="[15, 45, 90]"
        :disabled="!production.ready || busyHere"
        required
        data-testid="excavator-work-heading"
      />
      <p v-if="mode !== 'quarry' || !unit?.quarryPlan">
        0° north · 90° east · 180° south · 270° west.
      </p>
      <template v-if="mode === 'tunnel'">
        <label for="excavator-work-pitch"
          >Down angle · {{ pitch }}°<input
            id="excavator-work-pitch"
            v-model.number="pitch"
            type="range"
            min="0"
            max="60"
            step="1"
            :aria-valuetext="`${pitch} degrees downward`"
            :disabled="busyHere"
        /></label>
        <p>Starts 4 m away · up to 24 m long</p>
      </template>

      <button
        type="submit"
        :disabled="!production.ready || busyHere"
        data-testid="save-excavator-work-order"
      >
        <WorldBuildIcon :name="mode === 'tunnel' ? 'auger' : 'terrain'" />
        {{ saving ? 'Restarting…' : mode === 'tunnel' ? 'Restart tunnel' : 'Restart quarry' }}
      </button>
    </form>
    <p v-if="feedback" class="work-feedback" role="status" aria-live="polite">{{ feedback }}</p>
  </MachineJobPanel>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { backhoeYaw, rubbleWorkKey } from '@/models/terrain/BackhoeWorkPlan';
import { activeOreFrame } from '@/models/terrain/OreCoordinates';
import { excavationSitePoint } from '@/services/ExcavationRoots';

import MachineJobPanel from './MachineJobPanel.vue';
import IconSelect, { type IconSelectOption, type IconSelectValue } from './IconSelect.vue';
import QuantityControl from './QuantityControl.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import { useColonyStore } from '@/stores/colonyStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
import { bufferCapacity, stockSize } from '@/models/machines/Production';
import { oreItemName, oreTargetHint } from '@/models/machines/OreSurveyPresentation';
import { drillOrigin, groupedOreTargets } from '@/models/machines/OreTargets';
import { terrCWorkSite } from '@/models/machines/TerrCLocal';
import WorldManager from '@/models/terrain/WorldManager';
import { markOreSurface, useKnownOre } from './useOreSurvey';
import { requestMachineSection } from './hubNavigation';
const machines = useMachineStore(),
  colony = useColonyStore(),
  buildings = useBuildingStore(),
  production = useProductionStore();
const props = defineProps<{ siteId?: string }>();
const site = computed(() =>
  buildings.placedBuildings.find(
    (s) => s.id === (props.siteId ?? machines.activeBuildingId) && s.blueprintId === 'excavator_01'
  )
);
const unit = computed(() => (site.value ? production.data.units[site.value.id] : undefined));
const savedPlan = computed(() => unit.value?.excavationPlan);
const rubbleCredit = computed(() =>
  site.value
    ? (production.data.excavation?.autoRemainder?.[
        unit.value?.quarryPlan &&
        unit.value.excavationPlan?.mode !== 'tunnel' &&
        unit.value.excavationResourceKey
          ? 'quarry:' + unit.value.excavationResourceKey
          : rubbleWorkKey(excavationSitePoint(site.value), activeOreFrame())
      ] ?? 0)
    : 0
);
const rows = useKnownOre(() =>
  site.value
    ? drillOrigin(terrCWorkSite(site.value, unit.value, WorldManager.getSpatialOrigin()))
    : null
);
const mode = ref<'quarry' | 'tunnel'>('quarry'),
  yaw = ref(0),
  pitch = ref(25),
  saving = ref(false),
  assigning = ref(false),
  targetError = ref(''),
  feedback = ref('');
const locked = computed(() => !!(unit.value?.goalDrill || unit.value?.drill?.item));
const busyHere = computed(() => saving.value || assigning.value || locked.value);
const savedOre = computed(() =>
  rows.value.find((row) => row.deposit.id === unit.value?.oreDepositId)
);
const groups = computed(() => groupedOreTargets(rows.value, unit.value?.oreDepositId));
const savedTarget = computed(() => {
  if (!unit.value?.oreDepositId) return '';
  const current = savedOre.value;
  if (!current) return 'unavailable';
  const item = current.deposit.itemId;
  // Depletion advances automatically. A stranded nonempty vein needs an explicit
  // replacement, even if the reachable alternative supplies the same resource.
  if (
    current.remaining &&
    !current.assignable &&
    groups.value.some((g) => g.itemId === item && g.count)
  )
    return 'unavailable';
  return item;
});
const selectedGroup = computed(() =>
  groups.value.find((group) => group.itemId === savedTarget.value)
);
const selectedOre = computed(() => selectedGroup.value?.target);
const patternOptions: IconSelectOption[] = [
  {
    value: 'quarry',
    label: 'Quarry',
    description: 'Up to 6 m deep',
    icon: 'terrain',
  },
  {
    value: 'tunnel',
    label: 'Tunnel',
    description: 'Follow a chosen heading underground',
    icon: 'auger',
  },
];
function restartHint(value: string) {
  return unit.value?.progress && value !== savedTarget.value ? ' · Restarts cycle' : '';
}
const targetOptions = computed<IconSelectOption[]>(() => [
  {
    value: '',
    label: 'Local regolith',
    description: 'Quarry or tunnel' + restartHint(''),
    item: 'regolith',
  },
  ...(savedTarget.value && !selectedOre.value
    ? [
        {
          value: savedTarget.value,
          label: 'Saved vein unavailable',
          icon: 'warning' as const,
          disabled: true,
        },
      ]
    : []),
  ...groups.value.map(({ itemId, count, remaining, target }) => ({
    value: itemId,
    label: oreItemName(itemId),
    item: itemId,
    disabled: !target.assignable,
    description: count
      ? remaining +
        ' left · ' +
        count +
        (count === 1 ? ' vein in range' : ' veins in range') +
        restartHint(itemId)
      : target.state === 'exhausted'
        ? '0 left · 0 veins in range'
        : 'No veins in reach · 6–24 m',
  })),
]);
const bufferFull = computed(
  () => stockSize(unit.value?.stock ?? {}) >= bufferCapacity('excavator_01')
);
const targetHint = computed(() => {
  const u = unit.value;
  if (u?.goalDrill && production.data.units[u.goalDrill.owner]?.goal?.remaining) {
    const owner = colony.data.names[u.goalDrill.owner] || 'Replicator';
    return 'Supplying ' + owner + '. Stop its goal to retarget.';
  }
  if (u?.drill?.item) return 'Retarget after unloading at the station.';
  if (u?.goalDrill) return 'Retarget when Terr-C returns to the station.';
  if (!savedTarget.value) return !rows.value.length ? 'Find ore with a Portable Scanner.' : '';
  if (!selectedOre.value)
    return savedOre.value
      ? 'Choose another ' + oreItemName(savedOre.value.deposit.itemId) + ' vein in range.'
      : 'Choose another resource or scan nearby.';
  if (selectedOre.value.state === 'exhausted') return 'Switch resources or scan nearby.';
  if (!selectedOre.value.assignable) return oreTargetHint(selectedOre.value);
  return (selectedGroup.value?.count ?? 0) > 1 ? 'Switches veins automatically.' : '';
});
watch(
  [
    () => site.value?.id,
    () => savedPlan.value?.mode,
    () => savedPlan.value?.yaw,
    () => savedPlan.value?.pitch,
  ],
  () => {
    mode.value = savedPlan.value?.mode ?? 'quarry';
    yaw.value =
      savedPlan.value?.yaw ??
      Math.round(((backhoeYaw(site.value?.rotation) * 180) / Math.PI + 360) % 360);
    pitch.value = savedPlan.value?.pitch ?? 25;
  },
  { immediate: true }
);
watch(
  () => site.value?.id,
  () => {
    feedback.value = '';
    targetError.value = '';
  }
);
async function assign(value: IconSelectValue) {
  if (typeof value !== 'string' || !site.value || !production.ready || busyHere.value) return;
  if (
    value === savedTarget.value ||
    !targetOptions.value.some((option) => option.value === value && !option.disabled)
  )
    return;
  const id = site.value.id;
  assigning.value = true;
  targetError.value = '';
  feedback.value = '';
  try {
    const ok = await production.assignOre(id, value || null);
    if (!ok && site.value?.id === id)
      targetError.value = production.message || 'Target unchanged. Choose again.';
  } catch {
    if (site.value?.id === id)
      targetError.value = 'Could not confirm target. Check the selection and try again.';
  } finally {
    assigning.value = false;
  }
}
async function save() {
  if (!site.value || !production.ready || busyHere.value || unit.value?.oreDepositId) return;
  if (
    !Number.isFinite(yaw.value) ||
    !Number.isFinite(pitch.value) ||
    yaw.value < 0 ||
    yaw.value > 359 ||
    pitch.value < 0 ||
    pitch.value > 60
  ) {
    feedback.value = 'Choose a heading from 0–359° and a down angle from 0–60°.';
    return;
  }
  const id = site.value.id;
  saving.value = true;
  feedback.value = '';
  try {
    const ok = await production.configureExcavation(id, {
      mode: mode.value,
      yaw:
        mode.value === 'quarry' && unit.value?.quarryPlan ? unit.value.quarryPlan.yaw : yaw.value,
      pitch: pitch.value,
    });
    if (site.value?.id === id)
      feedback.value = ok
        ? 'Excavation work order saved. Existing cuts and stock retained.'
        : production.message ||
          'The work order could not be saved. Retry after storage is available.';
  } catch {
    if (site.value?.id === id)
      feedback.value = 'The work order could not be saved. Existing cuts and stock retained.';
  } finally {
    saving.value = false;
  }
}
function openSurvey() {
  buildings.exitBuildMode();
  machines.openMachine('terr_a', 'terr_a');
  requestMachineSection('terr_a', 'ore-survey-panel');
}
</script>
<style scoped>
.work-order {
  display: grid;
  gap: 8px;
  min-width: 0;
}
.work-order > button {
  justify-self: start;
}
.work-order label {
  display: grid;
}
.work-order input {
  min-width: 0;
  width: 100%;
}
.work-order input[type='range'] {
  padding-inline: 0;
  accent-color: #81d4ef;
}
.target-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.work-feedback {
  min-height: 1.5em;
  color: #ffe0a4;
}
.notice {
  color: #ffd299;
}
</style>

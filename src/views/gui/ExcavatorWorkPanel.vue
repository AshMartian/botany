<template>
  <BorerPanel v-if="site" :key="site.id" :site-id="site.id" />
  <MachineJobPanel
    v-if="site && !unit?.borer"
    data-testid="excavator-work-panel"
    aria-labelledby="excavator-work-title"
  >
    <h3 id="excavator-work-title">Terr-C · Collection</h3>
    <p v-if="changed" data-testid="excavator-active-target">
      Saved order ·
      {{
        unit?.oreDepositId
          ? savedOre
            ? oreItemName(savedOre.deposit.itemId)
            : 'Saved vein unavailable'
          : savedPlan?.mode === 'tunnel'
            ? 'Local regolith tunnel'
            : 'Local regolith quarry'
      }}.
    </p>
    <p v-if="!production.ready">Loading saved collection targets…</p>

    <form class="work-order" @submit.prevent="assign">
      <IconSelect
        v-model="targetId"
        label="Collection target"
        :options="targetOptions"
        :disabled="!production.ready || busyHere"
        @change="feedback = ''"
        data-testid="excavator-resource-target"
      />
      <p v-if="selectedOre?.assignable" data-testid="excavator-ore-summary">
        {{ changed ? 'First' : 'Current' }} vein · {{ selectedOre.distance?.toFixed(1) }} m away ·
        {{ selectedOre.burialDepth.toFixed(1) }} m deep
      </p>
      <p v-if="targetHint" data-testid="excavator-target-hint">{{ targetHint }}</p>
      <div class="target-actions">
        <button
          type="submit"
          v-show="changed"
          :disabled="!production.ready || busyHere || !targetValid || !changed"
          data-testid="save-excavator-resource-target"
        >
          <WorldBuildIcon name="save" />{{
            assigning ? 'Saving collection target…' : 'Save collection target'
          }}
        </button>
        <button
          v-if="selectedOre?.assignable"
          type="button"
          @click="markOreSurface(selectedOre.deposit)"
        >
          <WorldBuildIcon name="pin" />Mark vein surface
        </button>
        <button v-if="!props.siteId" type="button" @click="openSurvey">
          <WorldBuildIcon name="survey" />Open Terr-A ore survey
        </button>
      </div>
    </form>
    <p v-if="unit?.oreDepositId && bufferFull" class="notice" data-testid="excavator-ore-full">
      Output full · {{ stockSize(unit.stock) }} / {{ bufferCapacity('excavator_01') }}. Collect from
      Inventory or route a Terr-D to Storage.
    </p>
    <form v-if="!unit?.oreDepositId && !targetId" class="work-order" @submit.prevent="save">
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
      <p v-if="mode === 'quarry'">Quarry up to 6 m deep. Change heading to reach another bench.</p>
      <QuantityControl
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
      <p>0° north · 90° east · 180° south · 270° west.</p>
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
        <p>Tunnels start 4 m from Terr-C and extend up to 24 m. Saving restarts the drill path.</p>
      </template>

      <button
        type="submit"
        :disabled="!production.ready || busyHere"
        data-testid="save-excavator-work-order"
      >
        <WorldBuildIcon name="save" />{{
          saving ? 'Saving work order…' : 'Save excavation work order'
        }}
      </button>
      <p>Existing cuts and protected foundations stay in place.</p>
    </form>
    <p v-if="feedback" class="work-feedback" role="status" aria-live="polite">{{ feedback }}</p>
  </MachineJobPanel>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { backhoeYaw, rubbleWorkKey } from '@/models/terrain/BackhoeWorkPlan';
import { activeOreFrame } from '@/models/terrain/OreCoordinates';
import { excavationSitePoint } from '@/services/ExcavationRoots';
import BorerPanel from './BorerPanel.vue';
import MachineJobPanel from './MachineJobPanel.vue';
import IconSelect, { type IconSelectOption } from './IconSelect.vue';
import QuantityControl from './QuantityControl.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
import { bufferCapacity, stockSize } from '@/models/machines/Production';
import { oreItemName, oreTargetHint } from '@/models/machines/OreSurveyPresentation';
import { drillOrigin, groupedOreTargets } from '@/models/machines/OreTargets';
import { markOreSurface, useKnownOre } from './useOreSurvey';
import { requestMachineSection } from './hubNavigation';
const machines = useMachineStore(),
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
        rubbleWorkKey(excavationSitePoint(site.value), activeOreFrame())
      ] ?? 0)
    : 0
);
const rows = useKnownOre(() => (site.value ? drillOrigin(site.value) : null));
const targetId = ref(''),
  mode = ref<'quarry' | 'tunnel'>('quarry'),
  yaw = ref(0),
  pitch = ref(25),
  saving = ref(false),
  assigning = ref(false),
  feedback = ref('');
const busyHere = computed(() => saving.value || assigning.value);
const savedOre = computed(() =>
  rows.value.find((row) => row.deposit.id === unit.value?.oreDepositId)
);
const savedTarget = computed(() =>
  unit.value?.oreDepositId ? (savedOre.value?.deposit.itemId ?? 'unavailable') : ''
);
const groups = computed(() => groupedOreTargets(rows.value, unit.value?.oreDepositId));
const selectedGroup = computed(() => groups.value.find((group) => group.itemId === targetId.value));
const selectedOre = computed(() => selectedGroup.value?.target);
const changed = computed(
  () =>
    savedTarget.value !== targetId.value ||
    (!!selectedOre.value?.assignable && selectedOre.value.deposit.id !== unit.value?.oreDepositId)
);
const patternOptions: IconSelectOption[] = [
  {
    value: 'quarry',
    label: 'Quarry',
    description: 'Overlapping buckets · reachable bench up to 6 m deep',
    icon: 'terrain',
  },
  {
    value: 'tunnel',
    label: 'Tunnel',
    description: 'Follow a chosen heading underground',
    icon: 'auger',
  },
];
const targetOptions = computed<IconSelectOption[]>(() => [
  { value: '', label: 'Local regolith', description: 'Quarry or tunnel', item: 'regolith' },
  ...(targetId.value && !selectedOre.value
    ? [
        {
          value: targetId.value,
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
      ? remaining + ' left · ' + count + (count === 1 ? ' reachable vein' : ' reachable veins')
      : target.state === 'exhausted'
        ? 'Exhausted · survey nearby'
        : 'No veins in reach · 6–24 m',
  })),
]);
const targetValid = computed(() => !targetId.value || selectedOre.value?.assignable === true);
const bufferFull = computed(
  () => stockSize(unit.value?.stock ?? {}) >= bufferCapacity('excavator_01')
);
const targetHint = computed(() => {
  if (!targetId.value) return !rows.value.length ? 'Survey with Terr-A to find ore.' : '';
  if (!selectedOre.value) return 'Choose another resource or survey nearby.';
  if (selectedOre.value.state === 'exhausted')
    return 'All reachable veins exhausted. Survey nearby or switch resource.';
  if (!selectedOre.value.assignable) return oreTargetHint(selectedOre.value);
  return (selectedGroup.value?.count ?? 0) > 1 ? 'Terr-C switches veins automatically.' : '';
});
// Following a new vein of the same resource must not reset an unsaved choice.
watch(
  [() => site.value?.id, savedTarget],
  () => {
    targetId.value = savedTarget.value;
  },
  { immediate: true }
);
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
  }
);
async function assign() {
  if (!site.value || !production.ready || busyHere.value || !changed.value) return;
  if (!targetValid.value) {
    feedback.value = targetHint.value;
    return;
  }
  const id = site.value.id;
  assigning.value = true;
  feedback.value = '';
  try {
    const ok = await production.assignOre(id, targetId.value || null);
    if (!ok && site.value?.id === id)
      feedback.value = production.message || 'Collection target could not be saved.';
  } catch (error) {
    if (site.value?.id === id)
      feedback.value =
        error instanceof Error
          ? error.message
          : 'Collection target could not be confirmed. Review the saved order before retrying.';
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
      yaw: yaw.value,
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
  gap: 12px;
  min-width: 0;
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

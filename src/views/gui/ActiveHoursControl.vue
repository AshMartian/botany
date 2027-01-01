<script setup lang="ts">
import { computed, ref } from 'vue';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { FLOODLIGHT } from '@/models/building/FloodlightSpec';
import type { ActiveHours } from '@/models/machines/ActiveHours';
import { climateAt } from '@/models/MarsClimate';
import { worldPosition } from '@/models/machines/Spatial';
import WorldManager from '@/models/terrain/WorldManager';
import IconSelect from './IconSelect.vue';

const props = defineProps<{ site: PlacedBuildingData }>();
const buildings = useBuildingStore();
const machines = useMachineStore();
const pending = ref(false),
  failed = ref(false);
const pad = (n: number) => String(Math.floor(n)).padStart(2, '0');
const clock = (h: number) => pad(h) + ':' + pad((h % 1) * 60);
const now = computed(
  () =>
    climateAt(
      props.site.globalPosition ?? worldPosition(props.site, WorldManager.getSpatialOrigin()),
      false
    ).localHour
);
const hours = Array.from({ length: 24 }, (_, value) => ({
  value,
  label: clock(value),
  icon: 'clock' as const,
}));
const housing = computed(() =>
  ['habitat_dome_01', 'residential_tower_01'].includes(props.site.blueprintId)
);
const current = computed(() => props.site.activeHours);
const next = computed(() => {
  const shift = current.value;
  if (!shift) return '';
  if (shift.startHour === shift.endHour) return 'All day';
  const inactive = machines.scheduledOff.has(props.site.id);
  return [
    shift.startHour > shift.endHour && 'Overnight',
    !inactive && 'Ends ' + clock(shift.endHour),
  ]
    .filter(Boolean)
    .join(' · ');
});
async function save(hours?: ActiveHours) {
  if (pending.value) return;
  pending.value = true;
  failed.value = false;
  try {
    failed.value = !(await buildings.configureActiveHours(props.site.id, hours));
  } catch {
    failed.value = true;
  } finally {
    pending.value = false;
  }
}
function toggle() {
  const night = props.site.blueprintId === FLOODLIGHT.id;
  void save(
    current.value
      ? undefined
      : housing.value
        ? { startHour: 0, endHour: 0 }
        : night
          ? { startHour: 18, endHour: 6 }
          : { startHour: 6, endHour: 18 }
  );
}
function edit(key: keyof ActiveHours, value: unknown) {
  if (current.value) void save({ ...current.value, [key]: Number(value) });
}
</script>
<template>
  <section class="hours" aria-label="Active hours">
    <div class="row">
      <strong>Active hours</strong>
      <small>Local {{ clock(now) }}</small>
      <button
        type="button"
        role="switch"
        aria-label="Schedule active hours"
        :aria-checked="!!current"
        :disabled="pending"
        @click="toggle"
      >
        {{ current ? 'Scheduled' : 'All day' }}<span />
      </button>
    </div>
    <small v-if="housing" class="warning"
      >Off-hours remove beds and can cause evacuation.</small
    >
    <template v-if="current">
      <div class="timing">
        <IconSelect
          label="Start"
          :model-value="current.startHour"
          :disabled="pending"
          :options="hours"
          @update:model-value="edit('startHour', $event)"
        />
        <IconSelect
          label="End"
          :model-value="current.endHour"
          :disabled="pending"
          :options="hours"
          @update:model-value="edit('endHour', $event)"
        />
      </div>
      <small v-if="machines.manuallyDisabled[site.id] || next" role="status">{{
        machines.manuallyDisabled[site.id] ? 'Paused manually' : next
      }}</small>
    </template>
    <small v-if="failed" role="alert">Couldn’t save active hours. Try again.</small>
  </section>
</template>
<style scoped>
.hours {
  display: grid;
  gap: 4px;
  border-bottom: 1px solid #325469;
  padding-bottom: 8px;
}
.row,
.timing {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.timing > * {
  flex: 1;
  min-width: 0;
}
strong {
  margin-right: auto;
}
small {
  color: #b6d2de;
  font-size: 12px;
}
button {
  display: flex;
  align-items: center;
  gap: 6px;
  font: inherit;
  color: inherit;
  background: #163042;
  border: 1px solid #41637b;
  border-radius: 7px;
  cursor: pointer;
  min-height: 44px;
  padding: 5px 9px;
}
button span {
  display: block;
  width: 28px;
  border-radius: 9px;
  background: #476578;
  padding: 3px;
}
button span::before {
  display: block;
  content: '';
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #fff;
}
button[aria-checked='true'] span {
  background: #218299;
}
button[aria-checked='true'] span::before {
  margin-left: auto;
}
button[aria-checked='true'],
button:hover {
  color: #82ecff;
  border-color: #69d5f5;
}
.warning,
[role='alert'] {
  color: #ffb68c;
}
</style>

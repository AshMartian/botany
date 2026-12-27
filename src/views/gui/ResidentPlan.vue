<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, toRaw, watch } from 'vue';
import { cell, GRID, roomNames, snapshotPlan, type FloorPlan } from '@/models/building/FloorPlan';
import { isResidentKit, residentKits, refitRoom } from '@/models/building/ResidentRooms';
import {
  firstInterior,
  interiorIssue,
  type Item,
  type Kit,
} from '@/models/building/InteriorLayout';
import { domeIssue, domeItems } from '@/models/building/DomeFurniture';
import ResidentFurniture from './ResidentFurniture.vue';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { defaultLayout, rooms, swapBay } from '@/services/CrewRoute';
import type { ConstructionView } from '@/services/ConstructionView';
import BuildingSpawnService from '@/services/BuildingSpawnService';
import { openResidence } from '@/services/ResidentCutaway';
import SpatialEditor from './SpatialEditor.vue';
import type { SpatialPoint } from './SpatialPoint';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{
  site: PlacedBuildingData;
  view: ConstructionView;
  surface: HTMLElement;
  revision: number;
}>();
defineEmits<{ back: []; design: [] }>();
const buildings = useBuildingStore(),
  colony = useColonyStore();
const selected = ref('--'),
  level = ref(0),
  notice = ref(''),
  busy = ref(false);
const plan = computed(() => props.site.floorPlan);
const floor = computed(() => plan.value?.floors[level.value] ?? '');
const layout = computed(() => colony.data.layouts[props.site.id] ?? defaultLayout);
const undoLayout = ref<string>(),
  undoPlan = shallowRef<{ plan: FloorPlan; level: number }>();
const furnishing = ref(false);
const editor = ref<InstanceType<typeof ResidentFurniture>>();
const undoDome = shallowRef<Item[]>();
const interior = computed(() =>
  plan.value ? (plan.value.interiors?.[level.value] ?? firstInterior(floor.value)) : undefined
);
const items = computed(() => interior.value?.items ?? domeItems(props.site));
function issue(items: Item[]) {
  return interior.value
    ? interiorIssue(floor.value, { walls: interior.value.walls, items })
    : domeIssue(props.site, items);
}
function menu(show: boolean) {
  notice.value = '';
  furnishing.value = show;
  if (!plan.value) selected.value = '--';
  else if (!plan.value.interiors?.[level.value]) open();
}
function cancel() {
  if (!furnishing.value) return false;
  if (!editor.value?.cancel()) menu(false);
  return true;
}
defineExpose({ cancel });
async function saveItems(next: Item[], undo = false) {
  if (busy.value) return;
  const error = issue(next);
  if (error) {
    notice.value = error;
    return;
  }
  if (plan.value && interior.value) {
    const revised = snapshotPlan(plan.value);
    revised.interiors ??= {};
    revised.interiors[level.value] = { walls: interior.value.walls, items: next };
    await commit(revised);
    return;
  }
  const previous = items.value;
  busy.value = true;
  try {
    if (!(await buildings.refurnish(props.site.id, next))) {
      notice.value = buildings.placementError || 'Could not save furniture.';
      return;
    }
    undoDome.value = undo ? undefined : previous;
    notice.value = undo ? 'Edit undone' : 'Furniture saved';
  } finally {
    busy.value = false;
  }
}
function undoEdit() {
  editor.value?.cancel();
  if (plan.value && undoPlan.value) void commit(undoPlan.value.plan, true);
  else if (undoDome.value) void saveItems(undoDome.value, true);
}
const cutaway = shallowRef<ReturnType<typeof openResidence>>();
let mounted = false;
let cancelWait: (() => void) | undefined;
function open() {
  if (!mounted) return;
  cancelWait?.();
  cancelWait = undefined;
  cutaway.value?.dispose();
  const scene = toRaw(window.scene);
  const load = () =>
    openResidence(
      scene,
      props.site.id,
      plan.value ? level.value : undefined,
      floor.value,
      furnishing.value && !plan.value?.interiors?.[level.value] ? interior.value : undefined
    );
  cutaway.value = load();
  // Closing the floor designer may remount this panel while the saved model
  // is still respawning. Wait for the completed model before slicing it.
  if (scene && !cutaway.value) {
    const observer = scene.onBeforeRenderObservable.add(() => {
      cutaway.value = load();
      if (cutaway.value) {
        observer.remove();
        cancelWait = undefined;
      }
    });
    cancelWait = () => observer.remove();
  }
}
onMounted(() => {
  mounted = true;
  open();
});
onBeforeUnmount(() => {
  mounted = false;
  cancelWait?.();
  cutaway.value?.dispose();
});
watch(level, () => {
  editor.value?.cancel();
  selected.value = '';
  notice.value = '';
  open();
});
const domeNames = ['Hydroponics', 'Workstation', 'Sleeping pod', 'Commons'];
const domeIcons = ['leaf', 'console', 'home', 'portrait'] as const;
const icons = { B: 'home', L: 'portrait', W: 'build', G: 'leaf' } as const;
const points = computed<SpatialPoint[]>(() => {
  if (plan.value)
    return [...floor.value].flatMap((room, i) =>
      isResidentKit(room)
        ? [
            {
              id: String(i),
              label:
                roomNames[room] +
                ' · ' +
                String.fromCharCode(65 + (i % GRID)) +
                (1 + Math.floor(i / GRID)),
              icon: icons[room],
              ...cell(i),
              y: (cutaway.value?.deck ?? 0) + 0.08,
              radius: 1.65,
              meshes: cutaway.value?.meshes[i] ?? [],
            },
          ]
        : []
    );
  return rooms.map((room, i) => {
    const module = Number(layout.value[i]),
      angle = (room.angle * Math.PI) / 180;
    return {
      id: String(i),
      room: i,
      label: domeNames[module],
      icon: domeIcons[module],
      x: 1.84 * Math.sin(angle),
      z: 1.84 * Math.cos(angle),
      y: 1.1,
      radius: 0.85,
      meshes: cutaway.value?.meshes[module] ?? [],
    };
  });
});
if (plan.value) selected.value = '';
function saveLayout(next: string, undo = false) {
  const current = layout.value;
  if (next === current) return;
  if (!colony.savePatch({ layouts: { ...colony.data.layouts, [props.site.id]: next } })) {
    notice.value = colony.message;
    return;
  }
  undoLayout.value = undo ? undefined : current;
  selected.value = '--';
  notice.value = undo ? 'Swap undone' : 'Rooms saved';
}
function drop(from: string, to: string) {
  if (!plan.value && from !== to)
    saveLayout(swapBay(layout.value, Number(to), Number(layout.value[Number(from)])));
}
function select(id: string) {
  notice.value = '';
  if (plan.value || selected.value === '--') selected.value = id;
  else if (selected.value === id) selected.value = '--';
  else drop(selected.value, id);
}
async function commit(next: FloorPlan, undo = false) {
  if (busy.value || !plan.value) return;
  const site = props.site,
    previous = plan.value;
  busy.value = true;
  notice.value = 'Saving…';
  try {
    if (!(await buildings.remodel(site.id, next))) {
      notice.value = buildings.placementError || 'Could not save this room.';
      return;
    }
    undoPlan.value = undo ? undefined : { plan: previous, level: level.value };
    cancelWait?.();
    cutaway.value?.dispose();
    cutaway.value = undefined;
    BuildingSpawnService.despawnSingleBuilding(window.scene, site.id);
    await BuildingSpawnService.spawnSingleBuilding(window.scene, buildings, site);
    open();
    notice.value = furnishing.value
      ? undo
        ? 'Edit undone'
        : 'Furniture saved'
      : undo
        ? 'Refit undone'
        : 'Room saved';
  } finally {
    busy.value = false;
  }
}
function refit(kit: Kit) {
  if (!plan.value) return;
  const next = refitRoom(plan.value, level.value, Number(selected.value), kit);
  if (next) void commit(next);
  else notice.value = 'No space for this kit. Edit furniture in the floor plan.';
}
</script>
<template>
  <SpatialEditor
    :site="site"
    :view="view"
    :surface="surface"
    :revision="revision"
    :points="furnishing ? [] : points"
    :title="furnishing ? 'Furniture' : plan ? 'Tower rooms' : 'Arrange rooms'"
    :model-value="selected"
    :draggable="!plan"
    @select="select"
    @drop="drop"
    @update:model-value="
      (id) => {
        if (plan) selected = id;
      }
    "
    @back="furnishing ? menu(false) : $emit('back')"
  >
    <template #actions>
      <button
        v-if="furnishing"
        type="button"
        :disabled="busy || !(plan ? undoPlan : undoDome)"
        @click="undoEdit"
      >
        <WorldBuildIcon name="undo" />Undo
      </button>
      <button v-else-if="plan" type="button" :disabled="busy" @click="$emit('design')">
        <WorldBuildIcon name="rooms" />Floor plan
      </button>
      <button
        v-else
        type="button"
        :disabled="layout === defaultLayout"
        @click="saveLayout(defaultLayout)"
      >
        <WorldBuildIcon name="reset" />Reset
      </button>
    </template>
    <template #before>
      <div v-if="plan" class="floors">
        <button
          v-for="(_, i) in plan.floors"
          :key="i"
          type="button"
          :disabled="busy"
          :aria-pressed="level === i"
          @click="level = i"
        >
          Floor {{ i + 1 }}
        </button>
      </div>
      <button
        v-if="!furnishing"
        type="button"
        class="furniture"
        data-testid="open-furniture"
        :disabled="busy"
        @click="menu(true)"
      >
        <WorldBuildIcon name="grid" />Furniture<WorldBuildIcon name="place" />
      </button>
      <span v-if="!plan && !furnishing" class="hint"
        ><WorldBuildIcon name="transfer" />{{
          selected === '--' ? 'Drag or tap two rooms to swap' : 'Choose a second room'
        }}</span
      >
    </template>
    <ResidentFurniture
      v-if="furnishing"
      ref="editor"
      :id="site.id"
      :dome="!plan"
      :deck="cutaway?.deck"
      :busy="busy"
      :items="items"
      :issue="issue"
      :surface="surface"
      :view="view"
      :revision="revision"
      @save="saveItems"
    />
    <template v-else-if="plan">
      <span class="hint">{{
        plan.interiors?.[level] ? 'Replace room and furniture' : 'Choose a room type'
      }}</span>
      <div class="kits">
        <button
          v-for="kit in residentKits"
          :key="kit"
          type="button"
          :aria-pressed="floor[Number(selected)] === kit"
          :disabled="busy || floor[Number(selected)] === kit"
          @click="refit(kit)"
        >
          <WorldBuildIcon :name="icons[kit]" />{{ roomNames[kit] }}
        </button>
      </div>
    </template>
    <div class="result">
      <span role="status">{{ notice }}</span>
      <button
        v-if="!furnishing && plan && undoPlan"
        type="button"
        :disabled="busy"
        @click="commit(undoPlan.plan, true)"
      >
        <WorldBuildIcon name="undo" />Undo<span v-if="undoPlan.level !== level"
          >Floor {{ undoPlan.level + 1 }}</span
        >
      </button>
      <button
        v-if="!furnishing && !plan && undoLayout"
        type="button"
        @click="saveLayout(undoLayout, true)"
      >
        <WorldBuildIcon name="undo" />Undo
      </button>
    </div>
  </SpatialEditor>
</template>
<style scoped>
.furniture {
  width: 100%;
  color: #94ffdc;
  border: 1px solid #62bda4;
  background: #134444;
}
.floors,
.kits {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(88px, 1fr));
  gap: 5px;
}
.kits {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.hint,
.result,
button {
  display: flex;
  align-items: center;
  gap: 6px;
}
button {
  min-height: 44px;
  justify-content: center;
}
button[aria-pressed='true'] {
  background: #174452;
  color: #96ffdc;
  border-color: #7be4d8;
  opacity: 1;
}
.result {
  justify-content: space-between;
  color: #9df0d6;
}
.hint {
  font-size: 13px;
  color: #c4dce6;
}
</style>

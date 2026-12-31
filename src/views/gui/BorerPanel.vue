<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import { machineSectionTarget } from './hubNavigation';
import { useTerrCControlStore } from '@/stores/terrCControlStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { useMachineStore } from '@/stores/machineStore';
import { useQuestStore } from '@/stores/questStore';
import { useBorerStore } from '@/stores/borerStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { BORER_KIT, BORER_LEVEL, borerParts } from '@/models/machines/BorerCrafting';
import {
  atlasBearing,
  BORE_TRAINING,
  BORE_RANGE,
  BORE_HOLD,
  BORE_STEP,
  boreLoad,
  directionTo,
  veinAim,
} from '@/models/machines/Borer';
import { oreItemName } from '@/models/machines/OreSurveyPresentation';
import { excavationSitePoint } from '@/services/ExcavationRoots';
import MachineJobPanel from './MachineJobPanel.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
const props = defineProps<{ siteId: string; embedded?: boolean }>();
const colony = useColonyStore(),
  p = useProductionStore(),
  cab = useBorerStore(),
  inventory = useInventoryStore(),
  buildings = useBuildingStore();
const rig = computed(() => p.data.units[props.siteId]?.borer);
const kit = computed(() => inventory.items.some((i) => i.id === BORER_KIT && i.quantity > 0));
const yaw = ref(0),
  target = ref(rig.value?.targetId ?? ''),
  truck = ref(''),
  store = ref('');
const origin = computed(() => {
  const site = buildings.placedBuildings.find((s) => s.id === props.siteId);
  return site ? excavationSitePoint(site) : undefined;
});
const candidates = computed(() => {
  const start = rig.value?.trail[0] ?? origin.value;
  if (!start) return [];
  return Object.values(p.data.ore?.deposits ?? {})
    .filter((d) => (d.frame ?? 'raster') === 'raster' && d.spent < d.capacity)
    .map((d) => ({ d, aim: veinAim(start, d) }))
    .filter((r) => r.aim.distance <= BORE_RANGE)
    .map(({ d, aim }) => ({
      d,
      aim: rig.value ? veinAim(rig.value.trail[rig.value.trail.length - 1], d) : aim,
    }))
    .sort((a, b) => a.aim.distance - b.aim.distance);
});
const selected = computed(() => candidates.value.find((r) => r.d.id === target.value));
const vehicle = computed(() => (rig.value?.truckId ? p.data.units[rig.value.truckId] : undefined));
const sites = (blueprint: string) =>
  buildings.placedBuildings
    .filter((s) => s.blueprintId === blueprint)
    .map((s) => {
      const pos = excavationSitePoint(s);
      const distance = origin.value ? directionTo(pos, origin.value).horizontal : 0;
      return { id: s.id, name: colony.data.names?.[s.id] || s.id.slice(-5), distance };
    })
    .sort((a, b) => a.distance - b.distance);
const trucks = computed(() => sites('hauler_01'));
const stores = computed(() => sites('storage_depot_01'));
watch(target, () => {
  if (!rig.value && selected.value)
    yaw.value = Math.round(atlasBearing(selected.value.aim.heading)) % 360;
});
const linked = computed(
  () => stores.value.find((s) => s.id === vehicle.value?.destinationId)?.name
);
const targetSaving = ref(false);
const busy = computed(() => cab.saving || targetSaving.value || !p.ready);
async function chooseTarget(event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  if (!rig.value) {
    target.value = value;
    return;
  }
  if (value === (rig.value.targetId ?? '') || busy.value) return;
  target.value = value;
  targetSaving.value = true;
  try {
    if (!(await cab.setTarget(props.siteId, value))) target.value = rig.value?.targetId ?? '';
  } finally {
    targetSaving.value = false;
  }
}
watch(
  () => rig.value?.targetId,
  (value) => {
    if (rig.value) target.value = value ?? '';
  }
);
const ready = computed(() => colony.level >= BORER_LEVEL);
const chapter = computed(() =>
  useQuestStore().objectives.filter((row) => row.chapter === 'tunnel-boring')
);
const next = computed(() => chapter.value.find((row) => !row.complete));
const done = computed(() => chapter.value.filter((row) => row.complete).length);
function openProject() {
  if (buildings.isPlacementPending) return;
  useTerrCControlStore().close();
  useMachineStore().closeMachine();
  if (buildings.isBuildModeActive) buildings.exitBuildMode();
  useGuidanceStore().openJournal(next.value?.id ?? 'borer-freight');
  document.exitPointerLock?.();
}
const unfolded = ref(!!props.embedded || !!rig.value || kit.value);
watch(
  machineSectionTarget,
  (request) => {
    if (request?.buildingId === props.siteId && request.section === 'borer-panel')
      unfolded.value = true;
  },
  { immediate: true }
);
// Orders belong to a deployed rig, not to the reusable kit.
watch(
  () => !!rig.value,
  (installed) => {
    if (!installed) target.value = truck.value = store.value = '';
  }
);
watch(kit, (hasKit) => {
  if (hasKit) unfolded.value = true;
});
</script>
<template>
  <MachineJobPanel data-testid="borer-panel" class="borer">
    <button
      v-if="!embedded"
      class="heading"
      :aria-expanded="unfolded"
      @click="unfolded = !unfolded"
    >
      <WorldBuildIcon name="terrain" /><strong>Tunnel borer</strong
      ><span>{{
        rig
          ? 'Installed'
          : ready
            ? 'Launch dock'
            : 'Lv ' + borerParts.cutter_disc.level + '–' + BORER_LEVEL
      }}</span
      >{{ unfolded ? '−' : '+' }}
    </button>
    <template v-if="unfolded">
      <button
        v-if="!kit && !rig"
        class="project"
        data-testid="borer-project"
        :disabled="buildings.isPlacementPending"
        @click="openProject"
      >
        <ResourceItemIcon item="borer_kit" decorative />
        <span
          ><small>Tunnel-borer project · {{ done }} / {{ chapter.length }}</small>
          <strong>{{ next?.title ?? 'Project complete' }}</strong></span
        >
        <span aria-hidden="true">→</span>
      </button>
      <template v-if="!rig">
        <p v-if="kit">
          <template v-if="!kit"
            >Start making parts at colony level {{ borerParts.cutter_disc.level }}. At level
            {{ BORER_LEVEL }}, assemble the kit in a wired Industrial Factory and collect it into
            your pack.</template
          >
          <template v-else
            >Kit in pack. Pick a surveyed vein or set a heading toward a hillside. Installing the
            kit pauses surface work at this dock.</template
          >
        </p>
        <p v-if="!kit">Build the kit in an Industrial Factory, then bring it home to Terr-C.</p>
        <details v-if="!kit">
          <summary>Parts and unlock levels</summary>
          <p>
            Parts unlock at level {{ borerParts.cutter_disc.level }}; the completed kit unlocks at
            level {{ BORER_LEVEL }}.
          </p>
          <div class="bill">
            <span v-for="(q, label) in borerParts[BORER_KIT].inputs" :key="label"
              ><ResourceItemIcon :item="String(label)" decorative />{{ q }} × {{ label }}</span
            >
          </div>
        </details>
      </template>
      <template v-if="rig">
        <div v-if="!embedded" class="metrics">
          <span>{{ ((rig.trail.length - 1) * BORE_STEP).toFixed(1) }} m / 96 m</span
          ><span>Hold {{ boreLoad(rig) }} / {{ BORE_HOLD }}</span
          ><span>{{ rig.delivered }} delivered</span>
        </div>
        <p v-if="!embedded">{{ rig.status }}</p>
        <div v-if="!embedded" class="controls">
          <button
            class="launch"
            data-testid="borer-enter"
            :disabled="busy"
            @click="cab.enter(siteId)"
          >
            Drive tunnel borer
          </button>
          <button
            data-testid="borer-guide"
            :disabled="
              busy ||
              (!rig.auto &&
                (rig.driven < BORE_TRAINING ||
                  !rig.targetId ||
                  !selected ||
                  target !== rig.targetId))
            "
            @click="cab.toggleAuto(siteId)"
          >
            {{ rig.auto ? 'Stop guidance' : 'Auto to vein' }}
          </button>
        </div>
        <p v-if="!embedded && rig.driven < BORE_TRAINING">
          Drive three manual cuts to activate guidance ({{ rig.driven }} / {{ BORE_TRAINING }}).
          Raise the head with R and lower it with F.
        </p>
      </template>
      <template v-if="ready || rig">
        <label
          >Surveyed vein {{ rig ? '· from cutter' : '· from dock'
          }}<select
            :value="target"
            @change="chooseTarget"
            data-testid="borer-target"
            :disabled="busy || rig?.auto"
          >
            <option value="">Manual steering</option>
            <option v-if="target && !selected" :value="target" disabled>Exhausted vein</option>
            <option v-for="{ d, aim } in candidates" :key="d.id" :value="d.id">
              {{ oreItemName(d.itemId) }} · {{ Math.round(atlasBearing(aim.heading)) % 360 }}° ·
              {{ aim.distance.toFixed(1) }} m · {{ d.capacity - d.spent }} left
            </option>
          </select></label
        >
        <p v-if="!candidates.length">
          Equip a Portable Scanner and press F in the field to survey a new vein.
        </p>
        <template v-if="!rig">
          <label
            >Launch heading · {{ yaw }}°
            <input v-model.number="yaw" type="range" min="0" max="359" data-testid="borer-heading"
          /></label>
          <p>Entrance 6 m from Terr-C · 0° north · 90° east</p>
          <button
            class="launch"
            data-testid="borer-install"
            :disabled="busy || !kit || (!!target && !selected)"
            @click="cab.install(siteId, atlasBearing(yaw), target)"
          >
            {{ kit ? 'Install one kit' : 'Bring a Tunnel Borer Kit' }}
          </button>
        </template>
        <template v-else>
          <h4>Underground freight</h4>
          <template v-if="rig.truckId">
            <p data-testid="borer-dispatch">
              Terr-D → {{ linked ?? 'Storage' }} · {{ vehicle?.status
              }}<span v-if="vehicle?.cargo"> · {{ vehicle.cargo.quantity }} aboard</span>
            </p>
            <button
              data-testid="borer-release"
              :disabled="busy || !!vehicle?.boreRecall"
              @click="cab.escort(siteId, '', '')"
            >
              {{
                vehicle?.boreRecall
                  ? 'Recall requested'
                  : vehicle?.cargo
                    ? 'Release after delivery'
                    : vehicle?.motion?.bore
                      ? 'Recall Terr-D'
                      : 'Release Terr-D'
              }}
            </button>
          </template>
          <template v-else>
            <p>
              Assign a parked Terr-D and a Storage Zone within 80 m. The truck follows the tunnel
              and reverses with ore.
            </p>
            <div class="controls">
              <label
                >Hauler<select v-model="truck" data-testid="borer-truck">
                  <option value="">Choose Terr-D</option>
                  <option v-for="s in trucks" :value="s.id" :key="s.id">
                    Terr-D {{ s.name }} · {{ Math.round(s.distance) }} m
                  </option>
                </select></label
              >
              <label
                >Storage Zone<select v-model="store" data-testid="borer-store">
                  <option value="">Choose storage</option>
                  <option v-for="s in stores" :value="s.id" :key="s.id">
                    {{ s.name }} · {{ Math.round(s.distance) }} m
                  </option>
                </select></label
              >
            </div>
            <button
              :disabled="busy || !truck || !store"
              data-testid="borer-follow"
              @click="cab.escort(siteId, truck, store)"
            >
              Follow tunnel borer
            </button>
          </template>
          <div v-if="rig.trail.length === 1 && !rig.auto" class="controls">
            <button v-if="boreLoad(rig)" :disabled="busy" @click="cab.reclaim(siteId, false)">
              Collect ore at entrance
            </button>
            <button v-if="!rig.truckId" :disabled="busy" @click="cab.reclaim(siteId, true)">
              Recover kit and resume surface work
            </button>
          </div>
          <p v-else>Reverse to the entrance and release Terr-D to recover the kit.</p>
        </template>
      </template>
      <p v-if="!embedded && cab.message" role="status" class="feedback">{{ cab.message }}</p>
    </template>
  </MachineJobPanel>
</template>
<style scoped>
.borer {
  container-type: inline-size;
  font-size: 0.88rem;
}
.borer .heading {
  background: transparent;
  border: 0;
  display: flex;
  align-items: center;
  text-align: left;
  gap: 10px;
  padding: 0;
}
.heading span {
  margin-left: auto;
  color: #ffc69b;
  font-size: 0.8rem;
}
.heading svg {
  width: 21px;
  color: #7ee3d8;
}
.borer .project {
  display: flex;
  align-items: center;
  text-align: left;
  gap: 10px;
  color: #ecfaf9;
  background: #153c45;
  border-color: #368f8a;
}
.project small {
  display: block;
  margin-bottom: 4px;
  color: #90e5d8;
}
.project span:last-child {
  margin-left: auto;
}
.bill span {
  display: flex;
  align-items: center;
  gap: 5px;
}
.bill img {
  width: 24px;
  height: 24px;
}
.controls,
.metrics,
.bill {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.controls > * {
  flex: 1 1 150px;
}
label {
  display: grid;
}
input {
  width: 100%;
  accent-color: #85e5d8;
}
.metrics span,
.bill span {
  padding: 6px 9px;
  background: #183545;
  border-radius: 5px;
  color: #bff6ef;
  font-variant-numeric: tabular-nums;
}
.borer .launch {
  background: #8ae5d5;
  color: #082129;
  font-weight: 700;
}
.feedback {
  color: #ffd3a3;
}
h4 {
  border-top: 1px solid #365869;
  padding-top: 12px;
}
</style>

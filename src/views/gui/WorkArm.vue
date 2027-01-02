<script setup lang="ts">
import { computed, ref, onBeforeUnmount, toRaw, watch, onMounted } from 'vue';
import { useColonyStore } from '@/stores/colonyStore';
import { conditionFactor } from '@/models/machines/ServiceJobs';
import { terrCWorkSite } from '@/models/machines/TerrCLocal';
import WorldManager from '@/models/terrain/WorldManager';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
import { mountWorkArm, workArmReady } from '@/services/WorkArm';
import { excavationSitePoint } from '@/services/ExcavationRoots';
import { operator, toolTarget, type Aim } from '@/models/machines/ToolControl';
import { stockSize, bufferCapacity } from '@/models/machines/Production';
import { quarryReserve } from '@/models/machines/QuarrySurvey';
import { compassHeading, pilotedExcavator } from '@/models/machines/ExcavatorDrive';
import { rotationYaw } from '@/models/building/FoundationFootprint';
import { useDialogFocus } from './useDialogFocus';
import WorldBuildIcon from './WorldBuildIcon.vue';
const props = defineProps<{ id: string; embedded?: boolean }>();
const emit = defineEmits<{ exit: []; feedback: [message: string] }>();
const colony = useColonyStore();
const buildings = useBuildingStore(),
  machines = useMachineStore(),
  production = useProductionStore();
const site = computed(() => buildings.placedBuildings.find((s) => s.id === props.id));
const unit = computed(() => production.data.units[props.id]);
const vein = computed(() => unit.value?.oreDepositId);
const reserve = computed(() => site.value && quarryReserve(site.value, production.data));
const workingSite = computed(
  () => site.value && terrCWorkSite(site.value, unit.value, WorldManager.getSpatialOrigin())
);
const anchor = computed(() => workingSite.value && excavationSitePoint(workingSite.value));
const stored = computed(() => (unit.value ? stockSize(unit.value.stock) : 0));
const max = bufferCapacity('excavator_01');
const aim = ref<Aim>({ tool: 'bucket', heading: 180, reach: 5, pitch: 30 });
const high = ref(false),
  parking = ref(false),
  open = ref(false),
  error = ref(''),
  cab = ref<HTMLElement | null>(null);
const trap = useDialogFocus(open, cab);
const pending = computed(() => !!operator.value?.shot);
const target = computed(() => {
  if (!open.value || !anchor.value) return;
  try {
    return toolTarget(anchor.value, toRaw(production.data), props.id, aim.value);
  } catch {
    return undefined;
  }
});
const depth = computed(() =>
  anchor.value && target.value ? Math.max(0, anchor.value.y - target.value.center.y) : 0
);
const progress = computed(() => Math.min(100, Math.floor((unit.value?.progress ?? 0) * 20)));
const lock = computed(() => {
  if (!production.ready || !site.value) return 'Waiting for rig';
  if (!machines.isMachineEnabled(props.id) || !machines.isMachinePowered(props.id, 'excavator_01'))
    return 'Restore power to Terr-C';
  if (unit.value?.condition === 0) return 'Repair Terr-C';
  if (unit.value?.terrC && unit.value.terrC.phase !== 'working')
    return unit.value.status || 'Returning home';
  if (parking.value) return 'Securing attachment…';
  if (workArmReady[props.id] === false) return 'Changing attachment…';
  if (unit.value?.drill && unit.value.drill.travel > 0)
    return unit.value.drill.phase === 'return'
      ? unit.value.status || 'Returning ore drill home'
      : 'Returning ore drill home before changing tools';
  if (stored.value >= max) return 'Empty the output buffer';
  if (reserve.value?.left === 0) return 'Reserve exhausted';
  if (!target.value) return 'End of feed · change the heading';
  return '';
});
let dispose: ReturnType<typeof mountWorkArm> | undefined;
function enter(initializeAim = true) {
  if (!site.value || !anchor.value || !production.ready) {
    emit('feedback', 'Waiting for Terr-C to load · close Drive and move closer if needed');
    return;
  }
  if (operator.value || pilotedExcavator.value) {
    emit('feedback', 'Finish the active controls before operating this arm');
    return;
  }
  error.value = '';
  if (initializeAim)
    aim.value = {
      ...aim.value,
      heading: compassHeading(rotationYaw(workingSite.value!.rotation)),
      tool: vein.value ? 'vein' : unit.value?.excavationPlan?.mode === 'tunnel' ? 'bore' : 'bucket',
    };
  try {
    let lastTarget = target.value;
    dispose = mountWorkArm(
      window.scene,
      props.id,
      anchor.value,
      () => {
        const t = target.value ?? lastTarget;
        if (t) lastTarget = t;
        return t
          ? {
              target: t.center,
              radius: t.radius,
              bucket: aim.value.tool === 'bucket',
              cutting: pending.value,
              receipt: operator.value?.result?.receipt,
              travelling: !!unit.value?.terrC && unit.value.terrC.phase !== 'working',
              clock: colony.data.clock,
              rate:
                unit.value?.mine?.workRate ??
                (machines.powerDispatch.siteEfficiency?.get(props.id) ??
                  machines.powerGridStats.efficiency) * conditionFactor(unit.value?.condition),
              active:
                machines.isMachineEnabled(props.id) &&
                machines.isMachinePowered(props.id, 'excavator_01') &&
                unit.value?.condition !== 0,
              overhead: high.value,
            }
          : undefined;
      },
      () => {
        leave();
        emit('feedback', 'Terr-C unavailable · close Drive and retry');
      }
    );
    operator.value = { id: props.id, tool: aim.value.tool };
    open.value = true;
    window.miniMap?.hide();
    window.addEventListener('keydown', key, true);
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Tool unavailable';
    emit('feedback', error.value);
  }
}
function leave() {
  if (!open.value) return;
  if (open.value && !buildings.worldBuild && !props.embedded) window.miniMap?.show();
  window.removeEventListener('keydown', key, true);
  dispose?.();
  dispose = undefined;
  open.value = false;
  operator.value = undefined;
}
onBeforeUnmount(leave);
watch(
  () => !!unit.value?.terrC,
  () => {
    if (!pending.value && props.embedded) {
      leave();
      enter(false);
    }
  }
);
watch(
  () => unit.value?.terrC?.phase,
  (phase) => {
    if (phase === 'working' && props.embedded && open.value && dispose?.isParked()) {
      leave();
      enter(false);
    }
  }
);
watch(vein, () => {
  if (!pending.value) {
    leave();
    if (props.embedded) enter();
  }
});
onMounted(() => {
  if (props.embedded) enter();
});
watch([lock, pending, () => operator.value?.result?.status], () => {
  if (props.embedded && open.value)
    emit(
      'feedback',
      lock.value || (pending.value ? 'Working…' : operator.value?.result?.status || '')
    );
});
async function park() {
  if (parking.value) return false;
  const powered = () =>
    machines.isMachineEnabled(props.id) &&
    machines.isMachinePowered(props.id, 'excavator_01') &&
    unit.value?.condition !== 0;
  parking.value = true;
  const handle = dispose;
  const current = () => open.value && dispose === handle;
  try {
    // Retain the player's exit/mode intent while the already-issued stroke saves.
    // This does not start another stroke or require another confirmation.
    while (pending.value && powered() && open.value && dispose === handle) {
      emit('feedback', 'Finishing cut before securing attachment…');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (!current()) return !open.value;
    if (pending.value && open.value) {
      const saved = await production.transact(({ production: state }) => {
        const u = state.units[props.id];
        if (u) u.progress = 0;
        return 'Unfinished stroke cancelled; carried material retained';
      }, true);
      if (!saved) {
        emit('feedback', production.message);
        return false;
      }
    }
    if (!current()) return !open.value;
    handle?.requestPark();
    while (open.value && dispose === handle && handle && !handle.isParked()) {
      if (!powered()) {
        // The camera can return while the world actor retains its lease and
        // resumes the physical stow when power returns.
        handle.detach();
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (current()) {
      leave();
      return true;
    }
    return !open.value;
  } finally {
    parking.value = false;
  }
}
defineExpose({ park });

watch(
  () => aim.value.tool,
  (tool) => {
    if (open.value && operator.value?.id === props.id && !pending.value) {
      // The previous attachment's ready acknowledgement cannot authorize a
      // shot between this selection and the next evaluated rig frame.
      workArmReady[props.id] = false;
      operator.value = { ...operator.value, tool };
    }
  },
  { flush: 'sync' }
);
function fire() {
  if (!open.value || pending.value || lock.value) return;
  operator.value = { id: props.id, tool: aim.value.tool, shot: { ...aim.value } };
}
function key(e: KeyboardEvent) {
  if (
    e.type === 'keydown' &&
    e.target instanceof Element &&
    (e.target.closest('input,select,textarea') ||
      (e.target.closest('[role=tablist]') &&
        ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Space', 'Enter'].includes(e.code)) ||
      (e.code === 'Space' && e.target.closest('button')))
  )
    return;
  if (!open.value || e.ctrlKey || e.metaKey || e.altKey || e.key === 'Tab') return;
  if (!['Escape', 'Space', 'KeyV', 'KeyA', 'KeyD', 'KeyW', 'KeyS'].includes(e.code)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (e.key === 'Escape') {
    if (props.embedded) emit('exit');
    else void park();
    return;
  }
  if (e.code === 'KeyV' && !e.repeat) high.value = !high.value;
  if (e.code === 'Space' && !e.repeat) fire();
  if (vein.value || pending.value || parking.value) return;
  const turn = Number(e.code === 'KeyD') - Number(e.code === 'KeyA');
  aim.value.heading = (aim.value.heading + turn * 3 + 360) % 360;
  const delta = Number(e.code === 'KeyW') - Number(e.code === 'KeyS');
  if (aim.value.tool === 'bore')
    aim.value.pitch = Math.max(0, Math.min(60, aim.value.pitch + delta * 2));
  else aim.value.reach = Math.max(3.5, Math.min(7, aim.value.reach + delta * 0.25));
}
</script>
<template>
  <button
    v-if="!embedded"
    class="arm-launch"
    data-testid="arm-enter"
    type="button"
    @click="enter()"
  >
    <WorldBuildIcon name="build" />Operate {{ vein ? 'ore drill' : 'bucket & drill' }}
  </button>
  <span v-if="error && !embedded" role="status">{{ error }}</span>
  <Teleport to="body" :disabled="embedded">
    <section
      v-if="open"
      class="arm-cab"
      :class="{ embedded }"
      ref="cab"
      :role="embedded ? undefined : 'dialog'"
      :aria-modal="embedded ? undefined : true"
      aria-label="Terr-C work arm"
      data-testid="excavator-cab"
      @keydown="!embedded && trap($event)"
      @contextmenu.prevent
    >
      <div class="arm-top">
        <div class="arm-meters">
          <b>{{ vein ? 'Ore drill' : aim.tool === 'bucket' ? 'Excavation arm' : 'Rock drill' }}</b>
          <span
            >Home <strong>{{ stored }} / {{ max }}</strong></span
          ><span v-if="reserve && !embedded"
            >Reserve <strong>{{ reserve.left }}</strong></span
          >
        </div>
        <div class="arm-view">
          <button type="button" @click="high = !high">
            {{ high ? 'Side view' : 'High view' }} <kbd>V</kbd></button
          ><button v-if="!embedded" type="button" data-testid="arm-exit" @click="park">
            Resume auto <kbd>Esc</kbd>
          </button>
        </div>
      </div>
      <div class="arm-console">
        <div class="arm-modes" v-if="!vein">
          <button
            v-for="m in ['bucket', 'bore'] as const"
            :key="m"
            :data-testid="'arm-' + m"
            :aria-pressed="aim.tool === m"
            :disabled="pending || parking"
            @click="aim.tool = m"
          >
            {{ m === 'bucket' ? 'Bucket' : 'Rock drill' }}
          </button>
        </div>
        <div class="arm-name" v-else>Ore drill · follows collection target</div>
        <div v-if="!vein" class="arm-aim">
          <label
            >Heading <kbd>A / D</kbd><strong>{{ aim.heading }}°</strong>
            <input
              data-testid="arm-heading"
              type="range"
              v-model.number="aim.heading"
              min="0"
              max="359"
              :disabled="pending || parking"
          /></label>
          <label v-if="aim.tool === 'bore'"
            >Down angle <kbd>W / S</kbd><strong>{{ aim.pitch }}°</strong>
            <input
              type="range"
              v-model.number="aim.pitch"
              min="0"
              max="60"
              :disabled="pending || parking"
          /></label>
          <label v-else
            >Reach <kbd>W / S</kbd><strong>{{ aim.reach.toFixed(2) }} m</strong>
            <input
              type="range"
              v-model.number="aim.reach"
              min="3.5"
              max="7"
              step=".25"
              :disabled="pending || parking"
          /></label>
        </div>
        <div v-if="aim.tool !== 'bucket'" class="arm-feed">
          <svg viewBox="0 0 108 60" aria-hidden="true">
            <path d="M1 5 H107 V59 H1Z" fill="#583524" />
            <path d="M1 5 H107" stroke="#ffa771" />
            <path
              v-for="line in [15, 25, 35, 45, 55]"
              :key="line"
              :d="'M1 ' + line + 'h106'"
              stroke="#c9987660"
              stroke-dasharray="2 3"
            />
            <g v-if="target && anchor">
              <path
                :d="
                  'M14 5 L' +
                  Math.min(
                    105,
                    Math.hypot(target.center.x - anchor.x, target.center.z - anchor.z) * 3.5
                  ) +
                  ' ' +
                  (depth * 2.45 + 5)
                "
                stroke="#192832"
                stroke-width="7"
              />
              <circle
                :cx="
                  Math.min(
                    105,
                    Math.hypot(target.center.x - anchor.x, target.center.z - anchor.z) * 3.5
                  )
                "
                :cy="depth * 2.45 + 5"
                r="3"
                fill="#78f9e3"
              />
            </g>
          </svg>
          <span
            >Feed {{ target ? target.index + 1 : '–'
            }}<strong>{{ depth.toFixed(1) }} m down</strong></span
          >
        </div>
        <div class="arm-fire">
          <button type="button" data-testid="arm-fire" :disabled="pending || !!lock" @click="fire">
            {{ pending ? 'Working…' : aim.tool === 'bucket' ? 'Scoop' : 'Advance drill' }}
            <kbd>Space</kbd>
          </button>
          <div class="arm-gauge"><i :style="{ width: progress + '%' }"></i></div>
        </div>
        <div v-if="!embedded" class="arm-feedback" data-testid="arm-result" role="status">
          {{
            lock ||
            (pending
              ? 'Powered cycle · ' + progress + '%'
              : operator?.result?.status || 'One stroke per 5 powered seconds')
          }}
        </div>
      </div>
    </section>
  </Teleport>
</template>
<style scoped>
.arm-cab.embedded .arm-top {
  flex-wrap: nowrap;
}
.arm-cab.embedded .arm-meters {
  width: auto;
  min-width: 0;
  flex: 1;
}
.arm-cab.embedded .arm-view {
  width: auto;
}

.arm-cab.embedded {
  position: absolute;
  z-index: 0;
  padding-top: 0;
}

:global(body:has(.arm-cab) #app) {
  visibility: hidden;
}
:global(body:has(.arm-cab) #canvas) {
  visibility: visible;
}
.arm-cab,
.arm-launch {
  font:
    550 14px/1.35 system-ui,
    sans-serif;
  color: #f4fafc;
  font-variant-numeric: tabular-nums;
}
.arm-cab {
  position: fixed;
  z-index: 100000;
  inset: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
  padding: clamp(12px, 3vmin, 32px);
  box-sizing: border-box;
  pointer-events: auto;
  overflow: auto;
  overscroll-behavior: contain;
}
.arm-top,
.arm-meters,
.arm-view,
.arm-console,
.arm-modes,
.arm-aim,
.arm-feed {
  display: flex;
  align-items: center;
  gap: 10px;
}
.arm-top {
  justify-content: space-between;
  align-items: flex-start;
}
.arm-meters,
.arm-console {
  background: #0d202bef;
  border: 1px solid #63818d;
  border-radius: 14px;
  box-shadow: 0 4px 24px #0b1b2440;
}
.arm-meters {
  padding: 12px 16px;
  gap: 20px;
  color: #bcd0d7;
}
.arm-meters strong,
.arm-aim strong,
.arm-feed strong {
  color: white;
  font-weight: 650;
}
.arm-meters b,
.arm-name {
  color: #86eed8;
  font-size: 16px;
}
.arm-cab button,
.arm-launch {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  border-radius: 9px;
  color: #f8fafc;
  border: 1px solid #72909d;
  background: #132b38ef;
  font: inherit;
  min-height: 44px;
  padding: 8px 14px;
  cursor: pointer;
  white-space: nowrap;
}
.arm-launch {
  margin: 4px 0 10px;
  font-size: 14px;
}
.arm-cab button:hover,
.arm-launch:hover {
  border-color: white;
  background: #305262;
}
.arm-console {
  flex-wrap: wrap;
  justify-content: center;
  align-self: center;
  max-width: 100%;
  padding: 14px 18px 10px;
  gap: 8px 22px;
}
.arm-modes {
  gap: 4px;
}
.arm-modes button {
  border-color: transparent;
}
.arm-cab button[aria-pressed='true'] {
  color: #92f4e3;
  border-color: #75cebe;
  background: #17403f;
}
.arm-cab kbd {
  font: inherit;
  font-size: 11px;
  opacity: 0.75;
}
.arm-aim {
  flex: 1;
  gap: 18px;
}
.arm-aim label {
  display: grid;
  grid-template-columns: auto auto 1fr;
  gap: 4px 8px;
  color: #cae2ed;
  font-size: 13px;
  align-items: center;
  white-space: nowrap;
  min-width: 150px;
  flex: 1;
}
.arm-aim strong {
  text-align: right;
}
.arm-aim input {
  grid-column: 1/-1;
  accent-color: #83ead6;
  cursor: pointer;
  width: 100%;
  min-width: 0;
}
.arm-fire button {
  background: #82ebd8;
  color: #0d222a;
  font-weight: 700;
  width: 100%;
}
.arm-fire button:hover {
  background: #bbfff0;
}
.arm-fire button:disabled {
  background: #547574;
  color: white;
}
.arm-cab button:disabled {
  cursor: default;
}
.arm-gauge {
  height: 3px;
  background: #567480;
  margin-top: 6px;
  border-radius: 2px;
  overflow: hidden;
}
.arm-gauge i {
  display: block;
  height: 100%;
  background: #8af0db;
  transition: width 0.2s;
}
.arm-feedback {
  flex: 1 1 100%;
  font-size: 13px;
  color: #a9d9d5;
  text-align: center;
}
.arm-feed svg {
  width: 94px;
}
.arm-feed strong {
  display: block;
}
@media (max-width: 950px) {
  .arm-cab kbd {
    display: none;
  }
  .arm-meters {
    gap: 10px;
  }
  .arm-aim label {
    grid-template-columns: auto 1fr;
    min-width: 115px;
  }
  .arm-feed svg {
    width: 64px;
  }
  .arm-console {
    gap: 10px 14px;
    padding: 12px;
  }
}
@media (max-width: 700px) {
  .arm-cab {
    font-size: 13px;
  }
  .arm-top {
    flex-wrap: wrap;
    gap: 7px;
  }
  .arm-meters,
  .arm-view,
  .arm-aim {
    width: 100%;
    justify-content: space-between;
  }
  .arm-meters {
    padding: 8px 12px;
  }
  .arm-aim {
    flex-basis: 100%;
    order: 2;
  }
  .arm-modes {
    order: 0;
  }
  .arm-feedback {
    order: 4;
  }
  .arm-fire {
    order: 3;
    flex: 1;
  }
  .arm-feed {
    order: 1;
  }
  .arm-cab button {
    padding: 6px 12px;
  }
  .arm-aim input {
    height: 44px;
  }
  .arm-aim label {
    gap: 1px;
  }
  .arm-console {
    gap: 6px 10px;
  }
}
</style>

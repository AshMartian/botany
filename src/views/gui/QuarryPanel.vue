<script setup lang="ts">
import { computed, ref, watch, toRaw } from 'vue';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import {
  quarryAwaitingPickup,
  quarryTruckOptions,
  type QuarryRoute,
} from '@/models/machines/QuarryFreight';
import {
  DEPOT_RANGE,
  hasQuarryDepot,
  MAX_REPLACEMENTS,
  orderFor,
} from '@/models/machines/QuarryOrders';
import { quarryReserve, QUARRY_SURVEY_RANGE } from '@/models/machines/QuarrySurvey';
import { worldPosition } from '@/models/machines/Spatial';
import { duration, lowReserve } from '@/models/machines/SupplyRunway';
import { STORAGE_ACCESS_RADIUS } from '@/models/machines/MaterialAccess';
import { colonyNavigation } from '@/services/ColonyNavigation';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useMachineStore } from '@/stores/machineStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { useProductionStore } from '@/stores/productionStore';
import { useQuarryStore } from '@/stores/quarryStore';
import { quarryFunding, quarryReplacement } from '@/stores/quarryDeployment';
import ResourceItemIcon from './ResourceItemIcon.vue';

const props = defineProps<{ id: string }>();
const emit = defineEmits<{ open: [id: string] }>();
const colony = useColonyStore(),
  machines = useMachineStore(),
  production = useProductionStore(),
  quarries = useQuarryStore(),
  navigation = useNavigationStore(),
  buildings = useBuildingStore(),
  materials = useMaterialStore();
const site = computed(() => buildings.placedBuildings.find((s) => s.id === props.id));
const data = computed(() => production.data);
const reserve = computed(() => site.value && quarryReserve(site.value, data.value));
const low = computed(
  () => !!reserve.value && lowReserve(reserve.value.left, reserve.value.capacity, 0.2)
);
const kind = computed(
  () =>
    ({ regolith: 'Regolith', iron_ore: 'Iron ore', silica_ore: 'Silica ore' })[
      reserve.value?.itemId ?? 'regolith'
    ]
);
const order = computed(() => orderFor(data.value, props.id));
const candidate = computed(() => order.value?.candidate);
const successor = computed(() => quarryReplacement(props.id));
const handoff = computed(() =>
  data.value.quarryFreight?.find((h) => h.replacementId === (successor.value?.id ?? props.id))
);
const options = computed(() =>
  reserve.value
    ? quarryTruckOptions(data.value, buildings.placedBuildings, props.id, reserve.value.itemId)
    : []
);
const active = computed(() => machines.isMachineEnabled(props.id));
const automatic = computed(() => !!order.value?.budget);
const proven = computed(() => data.value.quarries?.proven);
const expanded = ref(!!(order.value || low.value || successor.value || handoff.value));
const saving = ref(false);
const pending = computed(() => saving.value || !!quarries.dispatching);
const selection = ref<string[]>([]);
const edited = ref(false);
const limit = ref(1);
watch(
  () => options.value.map((r) => r.truckId).join('|'),
  () => {
    if (!edited.value) selection.value = options.value.map((r) => r.truckId);
    else
      selection.value = selection.value.filter((id) => options.value.some((r) => r.truckId === id));
  },
  { immediate: true }
);
const origin = computed(() => materials.spatialOrigin());
const point = computed(() => site.value && worldPosition(site.value, origin.value));
const depot = computed(
  () =>
    point.value &&
    machines.powerGridStats.efficiency > 0 &&
    hasQuarryDepot(
      data.value,
      buildings.placedBuildings,
      machines.disabledBuildingIds,
      origin.value,
      point.value
    )
);
const cost = computed(
  () => point.value && quarryFunding(candidate.value?.position ?? point.value, automatic.value)
);
const receipt = computed(
  () => data.value.quarries?.lastDelivery === (successor.value?.id ?? props.id)
);
const bearing = computed(() => {
  if (!point.value || !candidate.value) return '';
  const p = candidate.value.position;
  const angle = Math.atan2(p.x - point.value.x, point.value.z - p.z);
  return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][(Math.round((angle * 4) / Math.PI) + 8) % 8];
});
const spend = computed(() =>
  Object.entries(cost.value?.cost ?? {})
    .map(([item, n]) => String(n * limit.value) + ' ' + item)
    .join(' · ')
);
const waiting = computed(
  () =>
    order.value &&
    quarryAwaitingPickup(data.value, props.id, order.value.itemId, order.value.routes)
);
const ready = computed(
  () =>
    !reserve.value?.left &&
    !waiting.value &&
    active.value &&
    !automatic.value &&
    candidate.value &&
    cost.value?.affordable &&
    machines.powerGridStats.efficiency > 0
);
const title = computed(() => {
  if (successor.value) return handoff.value ? 'In transit' : 'Replaced';
  if (!order.value) return 'Manual';
  if (!active.value) return 'Paused';
  if (handoff.value) return 'First delivery';
  if (order.value.hold) return 'Needs attention';
  if (!candidate.value && low.value) return 'Scouting';
  if (automatic.value) return 'Automatic · ' + order.value.budget + ' left';
  return candidate.value ? 'Review site' : 'Scout & ask';
});
const plot = computed(() => {
  if (!point.value || !candidate.value) return;
  const p = candidate.value.position;
  return {
    x: 60 + (48 * (p.x - point.value.x)) / QUARRY_SURVEY_RANGE,
    y: 60 + (48 * (p.z - point.value.z)) / QUARRY_SURVEY_RANGE,
  };
});
function name(id: string) {
  const target = buildings.placedBuildings.find((s) => s.id === id);
  return (
    colony.data.names[id] ||
    (target?.blueprintId === 'hauler_01'
      ? 'Terr-D'
      : (BuildRegistry.getById(target?.blueprintId ?? '')?.name ?? 'Missing station')) +
      ' · ' +
      id.slice(-4)
  );
}
function routeLabel(r: QuarryRoute) {
  return (
    name(r.truckId) +
    ' → ' +
    name(r.destinationId) +
    (r.kind === 'belt' ? ' · take over from belt' : r.kind === 'autopilot' ? ' · autopilot' : '')
  );
}
async function configure(ids: string[], budget = 0) {
  saving.value = true;
  try {
    await quarries.configure(props.id, ids, budget);
  } finally {
    saving.value = false;
  }
}
async function approve() {
  if (!ready.value || !window.scene) return;
  await quarries.dispatch(props.id, false, colonyNavigation(window.scene, toRaw(production.data)));
}
function pin() {
  if (candidate.value) navigation.setWaypoint(candidate.value.position);
}
const marked = computed(
  () =>
    candidate.value &&
    navigation.waypoint &&
    Math.hypot(
      navigation.waypoint.x - candidate.value.position.x,
      navigation.waypoint.z - candidate.value.position.z
    ) < 1
);
</script>

<template>
  <section
    v-if="production.ready && !data.units[id]?.mine && (reserve || successor)"
    class="quarry"
    data-testid="quarry-panel"
  >
    <button
      class="heading"
      type="button"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
      data-testid="quarry-toggle"
    >
      <span
        ><b>Quarry replacement</b
        ><small v-if="reserve && !successor"
          >{{ kind }} · {{ reserve.left }} / {{ reserve.capacity }} remaining</small
        ></span
      >
      <span class="badge" :class="{ hot: order?.hold || (low && !successor) }"
        >{{ title }} <span aria-hidden="true">{{ expanded ? '−' : '+' }}</span></span
      >
    </button>
    <div v-if="expanded" class="body">
      <template v-if="successor">
        <p>
          The new Terr-C is in place.
          {{ active ? 'The original rig is enabled.' : 'The original rig is on standby.' }}
        </p>
        <p v-if="handoff">
          Waiting for the first load from the new rig. {{ routeLabel(handoff) }} ·
          {{ data.units[handoff.truckId]?.status || 'Transferring pickup' }}
        </p>
        <p v-else-if="receipt" class="success">
          First load delivered · Automatic deployment unlocked
        </p>
        <button
          type="button"
          class="primary"
          data-testid="quarry-next"
          @click="emit('open', successor.id)"
        >
          Open replacement
        </button>
      </template>
      <template v-else-if="reserve">
        <div class="track">
          <i :style="{ width: (100 * reserve.left) / reserve.capacity + '%' }" :class="{ low }"></i>
        </div>
        <template v-if="!order">
          <p v-if="low">
            {{
              reserve.left ? duration(reserve.left * 5) + ' at full output.' : 'Reserve depleted.'
            }}
            Scout within {{ QUARRY_SURVEY_RANGE }} m now. You approve the site and cost after the
            last pickup.
          </p>
          <p v-else>
            Scout within {{ QUARRY_SURVEY_RANGE }} m at 20% remaining or three minutes of full
            output. You approve the site and cost after the last pickup.
          </p>
          <template v-if="options.length">
            <strong>Keep delivering to</strong>
            <label class="route" v-for="route in options" :key="route.truckId">
              <input
                type="checkbox"
                :value="route.truckId"
                v-model="selection"
                @change="edited = true"
              />{{ routeLabel(route) }}
            </label>
            <button
              class="primary"
              type="button"
              data-testid="quarry-enrol"
              :disabled="!selection.length || pending"
              @click="configure(selection)"
            >
              {{ low ? 'Scout now · ask before spending' : 'Scout & ask' }}
            </button>
          </template>
          <p v-else class="notice">
            Set a Terr-D pickup here for {{ kind.toLowerCase() }} and choose its destination. For a
            belt, park an idle Terr-D nearby to take over the next pickup.
          </p>
        </template>
        <template v-else>
          <div v-if="candidate && plot" class="proposal" data-testid="quarry-proposal">
            <svg
              viewBox="0 0 120 120"
              role="img"
              aria-label="Proposed site relative to this excavator"
            >
              <circle cx="60" cy="60" r="49" fill="#122f3c" stroke="#427183" />
              <circle cx="60" cy="60" r="25" fill="none" stroke="#427183" stroke-dasharray="2 3" />
              <path d="M11 60H109 M60 11V109" stroke="#427183" />
              <text x="60" y="9" fill="#bad5df" text-anchor="middle" font-size="10">N</text>
              <line x1="60" y1="60" :x2="plot.x" :y2="plot.y" stroke="#7fe9d7" stroke-width="2" />
              <rect x="57" y="57" width="6" height="6" fill="#ffa766" />
              <circle :cx="plot.x" :cy="plot.y" r="4" fill="#88f9e3" stroke="#10212c" />
            </svg>
            <div class="summary">
              <strong
                >{{ kind }} · {{ Math.round(candidate.distance) }} m {{ bearing }} of this
                rig</strong
              >
              <p>{{ candidate.left }} units · {{ duration(candidate.left * 5) }} at full output</p>

            </div>
          </div>
          <p v-else-if="handoff" role="status">
            Waiting for the first load from the new rig ·
            {{ data.units[handoff.truckId]?.status || 'Changing pickup' }}
          </p>
          <p v-else-if="!low && (!receipt || automatic)">
            Scout starts at 20% remaining or three minutes of full output.
          </p>
          <p v-else-if="low && !order.hold && active" role="status">
            Scouting {{ QUARRY_SURVEY_RANGE }} m around this rig · {{ order.wait }} s
          </p>
          <p v-if="receipt && !low && !automatic" class="success" role="status">
            First load from this rig delivered.
          </p>
          <p v-for="route in order.routes" :key="route.truckId" class="route-label">
            {{ routeLabel(route) }}
          </p>
          <p v-if="!active">Resume this rig to continue.</p>
          <p v-else-if="order.hold" class="notice" role="status">
            {{ order.hold }} {{ automatic || !candidate ? 'Retry in ' + order.wait + ' s.' : '' }}
          </p>
          <p v-else-if="candidate && reserve.left">
            Waiting for the final {{ reserve.left }} units to be mined.
          </p>
          <p v-else-if="candidate && waiting">
            Waiting for the last pickup. Check the truck and delivery buffer.
          </p>
          <div v-if="cost" class="bill">
            <small
              >Per Terr-C ·
              {{
                automatic ? 'Storage only' : cost.useStorage ? 'Pack and Storage' : 'Pack only'
              }}</small
            >
            <div class="row">
              <span
                v-for="(n, item) in cost.cost"
                :key="item"
                :class="{ short: cost.missing[item] }"
              >
                <ResourceItemIcon :item="String(item)" decorative />{{ n }} {{ item
                }}<b v-if="cost.missing[item]"> · {{ cost.missing[item] }} short</b>
              </span>
            </div>
          </div>
          <div class="row">
            <button
              type="button"
              v-if="candidate && !automatic"
              class="primary"
              data-testid="quarry-approve"
              :disabled="pending || !ready"
              @click="approve"
            >
              Deploy Terr-C
            </button>
            <button
              type="button"
              v-if="automatic"
              :disabled="pending"
              data-testid="quarry-review"
              @click="configure(order.routes.map((r) => r.truckId))"
            >
              Ask before spending
            </button>
            <button
              type="button"
              data-testid="quarry-cancel"
              :disabled="pending"
              @click="configure([])"
            >
              Stop plan
            </button>
          </div>
          <div v-if="candidate" class="site-tools">
              <div class="row">
                <button type="button" @click="pin">
                  {{ marked ? 'Marked on map' : 'Mark site' }}
                </button>
                <button
                  v-if="!automatic"
                  type="button"
                  :disabled="pending"
                  @click="quarries.rescan(id)"
                >
                  Scout another
                </button>
              </div>
            <small>Only the pickup changes. Terr-D finishes its current trip first.</small>
          </div>
        </template>
        <div class="unlock">
          <template v-if="!proven"
            ><b>Unlock automatic deployment</b> · Approve one replacement and deliver its first load
            with Terr-D.</template
          >
          <template v-else-if="automatic"
            >{{ order?.budget === 1 ? 'One purchase' : order?.budget + ' purchases' }} left from
            Storage Zones within {{ STORAGE_ACCESS_RADIUS }} m of each new rig. Then asks
            again.</template
          >
          <template v-else>
            <b>Automatic deployment unlocked</b>
            <p v-if="!depot">Power a Service Depot within {{ DEPOT_RANGE }} m of this rig.</p>
            <p v-else-if="!materials.useStorage">Enable Storage Zones for construction.</p>
            <template v-else-if="!handoff">
              <p>
                Use Storage Zones within {{ STORAGE_ACCESS_RADIUS }} m of each new rig, then ask
                again.
              </p>
              <p class="cap" data-testid="quarry-spend">Storage limit · {{ spend }}</p>
              <div class="row">
                <label
                  >Limit
                  <select v-model.number="limit" data-testid="quarry-limit">
                    <option v-for="n in MAX_REPLACEMENTS" :key="n" :value="n">
                      {{ n }} × Terr-C
                    </option>
                  </select></label
                >
                <button
                  type="button"
                  data-testid="quarry-auto"
                  :disabled="pending || (!order && !selection.length)"
                  @click="configure(order?.routes.map((r) => r.truckId) ?? selection, limit)"
                >
                  Enable automatic
                </button>
              </div>
            </template>
          </template>
        </div>
        <p
          v-if="quarries.lastSite === id && quarries.message && quarries.message !== order?.hold"
          role="alert"
        >
          {{ quarries.message }}
        </p>
      </template>
    </div>
  </section>
</template>
<style scoped>
.quarry {
  background: #101f2a;
  border: 1px solid #385b6d;
  border-radius: 10px;
  color: #dcecf3;
  font:
    14px/1.45 system-ui,
    sans-serif;
  min-width: 0;
  overflow-wrap: anywhere;
  container-type: inline-size;
}
.quarry p {
  margin: 0;
  color: #c1d6e1;
}
.quarry button,
.quarry select {
  background: #1a3545;
  border: 1px solid #487080;
  border-radius: 7px;
  color: #d7f3fa;
  min-height: 44px;
  font: 600 14px system-ui;
  padding: 9px 12px;
  cursor: pointer;
}
.quarry button:hover:enabled {
  border-color: #7fe9d7;
}
.quarry button:disabled {
  opacity: 0.55;
  cursor: default;
}
.quarry button:focus-visible,
.quarry select:focus-visible,
.quarry input:focus-visible {
  outline: 2px solid #97eeec;
  outline-offset: 2px;
}
.quarry button.primary {
  background: #8aebd7;
  border-color: #8aebd7;
  color: #0e2931;
}
.quarry .heading {
  width: 100%;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  text-align: left;
  padding: 13px 15px;
  background: transparent;
  border: 1px solid transparent;
}
.heading b {
  font-size: 16px;
}
.heading small,
.bill small {
  display: block;
  color: #a8c7d6;
  font-weight: 500;
  font-size: 13px;
  margin-top: 4px;
}
.badge,
.unlock b,
.quarry .success {
  color: #87ead8;
}
.quarry .cap {
  font-weight: 600;
  color: #e0eef6;
}
.badge span {
  font-size: 17px;
  margin-left: 5px;
}
.badge.hot,
.quarry .notice,
.bill .short {
  color: #ffc58d;
}
.body,
.summary,
.bill {
  display: grid;
  gap: 8px;
  min-width: 0;
}
.site-tools { display: grid; gap: 5px; color: #a8c7d6; }
.body {
  padding: 0 16px 15px;
  grid-template-columns: minmax(0, 1fr);
}
.row,
.row label,
.route,
.proposal,
.bill span {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.quarry .body .row {
  justify-content: flex-start;
}
.route {
  background: #1a3241;
  padding: 6px 10px;
  border-radius: 6px;
  cursor: pointer;
  min-height: 32px;
  flex-wrap: nowrap;
}
.route input {
  accent-color: #87ead8;
  width: 18px;
  height: 18px;
}
.quarry .route-label {
  color: #d7e9ef;
  font-weight: 600;
}
.proposal {
  background: #122a37;
  border-radius: 8px;
  gap: 12px;
  padding: 10px;
}
.proposal svg {
  width: 72px;
}
.summary {
  gap: 6px;
  flex: 1 1 170px;
}
.summary strong {
  font-size: 17px;
}
.track {
  height: 4px;
  background: #345261;
  border-radius: 4px;
  overflow: hidden;
}
.track i {
  display: block;
  height: 100%;
  background: #83e9db;
}
.track i.low {
  background: #ffad71;
}
.bill {
  gap: 7px;
}
.bill span {
  padding: 4px 9px;
  border-radius: 5px;
  background: #203746;
  color: #d3e4f0;
  gap: 6px;
}
.bill img {
  width: 24px;
  height: 24px;
}
.unlock {
  font-size: 13px;
  color: #bcd2de;
  border-top: 1px solid #355568;
  padding-top: 11px;
}
.unlock p {
  margin: 6px 0;
}
@container (max-width:410px) {
  .body {
    padding: 0 11px 12px;
  }
  .proposal svg {
    width: 64px;
  }
  .proposal {
    gap: 8px;
  }
  .summary strong {
    font-size: 15px;
  }
  .quarry button {
    padding: 8px;
  }
  .row {
    gap: 6px;
  }
  .quarry .heading {
    padding: 12px;
  }
}
</style>

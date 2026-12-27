<script setup lang="ts">
import RepeatOrder from './RepeatOrder.vue';
import PlanetSupply from './PlanetSupply.vue';
import { planetIndustry, requiredBufferItem } from '@/models/machines/PlanetIndustry';
import HaulerDispatch from './HaulerDispatch.vue';
import TransitDesigner from './TransitDesigner.vue';
import { district } from '@/services/DistrictRoutes';
import BiologyPanel from './BiologyPanel.vue';
import StockView from './StockView.vue';
import InfoTooltip from './InfoTooltip.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import RecoveryActions from './RecoveryActions.vue';
import WorkArm from './WorkArm.vue';
import ExcavatorDrive from './ExcavatorDrive.vue';
import QuarryPanel from './QuarryPanel.vue';
import ProductionFlow from './ProductionFlow.vue';
import FactoryBays from './FactoryBays.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import { computed, ref, watch } from 'vue';
import { foundationArea } from '@/models/building/FoundationFootprint';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { CraftingRegistry, recipeFitsProcessor } from '@/models/building/CraftingRecipe';
import { kinds, port, lineTools, type LineKind } from '@/models/building/SitePlan';
import { MachineRegistry } from '@/models/machines/MachineSDK';
import { useInventoryStore } from '@/stores/inventoryStore';
import {
  PRODUCTION_CYCLE_SECONDS,
  productionItemIds,
  recipeInputs,
  usedCapacity,
  bufferCapacity,
} from '@/models/machines/Production';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import type { PlacedBuildingData } from '@/stores/buildingStore';
const props = defineProps<{ site: PlacedBuildingData }>();
const emit = defineEmits<{
  (e: 'connect', kind: LineKind, source: boolean, item?: string): void;
  (e: 'console', id?: string): void;
  (e: 'rooms'): void;
  (e: 'haul'): void;
  (e: 'fit'): void;
  (e: 'deployed'): void;
}>();
const inventory = useInventoryStore();
const machines = useMachineStore(),
  production = useProductionStore(),
  colony = useColonyStore();
const hauler = computed(() => props.site.blueprintId === 'hauler_01');
const enabled = computed(() => machines.isMachineEnabled(props.site.id));
const unit = computed(() => production.data.units[props.site.id]);
const circuit = computed(() => machines.irrigation.get(props.site.id));
const factory = computed(() =>
  ['industrial_factory_01', 'replicator_01'].includes(props.site.blueprintId)
);
const stock = computed(() =>
  Object.entries(unit.value?.stock ?? {}).filter(([, count]) => count > 0)
);
const pending = ref<'transfer' | 'order' | ''>('');
const moving = ref(false),
  itemId = ref('regolith'),
  amount = ref(1);
const items = productionItemIds();
const canMove = computed(() => port('belt', props.site.blueprintId, false));
const industry = computed(() => planetIndustry(props.site.blueprintId));
const options = computed(() => {
  const fixed = requiredBufferItem(props.site.blueprintId);
  return fixed ? [fixed] : items;
});
function carried(id: string) {
  return inventory.items.reduce((n, i) => n + (i.id === id ? i.quantity : 0), 0);
}
const inBuffer = computed(() => unit.value?.stock[itemId.value] ?? 0);
const free = computed(() => bufferCapacity(props.site.blueprintId) - usedCapacity(unit.value));
const validAmount = computed(
  () => Number.isInteger(amount.value) && amount.value > 0 && production.ready && !pending.value
);
function moveItems() {
  moving.value = !moving.value;
  if (!moving.value) return;
  message.value = '';
  amount.value = 1;
  itemId.value =
    stock.value[0]?.[0] ?? options.value.find((id) => carried(id) > 0) ?? options.value[0];
}
const recipes = computed(() =>
  CraftingRegistry.getAllRecipes().filter((recipe) =>
    recipeFitsProcessor(recipe, props.site.blueprintId)
  )
);
const draftBaseline = ref({ recipe: '', batches: 0, repeat: false });
const recipe = ref(''),
  batches = ref(1),
  repeat = ref(false),
  message = ref('');
watch(
  () => props.site.id,
  () => {
    moving.value = false;
    recipe.value = unit.value?.recipeId || 'refine_iron';
    batches.value = unit.value?.batches || 1;
    repeat.value = !!unit.value?.continuous;
    message.value = '';
    draftBaseline.value = {
      recipe: unit.value?.recipeId ?? '',
      batches: unit.value?.batches ?? 0,
      repeat: repeat.value,
    };
  },
  { immediate: true }
);
const order = computed(() => CraftingRegistry.getById(recipe.value));
const inputs = computed(() =>
  Object.entries(recipeInputs(recipe.value)).map(([item, q]) => {
    const have = unit.value?.stock[item] ?? 0;
    return { item, q, have, load: Math.min(carried(item), Math.max(0, q - have), free.value) };
  })
);
async function transfer(item: string, q: number, direction: 'deposit' | 'withdraw') {
  if (pending.value || !production.ready) return;
  const id = props.site.id;
  pending.value = 'transfer';
  try {
    await production.transfer(id, item, q, direction);
    if (id === props.site.id) message.value = production.message;
  } finally {
    pending.value = '';
  }
}
const validOrder = computed(
  () =>
    repeat.value || (Number.isInteger(batches.value) && batches.value >= 0 && batches.value <= 100)
);
const orderChanged = computed(
  () =>
    recipe.value !== draftBaseline.value.recipe ||
    repeat.value !== draftBaseline.value.repeat ||
    (!repeat.value && batches.value !== draftBaseline.value.batches)
);
async function schedule() {
  if (pending.value || !production.ready || !validOrder.value) return;
  const id = props.site.id;
  pending.value = 'order';
  const submitted = { recipe: recipe.value, batches: batches.value, repeat: repeat.value };
  try {
    const saved = await production.configureProcessor(
      id,
      recipe.value,
      repeat.value ? 'continuous' : batches.value
    );
    if (id === props.site.id) {
      if (saved) draftBaseline.value = submitted;
      message.value =
        saved && (repeat.value || batches.value) ? 'Order saved.' : production.message;
    }
  } finally {
    pending.value = '';
  }
}
// Read-only presentation of committed production. Draft editing never changes the running cycle.
const liveOrder = computed(() =>
  unit.value?.recipeId ? CraftingRegistry.getById(unit.value.recipeId) : undefined
);
const flowOrder = computed(() => liveOrder.value ?? order.value);
const processor = computed(() => factory.value && props.site.factoryLayout !== 1);
const running = computed(
  () =>
    enabled.value &&
    (industry.value
      ? unit.value?.status === industry.value.activity
      : unit.value?.status === 'Processing' && (unit.value?.batches ?? 0) > 0)
);
const powerMode = computed(() =>
  machines.getMachinePowerMode(props.site.id, props.site.blueprintId)
);
const powerLabel = computed(
  () =>
    ({
      grid: 'Grid',
      auxiliary: 'Auxiliary',
      battery: 'Battery',
      standby: 'Standby',
      unpowered: 'No power',
    })[powerMode.value]
);
const stationStatus = computed(() => {
  if (!enabled.value) return 'Paused';
  const value = unit.value?.status ?? circuit.value?.status ?? '';
  const labels: Record<string, string> = {
    Processing: 'Running',
    'Select recipe and batches': 'No order',
    'Batch order complete': 'Order complete',
    'Waiting for ingredients': 'Input shortage',
    'Waiting for belt delivery': 'Awaiting belt',
    'Waiting for output belt': 'Output queued',
    'Output buffer full': 'Output full',
    'Paused · standby or no power': 'No power',
  };
  return labels[value] ?? (value ? value.split(' · ')[0] : 'Ready');
});
const info = computed(() =>
  [
    MachineRegistry.get(props.site.blueprintId)?.subtitle,
    `ID: ${props.site.id}`,
    unit.value?.status,
    `${usedCapacity(unit.value)} / ${bufferCapacity(props.site.blueprintId)} buffered items.`,
  ]
    .filter(Boolean)
    .join(' ')
);
const collectOrder = computed(() => liveOrder.value ?? order.value);
const collectCount = computed(() =>
  collectOrder.value ? (unit.value?.stock[collectOrder.value.outputItemId] ?? 0) : 0
);
const pauseLabel = computed(
  () => (enabled.value ? 'Pause' : 'Resume') + (factory.value ? ' production' : ' station')
);
</script>
<template>
  <div class="station" :class="{ hauler }" data-testid="station-inspector">
    <header class="station-heading">
      <div>
        <h2>{{ colony.data.names[site.id] || BuildRegistry.getById(site.blueprintId)?.name }}</h2>
        <small>{{
          colony.data.names[site.id]
            ? BuildRegistry.getById(site.blueprintId)?.name
            : site.id.length > 18
              ? site.id.slice(-12)
              : site.id
        }}</small>
      </div>
      <div class="heading-state">
        <span
          class="station-status"
          data-testid="station-status"
          :class="{ running, paused: !enabled }"
          >{{ stationStatus }}</span
        ><InfoTooltip label="Station information" :text="info" />
      </div>
    </header>
    <div class="station-body">
      <ExcavatorDrive
        v-if="site.blueprintId === 'excavator_01'"
        :key="'drive-' + site.id"
        :id="site.id"
        @deployed="emit('deployed')"
      />
      <WorkArm v-if="site.blueprintId === 'excavator_01'" :key="'arm-' + site.id" :id="site.id" />
      <QuarryPanel
        v-if="site.blueprintId === 'excavator_01'"
        :id="site.id"
        :key="'quarry-' + site.id"
        @open="emit('console', $event)"
      />
      <TransitDesigner v-if="district(site)" :key="site.id" :site="site" />
      <BiologyPanel v-if="!moving" :key="site.id" :id="site.id" />
      <div v-if="site.blueprintId === 'terrain_pad_01'" class="station-metrics">
        <span v-if="site.foundationFootprint?.shape === 'polygon'"
          >{{ site.foundationFootprint.points.length }} corners</span
        ><span>{{ foundationArea(site.foundationFootprint).toFixed(1) }} m²</span>
        <span v-for="(quantity, key) in site.paidMaterials" :key="key" class="material-token"
          ><ResourceItemIcon :item="String(key)" decorative />{{ quantity }} {{ key }}</span
        >
      </div>
      <HaulerDispatch
        v-if="hauler"
        :key="site.id"
        :id="site.id"
        @haul="emit('haul')"
        @fit="emit('fit')"
      />
      <PlanetSupply
        v-if="industry && !moving"
        :station="industry"
        :unit="unit"
        :carried="carried(industry.item)"
      >
        <div class="station-links">
          <button @click="emit('connect', 'belt', false, industry.item)">
            <WorldBuildIcon name="belt" />Feed {{ getItemDisplayName(industry.item) }} by belt
          </button>
          <button
            :disabled="
              !production.ready ||
              !!pending ||
              free < industry.quantity ||
              carried(industry.item) < industry.quantity
            "
            @click="transfer(industry.item, industry.quantity, 'deposit')"
          >
            <WorldBuildIcon name="load" />Load {{ industry.quantity }} from pack
          </button>
        </div>
      </PlanetSupply>
      <div v-if="!hauler && (!processor || moving)" class="station-links">
        <button v-if="site.blueprintId === 'habitat_dome_01'" @click="emit('rooms')">
          <WorldBuildIcon name="rooms" />Arrange rooms
        </button>
        <button v-if="canMove" :aria-expanded="moving" @click="moveItems">
          <WorldBuildIcon :name="moving ? 'back' : 'transfer'" />{{
            moving ? 'Back to controls' : 'Move items'
          }}
        </button>
        <button @click="emit('console')"><WorldBuildIcon name="console" />Full console ↗</button>
      </div>
      <FactoryBays
        v-if="site.factoryLayout === 1"
        v-show="!moving"
        :key="site.id"
        :site-id="site.id"
        @route="(item, inbound) => emit('connect', 'belt', !inbound, item)"
      />
      <template v-if="moving">
        <StockView
          :stock="unit?.stock"
          :allowed="options"
          :selected="itemId"
          :storage="site.blueprintId === 'storage_depot_01'"
          @select="itemId = $event"
        />
        <div class="transfer-form">
          <label
            >Item<select v-model="itemId" aria-label="Transfer item">
              <option v-for="id in options" :key="id" :value="id">
                {{ getItemDisplayName(id) }} · {{ carried(id) }} pack /
                {{ unit?.stock[id] ?? 0 }} here
              </option>
            </select></label
          >
          <label>Quantity<input type="number" min="1" max="240" v-model.number="amount" /></label>
          <button
            :disabled="!validAmount || amount > carried(itemId) || amount > free"
            @click="transfer(itemId, amount, 'deposit')"
          >
            <WorldBuildIcon name="load" />Load from pack
          </button>
          <button
            :disabled="!validAmount || amount > inBuffer"
            @click="transfer(itemId, amount, 'withdraw')"
          >
            <WorldBuildIcon name="collect" />Take to pack
          </button>
          <small>{{ free }} spaces free</small>
        </div>
      </template>
      <template v-else>
        <template v-if="processor && order">
          <ProductionFlow
            v-if="flowOrder"
            :recipe-id="flowOrder.id"
            :unit="unit"
            :running="running"
            :preview="!liveOrder"
          />
          <form class="order-form" @submit.prevent="schedule">
            <label class="recipe-field"
              >Order<select v-model="recipe" aria-label="Automatic recipe">
                <option
                  v-for="r in recipes"
                  :key="r.id"
                  :value="r.id"
                  :disabled="(r.level ?? 1) > colony.level"
                >
                  {{ r.name }}{{ (r.level ?? 1) > colony.level ? ' · Level ' + r.level : '' }}
                </option>
              </select></label
            >
            <label v-if="!repeat"
              >Batches<input type="number" v-model.number="batches" min="0" max="100" required
            /></label>
            <RepeatOrder v-model="repeat" />
            <button
              :class="{ primary: orderChanged }"
              :disabled="!production.ready || !!pending || !validOrder"
            >
              <WorldBuildIcon name="save" />{{
                pending === 'order'
                  ? 'Saving order…'
                  : repeat
                    ? 'Save repeating order'
                    : batches === 0
                      ? 'Stop order'
                      : 'Save order'
              }}
            </button>
          </form>
          <div class="order-meta">
            <span v-if="orderChanged" class="draft-label">Unsaved order</span
            ><InfoTooltip
              label="Order information"
              :text="
                'Save a recipe and batch count before routing its inputs. Each cycle needs ' +
                PRODUCTION_CYCLE_SECONDS +
                ' powered seconds. Turn repeat off and set zero batches to stop. Paused or unpowered progress is retained.'
              "
            />
          </div>

          <div class="station-links">
            <button :aria-expanded="moving" @click="moveItems">
              <WorldBuildIcon name="transfer" />Move items</button
            ><button @click="emit('console')">
              <WorldBuildIcon name="console" />Full console ↗
            </button>
          </div>
          <div
            class="ingredient-actions"
            :aria-label="orderChanged ? 'Draft recipe connections' : 'Recipe connections'"
          >
            <div v-for="{ item, q, have, load } in inputs" :key="item" class="ingredient-row">
              <ResourceItemIcon :item="item" decorative />
              <button @click="emit('connect', 'belt', false, item)">
                <WorldBuildIcon name="load" />Feed {{ have }} / {{ q }}
                {{ getItemDisplayName(item) }}
              </button>
              <button
                v-if="load > 0"
                :disabled="!production.ready || !!pending"
                @click="transfer(item, load, 'deposit')"
              >
                Load {{ load }} {{ getItemDisplayName(item) }}
              </button>
            </div>
            <button @click="emit('connect', 'belt', true, order.outputItemId)">
              <WorldBuildIcon name="belt" />Send {{ order.outputQuantity }}
              {{ getItemDisplayName(order.outputItemId) }}
            </button>
          </div>
        </template>
        <details v-if="!hauler" class="station-ports" :open="!processor">
          <summary>Connections</summary>
          <div class="station-links">
            <template v-for="k in kinds" :key="k">
              <button v-if="port(k, site.blueprintId, true)" @click="emit('connect', k, true)">
                <WorldBuildIcon :name="k" />{{ lineTools[k].name }} out →
              </button>
              <button v-if="port(k, site.blueprintId, false)" @click="emit('connect', k, false)">
                <WorldBuildIcon :name="k" />→ {{ lineTools[k].name }} in
              </button>
            </template>
          </div>
        </details>
        <details v-if="stock.length && port('belt', site.blueprintId, true)" class="station-ports">
          <summary>Route stock · {{ stock.length }}</summary>
          <div class="station-links">
            <button
              v-for="[item, count] in stock"
              :key="item"
              @click="emit('connect', 'belt', true, item)"
            >
              <ResourceItemIcon :item="item" decorative />{{ count }}
              {{ getItemDisplayName(item) }} →
            </button>
          </div>
        </details>
      </template>
      <RecoveryActions v-if="!moving" :building-id="site.id" />
      <div v-if="message" class="station-feedback" role="status">{{ message }}</div>
    </div>
    <footer
      v-if="site.blueprintId !== 'terrain_pad_01'"
      class="station-controls"
      data-testid="station-controls"
    >
      <InfoTooltip
        :label="'Power: ' + powerLabel"
        :text="
          'Power source: ' +
          powerLabel +
          '. Standby is controlled by the central pause button; orders and buffered stock are retained.'
        "
        ><WorldBuildIcon name="power" /><span>{{ powerLabel }}</span></InfoTooltip
      >
      <InfoTooltip
        class="station-pause"
        :label="pauseLabel"
        :text="
          enabled
            ? 'Pause this station using standby. Keep the saved order, powered progress and all buffered items.'
            : 'Resume this station from standby.'
        "
        action
        @activate="machines.toggleMachineEnabled(site.id)"
        ><WorldBuildIcon :name="enabled ? 'pause' : 'play'"
      /></InfoTooltip>
      <button
        v-if="processor && collectOrder && !moving"
        class="station-collect"
        :class="{ primary: collectCount > 0 }"
        :disabled="!production.ready || !!pending || !collectCount"
        @click="transfer(collectOrder.outputItemId, collectCount, 'withdraw')"
      >
        <WorldBuildIcon name="collect" />Collect {{ collectCount }}
        {{ getItemDisplayName(collectOrder.outputItemId) }}
      </button>
      <button v-else-if="hauler" @click="emit('console')">
        <WorldBuildIcon name="console" />Full console ↗
      </button>
      <span v-else aria-hidden="true"></span>
    </footer>
  </div>
</template>
<style scoped>
.station {
  min-width: 0;
  color: #e1edf3;
}
.station-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px;
  border-bottom: 1px solid #345361;
}
h2 {
  margin: 0;
  font: 600 17px/1.3 system-ui;
  color: #e6f1f6;
  overflow-wrap: anywhere;
}
.station-heading small {
  color: #abc6d0;
  font-size: 11px;
}
.heading-state {
  display: flex;
  align-items: center;
  gap: 5px;
}
.station-status {
  font-size: 12px;
  color: #efbf82;
  max-width: 150px;
  overflow-wrap: anywhere;
}
.station-status.running {
  color: #91dbb8;
}
.station-status.paused {
  color: #abc6d0;
}
.station-body {
  padding: 14px 16px;
  display: grid;
  gap: 12px;
}
.station-links,
.station-metrics {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
  align-items: center;
}
.station-links :deep(button) {
  font-size: 12px;
}
.order-form,
.transfer-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 76px;
  gap: 10px;
  align-items: end;
}
.order-form label:not(.repeat-order),
.transfer-form label {
  display: grid !important;
  gap: 5px;
  align-content: start;
  font-size: 12px;
  color: #abc6d0;
  min-width: 0;
}
.order-form select,
.transfer-form select {
  width: 100%;
}
.order-form input[type='number'],
.transfer-form input {
  width: 100% !important;
}
.order-form .recipe-field:has(+ .repeat-order),
.order-form > button {
  grid-column: 1/-1;
}
.transfer-form > label:first-child {
  grid-column: 1/-1;
}
.transfer-form > button {
  font-size: 12px;
}
.order-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 5px;
  min-height: 20px;
  margin-top: -10px;
}
.draft-label {
  font-size: 11px;
  color: #efbf82;
}
.order-meta :deep(.info-tooltip-trigger) {
  min-height: 28px;
}
.ingredient-actions {
  display: grid;
  gap: 7px;
}
.ingredient-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.ingredient-row :deep(img) {
  width: 28px;
  height: 28px;
}
.ingredient-actions :deep(button) {
  font-size: 12px;
}
.station-ports {
  border-top: 1px solid #345361;
  padding-top: 8px;
}
.station-ports summary {
  cursor: pointer;
  font-size: 12px;
  color: #abc6d0;
  padding-block: 5px;
}
.station-ports[open] summary {
  margin-bottom: 8px;
}
.station-ports :deep(img) {
  width: 24px;
  height: 24px;
}
.station-controls {
  position: sticky;
  bottom: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 14px;
  border-top: 1px solid #345361;
  background: #0b1d29;
}
.station-controls > :first-child,
.station-controls > :last-child {
  flex: 0 0 calc((100% - 60px) / 2);
  width: calc((100% - 60px) / 2);
  min-width: 0;
}
.station-controls > :last-child {
  max-width: none;
}
.station-controls > .station-pause {
  flex: 0 0 44px;
  display: inline-flex;
  justify-content: center;
}
.station-controls :deep(.info-tooltip-trigger) {
  min-height: 44px;
}
.station-controls :deep(.station-pause button) {
  min-width: 44px;
}
.station-controls .station-collect {
  font-size: 12px;
  padding-inline: 8px;
  overflow-wrap: anywhere;
}
.station-feedback {
  font-size: 12px;
  color: #b6e5ec;
  overflow-wrap: anywhere;
}
.material-token {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.material-token :deep(img) {
  width: 24px;
  height: 24px;
}
@media (pointer: coarse) {
  .order-meta :deep(.info-tooltip-trigger) {
    min-height: 44px;
  }
}
@media (prefers-reduced-motion: reduce) {
  * {
    scroll-behavior: auto;
  }
}
@media (pointer: coarse), (max-width: 820px) {
  .hauler .station-heading,
  .hauler .station-body,
  .hauler .station-controls {
    padding: 4px 12px;
  }
}
@media (pointer: coarse) and (max-height: 460px) {
  .station-heading {
    padding: 5px 12px;
  }
  .station-heading h2 {
    font-size: 15px;
  }
  .station-body {
    padding: 6px 12px;
  }
  .station-controls {
    padding: 7px 12px;
  }
}
</style>

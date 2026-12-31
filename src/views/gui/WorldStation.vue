<script setup lang="ts">
import { cycleSeconds } from '@/models/machines/ProcessorQueue';
import { useBuildingInspectorStore } from '@/stores/buildingInspectorStore';
import { initialRecipe, manualFeed, useRecipePreference } from './replicatorChoice';
import RecipeRoutes from './RecipeRoutes.vue';
import IconSelect from './IconSelect.vue';
import QuantityControl from './QuantityControl.vue';
import RepeatOrder from './RepeatOrder.vue';
import PlanetSupply from './PlanetSupply.vue';
import { planetIndustry, requiredBufferItem } from '@/models/machines/PlanetIndustry';
import OutdoorStandPanel from './OutdoorStandPanel.vue';
import AtmospherePanel from './AtmospherePanel.vue';
import { SEEDER, FARM, LANDER, MATURE_LITRES } from '@/models/machines/Irrigation';
import { EXCHANGE } from '@/models/scene/Climate';
import HaulerDispatch from './HaulerDispatch.vue';
import TransitDesigner from './TransitDesigner.vue';
import { district } from '@/services/DistrictRoutes';
import FoodStation from './FoodStation.vue';
import SoyPanel from './SoyPanel.vue';
import BiologyPanel from './BiologyPanel.vue';
import AtmosphericPanel from './AtmosphericPanel.vue';
import GeneratorFuel from './GeneratorFuel.vue';
import { METHANE_GENERATOR, generatorRoom } from '@/models/machines/MethaneGenerator';
import { atmosphericProcess } from '@/models/machines/AtmosphericProcessing';
import StockView from './StockView.vue';
import { transferStock, useStockTransferLimits, type StockMove } from './stockTransfer';
import StorageTransfer from './StorageTransfer.vue';
import InfoTooltip from './InfoTooltip.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import RecoveryActions from './RecoveryActions.vue';
import ProductionFlow from './ProductionFlow.vue';
import FactoryBays from './FactoryBays.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import { computed, ref, watch } from 'vue';
import { foundationArea } from '@/models/building/FoundationFootprint';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { CraftingRegistry, recipeFitsProcessor } from '@/models/building/CraftingRecipe';
import { kinds, port, lineTools, type LineKind } from '@/models/building/SitePlan';
import { MachineRegistry } from '@/models/machines/MachineSDK';
import {
  productionItemIds,
  recipeInputs,
  usedCapacity,
  bufferCapacity,
} from '@/models/machines/Production';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import type { PlacedBuildingData } from '@/stores/buildingStore';
const props = defineProps<{
  site: PlacedBuildingData;
  initialBay?: number;
  feature?: 'recipe' | 'cargo';
  embedded?: boolean;
  hideRecovery?: boolean;
}>();
const emit = defineEmits<{
  (e: 'connect', kind: LineKind, source: boolean, item?: string): void;
  (e: 'console', id?: string): void;
  (e: 'rooms'): void;
  (e: 'haul'): void;
  (e: 'fit'): void;
  (e: 'deployed'): void;
}>();
const inventory = useInventoryStore();
const feeding = ref(false);
async function feedBed() {
  if (feeding.value) return;
  feeding.value = true;
  try { message.value = await machines.feedMoss(props.site.id) ? 'Nutrients delivered.' : 'Could not feed this bed. Check water, power and storage.'; }
  finally { feeding.value = false; }
}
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
const legacyRooms = computed(
  () => props.site.blueprintId === 'habitat_dome_01' && !props.site.floorPlan
);
const atmosphere = computed(() => atmosphericProcess(props.site.blueprintId));
const canMove = computed(() => !!atmosphere.value || port('belt', props.site.blueprintId, false));
const industry = computed(() => planetIndustry(props.site.blueprintId));
const generator = computed(() => props.site.blueprintId === METHANE_GENERATOR.host);
const options = computed(() => {
  if (generator.value) return Object.keys(METHANE_GENERATOR.fuel);
  const fixed = requiredBufferItem(props.site.blueprintId);
  return fixed ? [fixed] : items;
});
const free = computed(() =>
  Math.max(0, bufferCapacity(props.site.blueprintId) - usedCapacity(unit.value))
);
const { carried, loadLimit, collectLimit, planDrop } = useStockTransferLimits(
  () => unit.value?.stock,
  (item) => generator.value ? generatorRoom(unit.value?.stock, item) : free.value
);
const source = ref<'pack' | 'here'>();
function selectStock(item: string, shelf?: 'pack' | 'here') {
  source.value = shelf;
  itemId.value = item;
  message.value = '';
}
function dropStock(item: string, shelf: 'pack' | 'here', gesture: StockMove) {
  if (!moving.value || pending.value || !production.ready || !options.value.includes(item)) return;
  selectStock(item, shelf);
  const { quantity, direction, reason } = planDrop(
    item,
    shelf,
    gesture.quantity ?? amount.value,
    gesture.stack
  );
  if (!quantity) {
    message.value = reason;
    return;
  }
  amount.value = quantity;
  return transfer(item, quantity, direction, true, gesture.stack?.stackId);
}
const collectable = computed(() => (moving.value ? collectLimit(itemId.value) : 0));
const validAmount = computed(
  () => Number.isInteger(amount.value) && amount.value > 0 && production.ready && !pending.value
);
function moveItems() {
  moving.value = !moving.value;
  source.value = undefined;
  message.value = '';
  if (!moving.value) return;
  if (props.site.blueprintId === 'replicator_01') {
    const feed = manualFeed(recipe.value, unit.value);
    amount.value = feed.quantity;
    itemId.value = feed.id;
    return;
  }
  amount.value = 1;
  itemId.value =
    stock.value[0]?.[0] ?? options.value.find((id) => carried.value[id] > 0) ?? options.value[0];
}
const recipes = computed(() =>
  CraftingRegistry.getAllRecipes().filter(
    (r) => recipeFitsProcessor(r, props.site.blueprintId) && (props.site.blueprintId !== 'replicator_01' || (!r.requiresFactory && !r.poweredOnly))
  )
);
const inspector = useBuildingInspectorStore();
const orderDraft = computed(() => inspector.session(props.site.id).order);
const recipe = computed({
  get: () => orderDraft.value.recipe,
  set: (value: string) => {
    orderDraft.value.recipe = value;
    if (orderDraft.value.initialized && props.site.blueprintId === 'replicator_01')
      repeatDraft.value.repeat = unit.value?.repeatRecipe === value;
  },
});
const batches = computed({
  get: () => orderDraft.value.batches,
  set: (value: number) => {
    orderDraft.value.batches = value;
  },
});
const draftBaseline = computed({
  get: () => ({
    recipe: orderDraft.value.baselineRecipe,
    batches: orderDraft.value.baselineBatches,
  }),
  set: (value: { recipe: string; batches: number }) => {
    orderDraft.value.baselineRecipe = value.recipe;
    orderDraft.value.baselineBatches = value.batches;
  },
});
const message = ref('');
const { chooseRecipe, pendingRecipe, recipeError } = useRecipePreference(
  () => props.site,
  () => unit.value,
  (value) => {
    recipe.value = value;
  }
);

function selectRecipe(value: string | number | boolean) {
  if (recipe.value === String(value)) return;
  recipe.value = String(value);
  void chooseRecipe(recipe.value);
}
function savedRepeat(id: string) {
  return props.site.blueprintId === 'replicator_01'
    ? !!id && unit.value?.repeatRecipe === id
    : !!unit.value?.continuous;
}
const repeatDraft = computed(() => orderDraft.value as typeof orderDraft.value & {
  repeat?: boolean;
  baselineRepeat?: boolean;
});
const repeat = computed({
  get: () => repeatDraft.value.repeat ?? savedRepeat(recipe.value),
  set: (value: boolean) => { repeatDraft.value.repeat = value; },
});
const baselineRepeat = computed({
  get: () => repeatDraft.value.baselineRepeat ?? savedRepeat(recipe.value),
  set: (value: boolean) => { repeatDraft.value.baselineRepeat = value; },
});
watch(
  [() => props.site.id, () => production.ready],
  () => {
    if (!production.ready || orderDraft.value.initialized) return;
    recipe.value = initialRecipe(props.site, unit.value);
    batches.value = unit.value?.batches || 1;
    draftBaseline.value = { recipe: unit.value?.recipeId ?? '', batches: unit.value?.batches ?? 0 };
    repeat.value = baselineRepeat.value = savedRepeat(recipe.value);
    orderDraft.value.initialized = true;
    if (props.feature === 'cargo' && !props.embedded) moveItems();
  },
  { immediate: true }
);
// Follow a promoted live order only while the player's draft is still clean.
watch(
  () => unit.value?.recipeId,
  (current, previous) => {
    if (!current || current === previous || !orderDraft.value.initialized) return;
    if (
      recipe.value !== draftBaseline.value.recipe ||
      batches.value !== draftBaseline.value.batches
    )
      return;
    recipe.value = current;
    batches.value = unit.value?.batches || 1;
    draftBaseline.value = { recipe: current, batches: unit.value?.batches ?? 0 };
  }
);
const order = computed(() => CraftingRegistry.getById(recipe.value));
const inputs = computed(() =>
  Object.entries(recipeInputs(recipe.value)).map(([item, q]) => {
    const have = unit.value?.stock[item] ?? 0;
    return { item, q, have, load: Math.min(loadLimit(item), Math.max(0, q - have)) };
  })
);
async function transfer(
  item: string,
  q: number,
  direction: 'deposit' | 'withdraw',
  dropped = false,
  stackId?: string
) {
  if (pending.value || !production.ready) return;
  const id = props.site.id;
  pending.value = 'transfer';
  message.value = '';
  try {
    const ok = await transferStock(id, item, q, direction, stackId);
    if (id === props.site.id)
      message.value =
        ok && dropped
          ? `${production.message} ${q} ${getItemDisplayName(item)}`
          : production.message;
  } catch (error) {
    if (id === props.site.id)
      message.value = error instanceof Error ? error.message : 'Check saved stock before retrying.';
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
    repeat.value !== baselineRepeat.value ||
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
      if (saved) { draftBaseline.value = submitted; baselineRepeat.value = submitted.repeat; }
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
    colony.data.names[props.site.id],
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
const masterOn = computed(() => !machines.manuallyDisabled[props.site.id]);
const pauseLabel = computed(
  () => (masterOn.value ? 'Pause' : 'Resume') + (factory.value ? ' production' : ' station')
);
</script>
<template>
  <div class="station" :class="{ hauler, transferring: moving }" data-testid="station-inspector">
    <header v-if="!feature && !embedded" class="station-heading">
      <div>
        <h2>{{ colony.data.names[site.id] || BuildRegistry.getById(site.blueprintId)?.name }}</h2>
        <small>{{
          colony.data.names[site.id]
            ? BuildRegistry.getById(site.blueprintId)?.name
            : site.id.length > 18
              ? site.id.slice(-12)
              : site.id
        }}</small>
        <span
          class="station-status"
          data-testid="station-status"
          :class="{ running, paused: !enabled }"
          >{{ stationStatus }}</span
        >
      </div>
      <button class="full-console" aria-label="Full console ↗" @click="emit('console')">
        <WorldBuildIcon name="console" />Full console
      </button>
      <InfoTooltip label="Station information" :text="info" />
    </header>
    <div class="station-body">
      <section v-if="!feature && !moving && site.blueprintId === SEEDER" class="station-metrics" :data-testid="embedded ? undefined : 'irrigation'">
        <strong>Bed priming</strong>
        <button v-if="inventory.loadout.hand?.id === 'nutrient_can' && (site.irrigatedLitres ?? 0) < MATURE_LITRES" :disabled="!enabled || !inventory.getItemById('water') || feeding" @click="feedBed">Apply nutrients · 1 water</button>
        <progress aria-label="Bed priming" :value="site.irrigatedLitres ?? 0" :max="MATURE_LITRES" />
        <span>{{ Math.floor(Math.min(1, (site.irrigatedLitres ?? 0) / MATURE_LITRES) * 100) }}% primed · {{ (site.irrigatedLitres ?? 0).toFixed(2) }} / {{ MATURE_LITRES }} L delivered</span>
      </section>
      <OutdoorStandPanel v-if="!feature && !moving && site.blueprintId === SEEDER" :id="site.id" :powered="enabled && machines.powerGridStats.efficiency >= 1 && machines.powerGridStats.totalGenerationKw > 0" />
      <AtmospherePanel v-if="!feature && !moving && (industry || [EXCHANGE, SEEDER, LANDER, 'habitat_dome_01', 'residential_tower_01'].includes(site.blueprintId))" :site-id="site.id" />
      <slot name="ratios" />
      <slot name="junction" />
      <TransitDesigner v-if="!feature && district(site)" :key="site.id" :site="site" />
      <template v-if="!feature && !moving && site.blueprintId === FARM">
        <SoyPanel :key="site.id" :id="site.id" />
        <AtmospherePanel :site-id="site.id" />
      </template>
      <FoodStation
        v-else-if="!feature && !moving && ['freezer_01','grocery_01','restaurant_01','digester_01'].includes(site.blueprintId)"
        :key="site.id"
        :site="site"
      />
      <BiologyPanel v-else-if="!feature && !moving" :key="site.id" :id="site.id" />
      <GeneratorFuel
        v-if="generator && !feature && !moving"
        :unit="unit"
        :enabled="enabled"
        connectable
        @pipe="emit('connect', 'pipe', false, $event)"
      />
      <AtmosphericPanel
        v-if="atmosphere && !feature && !moving"
        :key="site.id"
        :id="site.id"
        :blueprint-id="site.blueprintId"
        :controls="false"
      />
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
      <PlanetSupply v-if="industry && !moving && !feature" :station="industry" :unit="unit" :carried="carried[industry.item] ?? 0">
        <div class="station-links">
          <button @click="emit('connect', 'belt', false, industry.item)"><WorldBuildIcon name="belt" />Feed {{ getItemDisplayName(industry.item) }} by belt</button>
          <button :disabled="!production.ready || !!pending || free < industry.quantity || (carried[industry.item] ?? 0) < industry.quantity" @click="transfer(industry.item, industry.quantity, 'deposit')"><WorldBuildIcon name="load" />Load {{ industry.quantity }} from pack</button>
        </div>
      </PlanetSupply>
      <div
        v-if="
          !embedded && !feature && !hauler && (!processor || moving) && (canMove || legacyRooms)
        "
        class="station-links"
      >
        <button v-if="legacyRooms" @click="emit('rooms')">
          <WorldBuildIcon name="rooms" />Arrange rooms
        </button>
        <button v-if="canMove" :aria-expanded="moving" @click="moveItems">
          <WorldBuildIcon :name="moving ? 'back' : 'transfer'" />{{
            moving ? 'Back to controls' : 'Move items'
          }}
        </button>
      </div>
      <FactoryBays
        v-if="site.factoryLayout === 1"
        v-show="!moving"
        :key="site.id"
        :site-id="site.id"
        :initial-bay="initialBay"
        :inspector-draft="embedded"
        @route="(item, inbound) => emit('connect', 'belt', !inbound, item)"
      />
      <StorageTransfer
        v-if="moving && site.blueprintId === 'storage_depot_01'"
        :key="site.id"
        :site="site"
        compact
      />
      <template v-else-if="moving">
        <StockView
          :stock="unit?.stock"
          :allowed="options"
          :selected="itemId"
          :storage="false"
          :source="source"
          :disabled="!production.ready || !!pending"
          @select="selectStock"
          @transfer="dropStock"
        />
        <div v-if="message" class="station-feedback" role="status">{{ message }}</div>
        <div class="transfer-form">
          <IconSelect
            :model-value="itemId"
            label="Transfer item"
            :disabled="!!pending"
            @update:model-value="selectStock(String($event))"
            :options="
              options.map((id) => ({
                value: id,
                label: getItemDisplayName(id),
                item: id,
                description: `${carried[id] ?? 0} in pack · ${unit?.stock[id] ?? 0} here`,
              }))
            "
          />
          <QuantityControl
            v-model="amount"
            label="Quantity"
            :disabled="!!pending"
            :min="1"
            :max="bufferCapacity(site.blueprintId)"
            :increments="[5, 10, 100]"
          />
          <button
            :disabled="!validAmount || amount > loadLimit(itemId)"
            @click="transfer(itemId, amount, 'deposit')"
          >
            <WorldBuildIcon name="load" />Load from pack
          </button>
          <button
            :disabled="!validAmount || amount > collectable"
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
          <div v-if="!embedded && !feature" class="station-links">
            <button :aria-expanded="moving" @click="moveItems">
              <WorldBuildIcon name="transfer" />Move items
            </button>
          </div>
          <RecipeRoutes
            :recipe-id="order.id"
            :stock="unit?.stock"
            :loads="Object.fromEntries(inputs.map(({ item, load }) => [item, load]))"
            :disabled="!production.ready || !!pending"
            :draft="orderChanged"
            @route="(item, inbound) => emit('connect', 'belt', !inbound, item)"
            @load="(item, quantity) => transfer(item, quantity, 'deposit')"
          />
          <form class="order-form" @submit.prevent="schedule">
            <IconSelect
              class="recipe-field"
              :model-value="recipe"
              label="Automatic recipe"
              @update:model-value="selectRecipe"
              :busy="pendingRecipe"
              :options="
                recipes.map((r) => ({
                  value: r.id,
                  label: r.name,
                  item: r.outputItemId,
                  description:
                    (r.level ?? 1) > colony.level
                      ? `Unlocks at level ${r.level}`
                      : `${Object.entries(r.inputs)
                          .map(([item, q]) => `${q} ${item}`)
                          .join(
                            ' + '
                          )} → ${r.outputQuantity} ${getItemDisplayName(r.outputItemId)}`,
                  disabled: (r.level ?? 1) > colony.level,
                }))
              "
            />
            <small v-if="recipeError" role="alert">{{ recipeError }}</small>
            <RepeatOrder v-model="repeat" />
            <QuantityControl
              v-if="!repeat"
              v-model="batches"
              label="Batches"
              :min="0"
              :max="100"
              :increments="[5, 10, 100]"
              hint="0 stops the order"
              required
            />
            <div class="order-actions">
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
              <div class="order-meta">
                <span v-if="orderChanged" class="draft-label" title="Unsaved order"
                  >Unsaved order</span
                ><InfoTooltip
                  label="Order information"
                  :text="
                    'Save a recipe and batch count before routing its inputs. Each cycle needs ' +
                    cycleSeconds(recipe) +
                    ' powered seconds. Zero batches stops the order. Paused or unpowered progress is retained.'
                  "
                />
              </div>
            </div>
          </form>
        </template>
        <details
          v-if="!embedded && !feature && !hauler && !$slots.junction"
          class="station-ports"
          :open="!processor"
        >
          <summary><WorldBuildIcon name="connect" />Connections</summary>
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
        <details
          v-if="!embedded && !feature && stock.length && port('belt', site.blueprintId, true)"
          class="station-ports"
        >
          <summary><WorldBuildIcon name="belt" />Route stock · {{ stock.length }}</summary>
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
      <RecoveryActions v-if="!hideRecovery && !moving && !feature && site.blueprintId !== 'excavator_01'" :building-id="site.id" />
      <div v-if="!moving && message" class="station-feedback" role="status">{{ message }}</div>
    </div>
    <footer
      v-if="!embedded && !feature && site.blueprintId !== 'terrain_pad_01'"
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
          masterOn
            ? 'Pause this station using standby. Keep the saved order, powered progress and all buffered items.'
            : 'Resume this station from standby.'
        "
        action
        @activate="machines.toggleMachineEnabled(site.id)"
        ><WorldBuildIcon :name="masterOn ? 'pause' : 'play'"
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
      <span v-else aria-hidden="true"></span>
    </footer>
  </div>
</template>
<style scoped>
.station {
  min-width: 0;
  color: #e1edf3;
}
.station :deep(button) {
  min-height: 44px;
  min-width: 44px;
  box-sizing: border-box;
  max-width: 100%;
  border: 1px solid #4b7284;
  border-radius: 7px;
  background: #193545;
  color: inherit;
  padding: 8px 10px;
  cursor: pointer;
  font: inherit;
  white-space: normal;
  overflow-wrap: anywhere;
}
.station :deep(button:disabled) {
  opacity: 0.5;
  cursor: default;
}
.station :deep(button:focus-visible) {
  outline: 2px solid #87dfef;
  outline-offset: 2px;
}
.station-heading {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 44px;
  align-items: center;
  gap: 4px;
  padding: 10px 12px;
  border-bottom: 1px solid #345361;
}
.station .full-console {
  font-size: 12px;
  padding-inline: 6px;
}
h2 {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  margin: 0;
  font: 600 17px/1.3 system-ui;
  color: #e6f1f6;
  overflow-wrap: anywhere;
}
.station-heading small {
  color: #abc6d0;
  font-size: 11px;
}
.station-status {
  display: block;
  font-size: 12px;
  color: #efbf82;
  min-width: 0;
  overflow-wrap: anywhere;
}
.station-status.running {
  color: #91dbb8;
}
.station-status.paused {
  color: #abc6d0;
}
.station-body {
  padding: 12px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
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
  grid-template-columns: repeat(2, minmax(0, 1fr));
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
.order-actions { grid-column: 1/-1; display: flex; align-items: center; gap: 8px; }
.order-actions > button { flex: 1; }
.order-form .recipe-field:has(+ .repeat-order),
.order-form > button {
  grid-column: 1/-1;
}
.transfer-form > .icon-select,
.transfer-form > .quantity-control {
  grid-column: 1/-1;
}
.order-form {
  grid-template-columns: minmax(0, 1fr) 152px;
  align-items: start;
}
.order-form > .icon-select {
  grid-column: auto;
}
.order-form :deep(.quantity-control > label),
.order-form :deep(.select-label) {
  min-height: 18px;
  line-height: 18px;
  display: block;
}
.order-form :deep(.quantity-jumps button) {
  white-space: nowrap;
  overflow-wrap: normal;
  padding-inline: 4px;
  font-size: 12px;
}
.recipe-field :deep(.select-copy > small) {
  display: none;
}
.station {
  container-type: inline-size;
}
@container (max-width: 319px) {
  .station .full-console :deep(.build-icon) {
    display: none;
  }
  .order-form {
    grid-template-columns: minmax(0, 1fr);
  }
}
.transfer-form > button {
  font-size: 12px;
}
.order-meta {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
  min-height: 20px;
  margin-top: 0;
}
.draft-label {
  font-size: 11px;
  color: #efbf82;
}
.order-meta :deep(.info-tooltip-trigger) {
  min-height: 44px;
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
  min-height: 44px;
  display: flex;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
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
.station-controls > :first-child :deep(button) {
  white-space: nowrap;
  overflow-wrap: normal;
  padding-inline: 4px;
  gap: 4px;
  font-size: 12px;
}
.station-controls :deep(.station-pause button) {
  min-width: 44px;
}
.station-controls .station-collect {
  font-size: 12px;
  padding-inline: 8px;
  overflow-wrap: normal;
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
@media (max-height: 600px) {
  .transferring .station-controls {
    position: static;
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

<style scoped>
@media (max-width: 480px) {
  .transfer-form {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>

<template>
  <section
    v-if="site"
    class="production"
    aria-labelledby="production-title"
    data-testid="production-panel"
  >
    <header :class="{ 'storage-heading': isStorage }">
      <h3 id="production-title">
        {{ site.blueprintId === 'industrial_factory_01' ? 'Factory control · ' : ''
        }}{{ role?.code ? `Terr-${role.code} · ` : ''
        }}{{
          (generator && METHANE_GENERATOR.name) ||
          atmosphere?.name ||
          industry?.name ||
          role?.name ||
          (site.blueprintId === 'industrial_factory_01' ? 'Production line' : 'Base storage')
        }}
      </h3>
      <span>{{ unit?.status || 'Ready to configure' }}</span>
    </header>
    <p v-if="!production.ready" role="alert">
      {{ production.message || 'Loading saved machine stock…' }}
      <button @click="production.load()">
        <WorldBuildIcon name="reset" />
        Retry
      </button>
    </p>
    <template v-else>
      <GeneratorFuel v-if="generator" :unit="unit" :enabled="machines.isMachineEnabled(site.id)" />
      <AtmosphericPanel
        v-if="atmosphere"
        :key="site.id"
        :id="site.id"
        :blueprint-id="site.blueprintId"
      />
      <FactoryBays
        v-if="site.factoryLayout === 1"
        :key="site.id"
        :site-id="site.id"
        @route="routeItem"
      />
      <section v-if="site.blueprintId === 'industrial_factory_01'" data-testid="flight-deck">
        <strong>District drones · {{ transit.fuel }} / 96 flights</strong>
        <p>
          {{ production.data.flightDeck?.flights ?? 0 }} launches ·
          {{
            transit.enabled
              ? transit.fuel
                ? 'Dispatch active'
                : 'Awaiting fuel'
              : production.data.flightDeck?.dispatch
                ? 'Waiting for power'
                : 'Departures paused'
          }}
        </p>
        <div class="console-metrics">
          <span><ResourceItemIcon item="frozen_co2" decorative />1 CO₂</span
          ><span><ResourceItemIcon item="water" decorative />2 Water</span><span>→ 8 flights</span
          ><InfoTooltip
            label="Flight fuel information"
            text="One Frozen CO₂ and two Water from your pack provide methalox for eight flights. Each launch spends one charge. Stored methane and oxygen can also supply fuel."
          />
        </div>
        <button :disabled="sendingOrder" type="button" @click="issueOrder(site.id, 'refuel')">
          <WorldBuildIcon name="load" />
          Produce methalox
        </button>
        <button :disabled="sendingOrder" type="button" @click="issueOrder(site.id, 'refuelGas')">
          <WorldBuildIcon name="load" />Use stored gases · 1 methane + 2 oxygen
        </button>
        <button :disabled="sendingOrder" type="button" @click="issueOrder(site.id, 'toggle')">
          <WorldBuildIcon name="power" />
          {{ production.data.flightDeck?.dispatch ? 'Pause flights' : 'Enable flights' }}
        </button>
      </section>
      <ProductionFlow
        v-if="processor && flowRecipe"
        :hide-upcoming="sharedQueue"
        :recipe-id="flowRecipe.id"
        :unit="unit"
        :running="running"
        :preview="!liveRecipe"
      />
      <form v-if="site.blueprintId === 'hauler_01'" @submit.prevent="issueOrder(site.id, 'route')">
        <section class="dispatch" :class="{ active: unit?.autopilot }">
          <div>
            <strong>{{ unit?.autopilot ? 'Autopilot on' : 'Manual route' }}</strong>
            <button
              type="button"
              data-testid="console-autopilot"
              :disabled="sendingOrder || (routeLocked && !(unit?.autopilot && unit.cargo))"
              @click="issueOrder(site.id, 'autopilot')"
            >
              {{
                unit?.stopAfterDelivery
                  ? 'Keep autopilot on'
                  : unit?.autopilot
                    ? unit.cargo
                      ? 'Stop after delivery'
                      : unit.manualRoute
                        ? 'Resume manual route'
                        : 'Turn off autopilot'
                    : 'Enable autopilot'
              }}
            </button>
          </div>
          <p v-if="unit?.autopilot && unit.sourceId && unit.destinationId && unit.itemId">
            {{ unit.cargo?.quantity ?? unit.dispatchQuantity }} {{ itemName(unit.itemId) }} ·
            {{ stopName(unit.sourceId) }} → {{ stopName(unit.destinationId) }}
          </p>
          <small v-if="unit?.dispatchReason && unit.dispatchReason !== unit.status">{{
            unit.dispatchReason
          }}</small>
          <small v-if="unit?.stopAfterDelivery"
            >{{ unit.manualRoute ? 'Manual route resumes' : 'Truck parks' }} after delivery.</small
          >
          <small v-else-if="routeLocked && !unit?.cargo"
            >Route controls unlock at the road exit.</small
          >
          <InfoTooltip
            v-else
            label="Autopilot information"
            text="Autopilot supplies queued recipes and atmospheric stations from producers or their output storage. Connect storage to a factory by conveyor to receive deliveries there."
          />
        </section>
        <template v-if="!unit?.autopilot">
          <IconSelect
            v-model="sourceId"
            label="Pickup buffer"
            placeholder="Choose source"
            :disabled="routeLocked"
            :options="endpointOptions.map(o => ({ ...o, disabled: servesMeals(o.blueprintId) }))"
          />
          <IconSelect
            v-model="destinationId"
            label="Drop-off buffer"
            placeholder="Choose destination"
            :disabled="routeLocked"
            :options="endpointOptions.map((o) => ({ ...o, disabled: o.value === sourceId || o.blueprintId === 'hydroponics_01' }))"
          />
          <IconSelect
            v-model="resource"
            label="Cargo resource"
            :disabled="routeLocked"
            :options="resourceOptions"
          />
          <button
            :disabled="
              sendingOrder ||
              routeLocked ||
              !sourceId ||
              !destinationId ||
              sourceId === destinationId
            "
            type="submit"
          >
            <WorldBuildIcon name="save" />
            Save transport route
          </button>
        </template>
        <p v-if="unit?.cargo" data-testid="rover-cargo-status">
          On board: {{ unit.cargo.quantity }} {{ itemName(unit.cargo.itemId) }} ·
          {{ cargoNarration(unit) }}
        </p>
        <button
          v-if="unit?.cargo"
          type="button"
          :disabled="sendingOrder || onFreightRoad(unit)"
          @click="issueOrder(site.id, 'recover')"
        >
          <WorldBuildIcon name="collect" />
          {{
            onFreightRoad(unit)
              ? 'Recover cargo after road exit'
              : 'Recover onboard cargo to inventory'
          }}
        </button>
        <div class="console-metrics">
          <span>4 items / trip</span><span>80 m</span
          ><InfoTooltip
            label="Transport information"
            text="Two seconds at each dock. Keep approaches clear. A powered Terr-H recharges nearby trucks, even on reserve power."
          />
        </div>
        <p v-if="unit?.motion">
          Driven {{ unit.motion.odometer.toFixed(1) }} m ·
          {{ (unit.energyWh ?? 200).toFixed(1) }} Wh remaining
        </p>
      </form>
      <PlanetSupply
        v-else-if="industry"
        :station="industry"
        :unit="unit"
        :carried="carriedQuantity"
      >
        <button type="button" @click="routeItem(industry.item, true)">
          <WorldBuildIcon name="belt" />Feed {{ itemName(industry.item) }} by belt
        </button>
      </PlanetSupply>
      <template v-else-if="site.blueprintId === 'rover_pad_01'"
        ><div class="console-metrics">
          <span>5 kW</span><span>18 m</span
          ><InfoTooltip
            label="Depot maintenance information"
            text="Load Maintenance Kits below. One kit repairs 25 condition after 20 powered seconds. Charging takes priority."
          />
        </div>
        <p>
          {{ unit?.maintenanceTarget || 'No repair waiting' }} ·
          {{ (unit?.maintenanceProgress || 0).toFixed(1) }} / 20 seconds
        </p></template
      >
      <template v-else-if="site.blueprintId === 'excavator_01'">
        <template v-if="unit?.oreDepositId">
          <template v-if="assignedOre">
            <p data-testid="ore-production-reserve">
              {{ oreItemName(assignedOre.itemId) }} ·
              {{ Math.max(0, assignedOre.capacity - assignedOre.spent) }} /
              {{ assignedOre.capacity }} raw units remaining in this vein · 6 kW
            </p>
            <p>
              {{ (production.data.ore?.loose[assignedOre.id] ?? 0).toFixed(2) }} m³ exposed ore-rich
              rock · {{ ORE_VOLUME_PER_UNIT }} m³ per raw unit
            </p>
            <p v-if="oreAccess" data-testid="ore-access-progress">
              Access work · {{ oreAccess.completed }} / {{ oreAccess.total }} strokes passed
            </p>
            <p>
              Work cycle · {{ (unit.progress ?? 0).toFixed(1) }} / 5 powered seconds · up to 1 raw
              unit per cycle after ore is exposed
            </p>
            <small v-if="assignedOre.spent >= assignedOre.capacity"
              >Ore reserve exhausted. Haul buffered ore and assign a fresh vein; existing cuts or
              rubble do not renew this reserve.</small
            >
            <InfoTooltip
              v-else
              label="Ore extraction information"
              text="Access boring can take several work cycles before ore reaches the buffer. Full output, standby, blocked supports or unloaded terrain pause work. Local regolith uses a separate finite ledger."
            />
          </template>
          <p v-else>
            Saved ore target unavailable. Load its survey records or select another collection
            target below.
          </p>
        </template>
        <template v-else
          ><p>
            {{ ground.left }} / {{ ground.capacity }} regolith remaining in this shared 12 m cell ·
            1 item / 5 powered seconds · 6 kW
          </p>
          <InfoTooltip
            label="Regolith extraction information"
            text="The collector stops at full storage or depleted ground. Move to a fresh cell to continue; rebuilding does not renew its stock."
          />
        </template>
      </template>
      <template v-else-if="site.blueprintId === 'polar_harvester_01'">
        <p>
          Exposed stock: {{ polar.kind ? itemName(polar.kind) : 'None' }} · 1 kg / 10 powered
          seconds · 6 kW
        </p>
        <div class="console-metrics">
          <span><ResourceItemIcon item="frozen_co2" decorative />{{ polar.co2.left }} kg CO₂</span
          ><span
            ><ResourceItemIcon item="water_ice" decorative />{{ polar.water.left }} kg Water
            Ice</span
          ><InfoTooltip
            label="Polar reserve information"
            text="Shares finite stock with hand harvesting. Frozen CO₂ cover is removed before underlying water ice. Place at polar surface deposits; ordinary buried water uses an extractor."
          />
        </div>
      </template>
      <StorageTransfer v-if="isStorage" :key="site.id" :site="site" />
      <template v-else-if="capacity">
        <h4 v-if="replicator" class="feed-heading">
          <WorldBuildIcon name="load" />Manual feed
          <small>Buffer · {{ usedCapacity(unit) }} / {{ capacity }}</small>
        </h4>
        <h4 v-else>Item buffer · {{ usedCapacity(unit) }} / {{ capacity }}</h4>
        <StockView
          :stock="unit?.stock"
          :allowed="options.map((item) => item.id)"
          :selected="resource"
          :storage="false"
          :disabled="transferBlocked"
          @select="selectStock"
          @transfer="dropStock"
        />
        <div class="transfer" :class="{ 'manual-feed': replicator }">
          <IconSelect
            v-model="resource"
            @change="feedEdited = true"
            label="Resource"
            :options="resourceOptions"
          />
          <QuantityControl
            v-model="quantity"
            @update:model-value="feedEdited = true"
            label="Quantity"
            :min="1"
            :max="capacity"
            :increments="[5, 10, 100]"
          />
          <button
            :disabled="transferBlocked || !validQuantity || quantity > loadLimit"
            @click="transferItems('deposit')"
          >
            <WorldBuildIcon name="load" />
            Load from inventory
          </button>
          <button
            :disabled="transferBlocked || !validQuantity || quantity > collectLimit"
            @click="transferItems('withdraw')"
          >
            <WorldBuildIcon name="collect" />
            Collect to inventory
          </button>
        </div>
        <p
          v-if="transferMessage && (replicator || transferMessage !== production.message)"
          role="status"
          class="message"
        >
          {{ transferMessage }}
        </p>
      </template>
      <form class="processor-order" v-if="processor" @submit.prevent="issueOrder(site.id, 'batch')">
        <IconSelect
          :model-value="recipeId"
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
                  : `${r.outputQuantity} ${itemName(r.outputItemId)} · ${cycleSeconds(r.id)} powered seconds`,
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
        />
        <div class="order-actions">
          <button
            v-if="!repeat && replicator && unit?.batches && batches > 0"
            type="button"
            :disabled="sendingOrder || (unit.upcoming?.length ?? 0) >= MAX_UPCOMING_ORDERS"
            @click="issueOrder(site.id, 'append')"
          >
            <WorldBuildIcon name="add" /> Queue
          </button>
          <button
            v-if="!replicator || !unit?.upcoming?.length || !batches"
            :disabled="sendingOrder"
            type="submit"
          >
            <WorldBuildIcon name="save" />{{
              repeat
                ? 'Save repeating order'
                : batches === 0 && unit?.upcoming?.length
                  ? 'Stop and clear queue'
                  : 'Save batch order'
            }}
          </button>
          <InfoTooltip
            label="Production order information"
            :text="`Queue adds work after the current order. Save replaces it and resets progress. Each batch takes ${cycleSeconds(recipeId)} powered seconds. Payment and output commit together. Zero stops all queued work and keeps the buffer.`"
          />
        </div>
        <RecipeRoutes
          v-if="selectedRecipe"
          :recipe-id="selectedRecipe.id"
          :stock="unit?.stock"
          :draft="selectedRecipe.id !== unit?.recipeId"
          @route="routeItem"
        />
      </form>
      <p
        v-if="
          production.message &&
          !isStorage &&
          (!replicator || production.message !== transferMessage)
        "
        role="status"
        class="message"
      >
        {{ production.message }}
      </p>
    </template>
  </section>
</template>
<script setup lang="ts">
import { initialRecipe, manualFeed, useRecipePreference } from './replicatorChoice';
import { cycleSeconds } from '@/models/machines/ProcessorQueue';
import ProductionFlow from './ProductionFlow.vue';
import RecipeRoutes from './RecipeRoutes.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import IconSelect from './IconSelect.vue';
import QuantityControl from './QuantityControl.vue';
import InfoTooltip from './InfoTooltip.vue';
import RepeatOrder from './RepeatOrder.vue';
import PlanetSupply from './PlanetSupply.vue';
import { planetIndustry, requiredBufferItem, servesMeals } from '@/models/machines/PlanetIndustry';
import WorldBuildIcon from './WorldBuildIcon.vue';
import FactoryBays from './FactoryBays.vue';
import { computed, ref, watch } from 'vue';
import { onFreightRoad } from '@/models/machines/FreightOrders';
import { oreItemName } from '@/models/machines/OreSurveyPresentation';
import { ORE_VOLUME_PER_UNIT } from '@/models/terrain/UndergroundOre';
import { cargoNarration } from '@/models/machines/CargoPresentation';
import { oreWorkStrokes } from '@/models/terrain/OreWorkPlan';
import { engineToOre, oreToEngine } from '@/models/terrain/OreCoordinates';
import StorageTransfer from './StorageTransfer.vue';
import StockView from './StockView.vue';
import AtmosphericPanel from './AtmosphericPanel.vue';
import GeneratorFuel from './GeneratorFuel.vue';
import { METHANE_GENERATOR, generatorRoom } from '@/models/machines/MethaneGenerator';
import { atmosphericProcess } from '@/models/machines/AtmosphericProcessing';
import { MAX_UPCOMING_ORDERS } from '@/models/machines/FactoryBays';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { CraftingRegistry, recipeFitsProcessor } from '@/models/building/CraftingRecipe';
import {
  bufferCapacity,
  groundDeposit,
  productionItem,
  productionItemIds,
  PRODUCTION_BLUEPRINTS,
  usedCapacity,
  type ProductionSite,
} from '@/models/machines/Production';
import { terrRole } from '@/models/machines/Fleet';
import { polarSurfaceAt } from '@/models/terrain/PolarBiome';
import { transferStock, useStockTransferLimits, type StockMove } from './stockTransfer';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useTransitStore } from '@/stores/transitStore';
defineProps<{ sharedQueue?: boolean }>();
const transit = useTransitStore();
// Background simulation saves use the same IDB queue. Don't disable controls
// between pointer-down and click when the next simulation tick begins.
const sendingOrder = ref(false);
async function issueOrder(
  id: string,
  action: 'append' | 'refuelGas' | 'refuel' | 'toggle' | 'batch' | 'route' | 'recover' | 'autopilot'
) {
  if (sendingOrder.value) return;
  const cargo = production.data.units[id]?.cargo;
  if ((action === 'route' && cargo) || (action === 'recover' && !cargo)) return;
  sendingOrder.value = true;
  try {
    if (action === 'append')
      await production.configureProcessor(id, recipeId.value, batches.value, 'append');
    else if (action === 'batch')
      await production.configureProcessor(
        id,
        recipeId.value,
        repeat.value ? 'continuous' : batches.value
      );
    else if (action === 'autopilot') {
      const current = production.data.units[id];
      await production.setAutopilot(id, !current?.autopilot || !!current.stopAfterDelivery);
    } else if (action === 'route')
      await production.configureRoute(id, sourceId.value, destinationId.value, resource.value);
    else if (action === 'recover') {
      if (cargo) await production.transfer(id, cargo.itemId, cargo.quantity, 'withdraw');
    } else await transit[action](id);
  } finally {
    sendingOrder.value = false;
  }
}
const production = useProductionStore(),
  buildings = useBuildingStore(),
  machines = useMachineStore(),
  colony = useColonyStore();
const site = computed(() =>
  buildings.placedBuildings.find(
    (s) =>
      s.id === machines.activeBuildingId &&
      (PRODUCTION_BLUEPRINTS as readonly string[]).includes(s.blueprintId)
  )
);
const unit = computed(() => (site.value ? production.data.units[site.value.id] : undefined));
const atmosphere = computed(() => atmosphericProcess(site.value?.blueprintId ?? ''));
const assignedOre = computed(() =>
  unit.value?.oreDepositId ? production.data.ore?.deposits[unit.value.oreDepositId] : undefined
);
const oreAccess = computed(() => {
  if (!site.value || !assignedOre.value || !oreToEngine(assignedOre.value)) return null;
  try {
    const total = oreWorkStrokes(engineToOre(site.value.position), assignedOre.value).filter(
      (stroke) => stroke.phase === 'access'
    ).length;
    return { total, completed: Math.min(total, unit.value?.oreCursor ?? 0) };
  } catch {
    return null;
  }
});
const role = computed(() => terrRole(site.value?.blueprintId || ''));
const capacity = computed(() => bufferCapacity(site.value?.blueprintId || 'hauler_01'));
const replicator = computed(() => site.value?.blueprintId === 'replicator_01');
const industry = computed(() => planetIndustry(site.value?.blueprintId ?? ''));
const generator = computed(() => site.value?.blueprintId === METHANE_GENERATOR.host);
const isStorage = computed(() => site.value?.blueprintId === 'storage_depot_01');
const recipes = computed(() =>
  CraftingRegistry.getAllRecipes().filter(
    (recipe) =>
      recipeFitsProcessor(recipe, site.value?.blueprintId ?? '') &&
      (site.value?.blueprintId !== 'replicator_01' ||
        (!recipe.requiresFactory && !recipe.poweredOnly))
  )
);
const recipeId = ref('refine_iron_ore'),
  batches = ref(1),
  repeat = ref(false),
  resource = ref('regolith'),
  quantity = ref(3),
  sourceId = ref(''),
  destinationId = ref('');
const transferInFlight = ref(false),
  transferMessage = ref('');
// Background commits share the durable queue, but must not disable a pointer target
// between pointerdown/up. Only the player's own transfer locks these buttons.
const transferBlocked = computed(() => transferInFlight.value);
async function transferItems(direction: 'deposit' | 'withdraw', stackId?: string) {
  const current = site.value;
  if (!current || transferInFlight.value) return;
  transferInFlight.value = true;
  transferMessage.value = '';
  try {
    await transferStock(current.id, resource.value, quantity.value, direction, stackId);
    transferMessage.value = production.message;
  } catch (error) {
    transferMessage.value =
      error instanceof Error
        ? error.message
        : 'Could not confirm transfer. Review saved counts before retrying.';
  } finally {
    transferInFlight.value = false;
  }
}
const carriedQuantity = computed(() => stockLimits.carried.value[resource.value] ?? 0);
const validQuantity = computed(() => Number.isInteger(quantity.value) && quantity.value > 0);
const stockLimits = useStockTransferLimits(
  () => unit.value?.stock,
  (item) => generator.value ? generatorRoom(unit.value?.stock, item) : capacity.value - usedCapacity(unit.value)
);
const loadLimit = computed(() => stockLimits.loadLimit(resource.value));
const collectLimit = computed(() => stockLimits.collectLimit(resource.value));
function selectStock(id: string, source: 'pack' | 'here') {
  resource.value = id;
  feedEdited.value = true;
  transferMessage.value = '';
  const limit = source === 'pack' ? loadLimit.value : collectLimit.value;
  quantity.value = Math.min(limit || 1, validQuantity.value ? quantity.value : 1);
}
function dropStock(id: string, source: 'pack' | 'here', gesture: StockMove) {
  if (transferBlocked.value) return;
  const plan = stockLimits.planDrop(id, source, gesture.quantity ?? quantity.value, gesture.stack);
  if (!plan.quantity) {
    transferMessage.value = plan.reason;
    return;
  }
  selectStock(id, source);
  quantity.value = plan.quantity;
  void transferItems(plan.direction, gesture.stack?.stackId);
}
const selectedRecipe = computed(() => CraftingRegistry.getById(recipeId.value));
const processor = computed(
  () =>
    site.value?.blueprintId === 'replicator_01' ||
    (site.value?.blueprintId === 'industrial_factory_01' && site.value.factoryLayout !== 1)
);
const liveRecipe = computed(() =>
  unit.value?.recipeId ? CraftingRegistry.getById(unit.value.recipeId) : undefined
);
const flowRecipe = computed(() => liveRecipe.value ?? selectedRecipe.value);
const running = computed(
  () =>
    !!site.value &&
    machines.isMachineEnabled(site.value.id) &&
    unit.value?.status === 'Processing' &&
    (unit.value?.batches ?? 0) > 0
);
function routeItem(item: string, inbound: boolean) {
  const id = site.value?.id;
  if (!id) return;
  buildings.enterWorldBuild(id, {
    kind: 'belt',
    from: inbound ? '' : id,
    to: inbound ? id : '',
    item,
    bends: [],
    reserve: 0,
    fast: false,
  });
}
const items = computed(() =>
  productionItemIds().map((id) => ({ id, name: productionItem(id).name }))
);
const acceptedItem = computed(() =>
  requiredBufferItem(
    site.value?.blueprintId === 'hauler_01'
      ? buildings.placedBuildings.find((s) => s.id === destinationId.value)?.blueprintId
      : site.value?.blueprintId
  )
);
const options = computed(() =>
  generator.value ? items.value.filter(({id}) => Object.hasOwn(METHANE_GENERATOR.fuel,id)) :
  acceptedItem.value ? items.value.filter((item) => item.id === acceptedItem.value) : items.value
);
watch(acceptedItem, (id) => {
  if (id) resource.value = id;
});
const itemName = (id: string) => items.value.find((item) => item.id === id)?.name || id;
const endpoints = computed(() =>
  buildings.placedBuildings.filter(
    (s) =>
      s.id !== site.value?.id &&
      (PRODUCTION_BLUEPRINTS as readonly string[]).includes(s.blueprintId) &&
      bufferCapacity(s.blueprintId) > 0
  )
);
const endpointName = (s: ProductionSite) =>
  `${colony.data.names[s.id] || BuildRegistry.getById(s.blueprintId)?.name} · ${Math.round(s.position.x)}, ${Math.round(s.position.z)}`;
const resourceOptions = computed(() =>
  options.value.map((item) => ({
    value: item.id,
    label: item.name,
    item: item.id,
    description: `${unit.value?.stock[item.id] ?? 0} here · ${stockLimits.carried.value[item.id] ?? 0} in pack`,
  }))
);
const endpointOptions = computed(() => [
  { value: '', blueprintId: '', label: 'Choose a buffer', icon: 'pin' as const },
  ...endpoints.value.map((s) => ({
    value: s.id,
    label: endpointName(s), blueprintId: s.blueprintId,
    icon: 'structures' as const,
    description: `${usedCapacity(production.data.units[s.id])} / ${bufferCapacity(s.blueprintId)} items · ${production.data.units[s.id]?.stock[resource.value] ?? 0} ${itemName(resource.value)}`,
  })),
]);
function stopName(id: string) {
  const stop = endpoints.value.find((s) => s.id === id);
  return stop ? endpointName(stop) : 'Missing stop';
}
const routeLocked = computed(() => {
  return !!unit.value?.cargo || onFreightRoad(unit.value);
});
const ground = computed(() =>
  site.value
    ? groundDeposit(
        site.value,
        production.data.groundSpent,
        production.data.groundCapacity,
        production.data.groundAliases
      )
    : { left: 0, capacity: 0 }
);
const polar = computed(() =>
  polarSurfaceAt(
    site.value?.globalPosition || site.value?.position || { x: 0, z: 0 },
    useInventoryStore().polarSpent
  )
);
const feedEdited = ref(false),
  draftEdited = ref(false);
function suggestFeed(id: string) {
  if (!replicator.value || feedEdited.value) return;
  const feed = manualFeed(id, unit.value);
  resource.value = feed.id;
  quantity.value = feed.quantity;
}
const { chooseRecipe, pendingRecipe, recipeError } = useRecipePreference(
  () => site.value,
  () => unit.value,
  (value) => {
    recipeId.value = value;
    repeat.value = unit.value?.repeatRecipe === value;
    suggestFeed(value);
  }
);
function selectRecipe(value: string | number | boolean) {
  if (!site.value || String(value) === recipeId.value) return;
  recipeId.value = String(value);
  draftEdited.value = true;
  if (replicator.value) repeat.value = unit.value?.repeatRecipe === recipeId.value;
  void chooseRecipe(recipeId.value);
  suggestFeed(recipeId.value);
}
// Follow promotion of a queued recipe without resetting a hand-edited draft on every tick.
watch(
  () => unit.value?.recipeId,
  (current, previous) => {
    if (!replicator.value || !current || !CraftingRegistry.getById(current)) return;
    if (recipeId.value === previous || (!previous && !draftEdited.value)) {
      recipeId.value = current;
      repeat.value = unit.value?.repeatRecipe === current;
    }
    suggestFeed(current);
  }
);
watch(
  () => site.value?.id,
  async (id) => {
    if (!id) return;
    transferMessage.value = '';
    if (production.ready) production.message = '';
    if (!production.ready) await production.load();
    if (!site.value || site.value.id !== id) return;
    const saved = production.data.units[id];
    recipeId.value = initialRecipe(site.value, saved);
    batches.value = saved?.batches || 1;
    repeat.value = replicator.value
      ? !!saved?.repeatRecipe && saved.repeatRecipe === recipeId.value
      : !!saved?.continuous;
    if (replicator.value) {
      draftEdited.value = feedEdited.value = false;
      suggestFeed(recipeId.value);
      return;
    }
    const route = saved?.autopilot ? saved.manualRoute : saved;
    sourceId.value = route?.sourceId || '';
    destinationId.value = route?.destinationId || '';
    resource.value =
      route?.itemId ||
      (saved?.oreDepositId
        ? production.data.ore?.deposits[saved.oreDepositId]?.itemId
        : undefined) ||
      acceptedItem.value ||
      (generator.value ? options.value.find((o) => stockLimits.loadLimit(o.id))?.id ?? 'methane' : 'regolith');
    if (generator.value) quantity.value = 1;
    if (industry.value) quantity.value = industry.value.quantity;
    if (site.value?.blueprintId === 'excavator_01' && saved?.oreDepositId) quantity.value = 1;
  },
  { immediate: true }
);
watch(
  () => unit.value?.oreDepositId,
  (id, previous) => {
    if (site.value?.blueprintId !== 'excavator_01') return;
    const item = id ? production.data.ore?.deposits[id]?.itemId : undefined;
    if (item) {
      resource.value = item;
      quantity.value = 1;
    } else if (previous && !id) resource.value = 'regolith';
  }
);
</script>
<style scoped>
.production {
  container-type: inline-size;
}
.feed-heading {
  display: flex;
  align-items: center;
  gap: 7px;
}
.feed-heading small {
  margin-left: auto;
}
.transfer.manual-feed {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(152px, 0.6fr);
  align-items: start;
}
.manual-feed button {
  height: 100%;
}
@container (max-width: 340px) {
  .transfer.manual-feed {
    grid-template-columns: minmax(0, 1fr);
  }
}
.processor-order {
  align-items: start;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(152px, 0.6fr);
  gap: 12px;
}
.processor-order > .order-actions,
.processor-order > .recipe-routes {
  grid-column: 1/-1;
}
@container (max-width: 340px) {
  .processor-order {
    grid-template-columns: minmax(0, 1fr);
  }
}
.order-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}
.order-actions > button {
  flex: 1;
}
.console-metrics {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}
.console-metrics > span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.console-metrics :deep(img) {
  width: 28px;
  height: 28px;
}

.belt-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  grid-column: 1/-1;
}
.belt-tools small {
  flex-basis: 100%;
}
.dispatch {
  display: grid;
  gap: 6px;
  flex-basis: 100%;
  padding: 10px 12px;
  background: #0b1c28;
  border-left: 3px solid #426579;
  border-radius: 4px;
}
.dispatch.active {
  border-left-color: #70dfc3;
}
.dispatch > div {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.dispatch p,
.dispatch small {
  overflow-wrap: anywhere;
  line-height: 1.45;
}
.production {
  padding: 16px;
  border: 1px solid #36677b;
  border-radius: 10px;
  background: #102331;
  color: #d5e8f0;
  display: grid;
  gap: 12px;
}
header {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
h3,
h4,
p {
  margin: 0;
}
h3 {
  font-size: 1rem;
}
header span,
small {
  color: #a4c3ce;
  font-size: 0.8rem;
}
form,
.transfer {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 10px;
}
form p,
form small {
  flex-basis: 100%;
}
label {
  display: grid;
  gap: 5px;
  font-size: 0.82rem;
}
select,
input,
button {
  min-height: 40px;
  border: 1px solid #4b7284;
  border-radius: 6px;
  color: #e4f4fa;
  background: #193545;
  padding: 8px;
  max-width: 100%;
}
input {
  width: 100px;
}
select {
  max-width: 290px;
}
button {
  cursor: pointer;
  background: #245469;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
ul {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  list-style: none;
  padding: 0;
  margin: 0;
}
li {
  background: #193545;
  padding: 7px 10px;
  border-radius: 5px;
}
.message {
  color: #ffe0a4;
}

.production {
  min-width: 0;
  box-sizing: border-box;
}
form,
.transfer {
  min-width: 0;
}
label {
  min-width: 0;
  max-width: 100%;
  flex: 1 1 180px;
}
select {
  width: 100%;
  max-width: 100%;
}
button,
input,
select {
  min-height: 44px;
}
button,
header span,
p,
small {
  overflow-wrap: anywhere;
}
/* The Storage tab already names the section. Keep its accessible heading. */
.storage-heading {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
progress {
  width: 100%;
  accent-color: #72d7f2;
}
</style>

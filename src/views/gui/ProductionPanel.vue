<template>
  <section
    v-if="site"
    class="production"
    aria-labelledby="production-title"
    data-testid="production-panel"
  >
    <header>
      <h3 id="production-title">
        {{ site.blueprintId === 'industrial_factory_01' ? 'Factory control · ' : ''
        }}{{ role?.code ? `Terr-${role.code} · ` : ''
        }}{{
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
        <p>
          1 Frozen CO₂ and 2 Water from your pack provide methalox for 8 flights. Each launch spends
          one charge.
        </p>
        <button :disabled="sendingOrder" type="button" @click="issueOrder(site.id, 'refuel')">
          <WorldBuildIcon name="load" />
          Produce methalox
        </button>
        <button :disabled="sendingOrder" type="button" @click="issueOrder(site.id, 'toggle')">
          <WorldBuildIcon name="power" />
          {{ production.data.flightDeck?.dispatch ? 'Pause flights' : 'Enable flights' }}
        </button>
      </section>
      <form
        v-if="
          site.blueprintId === 'replicator_01' ||
          (site.blueprintId === 'industrial_factory_01' && site.factoryLayout !== 1)
        "
        @submit.prevent="issueOrder(site.id, 'batch')"
      >
        <label
          >Automatic recipe<select v-model="recipeId">
            <option
              v-for="recipe in recipes"
              :key="recipe.id"
              :value="recipe.id"
              :disabled="(recipe.level ?? 1) > colony.level"
            >
              {{ recipe.name
              }}{{ (recipe.level ?? 1) > colony.level ? ' · Level ' + recipe.level : '' }}
            </option>
          </select></label
        >
        <p>
          {{ selectedInputs }} → {{ selectedRecipe?.outputQuantity }}
          {{ selectedRecipe ? itemName(selectedRecipe.outputItemId) : '' }} ·
          {{ PRODUCTION_CYCLE_SECONDS }} powered seconds
        </p>
        <label v-if="!repeat"
          >Batches (0 stops order)<input
            v-model.number="batches"
            type="number"
            min="0"
            max="100"
            step="1"
        /></label>
        <RepeatOrder v-model="repeat" />
        <button :disabled="sendingOrder" type="submit">
          <WorldBuildIcon name="save" />
          {{ repeat ? 'Save repeating order' : 'Save batch order' }}
        </button>
        <div v-if="selectedRecipe" class="belt-tools">
          <strong>Route this recipe</strong>
          <button
            v-for="item in inputPorts"
            :key="item"
            type="button"
            @click="routeItem(item, true)"
          >
            <WorldBuildIcon name="belt" />
            Feed {{ itemName(item) }} →
          </button>
          <button type="button" @click="routeItem(selectedRecipe.outputItemId, false)">
            <WorldBuildIcon name="belt" />
            Send {{ itemName(selectedRecipe.outputItemId) }} →
          </button>
          <small
            >Save your batch order first. Each shortcut opens drone view with the cargo and factory
            port selected.</small
          >
        </div>
        <p>
          {{
            unit?.continuous
              ? 'Repeating until stopped'
              : (unit?.batches || 0) + ' batches remaining'
          }}
          · {{ (unit?.progress || 0).toFixed(1) }} / {{ PRODUCTION_CYCLE_SECONDS }} powered seconds
        </p>
        <small
          >Turn repeat off and save zero batches to stop. Payment and output happen together when a
          batch finishes. Standby or a full buffer pauses work. Changing the recipe resets partial
          work and retains stock.</small
        >
      </form>
      <form
        v-else-if="site.blueprintId === 'hauler_01'"
        @submit.prevent="issueOrder(site.id, 'route')"
      >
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
          <small v-else
            >Autopilot supplies queued recipes and atmospheric stations from producers or their
            output storage. Connect storage to a factory by conveyor to receive deliveries
            there.</small
          >
        </section>
        <template v-if="!unit?.autopilot">
          <label
            >Pickup buffer<select v-model="sourceId" :disabled="routeLocked">
              <option value="">Choose source</option>
              <option v-for="endpoint in endpoints" :key="endpoint.id" :value="endpoint.id">
                {{ endpointName(endpoint) }}
              </option>
            </select></label
          >
          <label
            >Drop-off buffer<select v-model="destinationId" :disabled="routeLocked">
              <option value="">Choose destination</option>
              <option v-for="endpoint in endpoints" :key="endpoint.id" :value="endpoint.id">
                {{ endpointName(endpoint) }}
              </option>
            </select></label
          >
          <label
            >Cargo resource<select v-model="resource" :disabled="routeLocked">
              <option v-for="item in options" :key="item.id" :value="item.id">
                {{ item.name }}
              </option>
            </select></label
          >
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
        <small
          >4 items per trip · 80 m range · 2 seconds at each dock. Keep approaches clear. A powered
          Terr-H recharges nearby trucks, even on reserve power.</small
        >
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
        ><p>
          Terr-H · 5 kW charging and automatic maintenance within 18 m. Load Maintenance Kits below;
          one kit repairs 25 condition after 20 powered seconds. Charging takes priority.
        </p>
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
            <small v-else
              >Access boring can take several work cycles before raw ore reaches the buffer. Full
              output, standby, blocked supports or unloaded terrain pause work. Local regolith uses
              a separate finite ledger.</small
            >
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
          <small
            >The collector stops at full storage or depleted ground. Move to a fresh cell to
            continue; rebuilding does not renew its stock.</small
          >
        </template>
      </template>
      <template v-else-if="site.blueprintId === 'polar_harvester_01'">
        <p>
          Exposed stock: {{ polar.kind ? itemName(polar.kind) : 'None' }} · 1 kg / 10 powered
          seconds · 6 kW
        </p>
        <p>{{ polar.co2.left }} kg frozen CO₂ · {{ polar.water.left }} kg water ice</p>
        <small
          >Shares the finite stock used by hand harvesting. CO₂ cover is removed before underlying
          water ice. Place at polar surface deposits; ordinary buried water uses an
          extractor.</small
        >
      </template>
      <template v-if="capacity">
        <template v-if="isStorage && storage">
          <div class="storage-summary" data-testid="storage-summary">
            <h4>Available here · {{ storage.used }} / {{ storage.capacity }} items</h4>
            <strong>{{ storage.free }} free</strong>
            <progress
              aria-label="Storage occupancy"
              :value="storage.used"
              :max="storage.capacity"
            />
            <p v-if="storage.overflow" role="alert">
              {{ storage.overflow }} items over capacity. Collect stock to make room; existing items
              are retained.
            </p>
            <p v-else-if="!storage.free">
              Storage full. Collect stock or choose another drop-off zone.
            </p>
            <small>Individual items · shared across both crates</small>
          </div>
          <ul class="storage-groups" aria-label="Stored material groups">
            <li v-for="group in storage.groups" :key="group.id">
              <span
                class="group-key"
                :style="{ background: group.color }"
                aria-hidden="true"
              ></span>
              {{ group.label }} <strong>{{ group.quantity }}</strong>
            </li>
          </ul>
        </template>
        <h4 v-else>Item buffer · {{ usedCapacity(unit) }} / {{ capacity }}</h4>
        <StockView
          :stock="unit?.stock"
          :allowed="options.map((item) => item.id)"
          :selected="resource"
          :storage="isStorage"
          @select="resource = $event"
        />
        <div class="transfer">
          <label
            >Resource<select v-model="resource">
              <option v-for="item in options" :key="item.id" :value="item.id">
                {{ item.name }}
              </option>
            </select></label
          >
          <label
            >Quantity<input
              v-model.number="quantity"
              type="number"
              min="1"
              :max="capacity"
              step="1"
          /></label>
          <button
            :disabled="
              transferBlocked ||
              ((industry || isStorage) && (!validQuantity || quantity > loadLimit))
            "
            @click="transferItems('deposit')"
          >
            <WorldBuildIcon name="load" />
            Load from inventory
          </button>
          <button
            :disabled="
              transferBlocked ||
              ((industry || isStorage) && (!validQuantity || quantity > collectLimit))
            "
            @click="transferItems('withdraw')"
          >
            <WorldBuildIcon name="collect" />
            Collect to inventory
          </button>
        </div>
        <template v-if="isStorage">
          <p class="transfer-hint" data-testid="storage-transfer-hint">
            {{ itemName(resource) }}: {{ carriedQuantity }} in your inventory ·
            {{ bufferedQuantity }} available here.<br />
            Load up to {{ loadLimit }} · collect up to {{ collectLimit }} with current inventory
            space.
          </p>
          <p
            class="transfer-status"
            role="status"
            aria-live="polite"
            data-testid="storage-transfer-status"
          >
            {{ transferInFlight ? 'Saving transfer…' : transferMessage }}
          </p>
          <small
            >Transfers move the full chosen quantity or leave both inventories unchanged.</small
          >
          <details class="storage-custody storage-help">
            <summary>Using storage and reading world gauges</summary>
            <p>
              Local Build &amp; Craft can use this stock within {{ STORAGE_ACCESS_RADIUS }} m when
              storage access is enabled.
            </p>
            <p>
              World screens show whole-zone fill (one bar) and these material groups (three bars),
              repeated on both faces.
            </p>
            <p>
              Water items and ice occupy item capacity. Connected tanks track liquid litres
              separately.
            </p>
          </details>
          <details
            v-if="storage?.movements.length"
            class="storage-custody"
            data-testid="storage-custody"
          >
            <summary>Cargo outside this buffer · {{ storage.movements.length }} manifests</summary>
            <p>
              These items occupy their carrier or trade manifest. They are excluded from the
              available stock and fill gauge above; incoming cargo still needs free space at
              delivery.
            </p>
            <ul>
              <li v-for="movement in storage.movements" :key="movement.id">
                <strong
                  >{{ movement.direction === 'incoming' ? 'Incoming' : 'Outbound' }} ·
                  {{
                    movement.custody === 'rover'
                      ? 'On Terr-D'
                      : movement.custody === 'export'
                        ? 'Reserved export'
                        : 'Import held'
                  }}</strong
                >
                <span>{{
                  movement.items.map((item) => `${item.quantity} ${itemName(item.id)}`).join(', ')
                }}</span>
              </li>
            </ul>
          </details>
        </template>
      </template>
      <p
        v-if="production.message && (!isStorage || production.message !== transferMessage)"
        role="status"
        class="message"
      >
        {{ production.message }}
      </p>
    </template>
  </section>
</template>
<script setup lang="ts">
import RepeatOrder from './RepeatOrder.vue';
import PlanetSupply from './PlanetSupply.vue';
import { planetIndustry, requiredBufferItem } from '@/models/machines/PlanetIndustry';
import WorldBuildIcon from './WorldBuildIcon.vue';
import FactoryBays from './FactoryBays.vue';
import { recipeInputs } from '@/models/machines/Production';
import { computed, ref, watch } from 'vue';
import { onFreightRoad } from '@/models/machines/FreightOrders';
import { oreItemName } from '@/models/machines/OreSurveyPresentation';
import { ORE_VOLUME_PER_UNIT } from '@/models/terrain/UndergroundOre';
import { cargoNarration } from '@/models/machines/CargoPresentation';
import { oreWorkStrokes } from '@/models/terrain/OreWorkPlan';
import { engineToOre, oreToEngine } from '@/models/terrain/OreCoordinates';
import { STORAGE_ACCESS_RADIUS } from '@/models/machines/MaterialAccess';
import { storagePresentation } from '@/models/machines/StoragePresentation';
import StockView from './StockView.vue';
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
  PRODUCTION_CYCLE_SECONDS,
  usedCapacity,
  type ProductionSite,
} from '@/models/machines/Production';
import { terrRole } from '@/models/machines/Fleet';
import { polarSurfaceAt } from '@/models/terrain/PolarBiome';
import { planInventoryAddition, useInventoryStore } from '@/stores/inventoryStore';
import { useTransitStore } from '@/stores/transitStore';
const transit = useTransitStore();
// Background simulation saves use the same IDB queue. Don't disable controls
// between pointer-down and click when the next simulation tick begins.
const sendingOrder = ref(false);
async function issueOrder(
  id: string,
  action: 'refuel' | 'toggle' | 'batch' | 'route' | 'recover' | 'autopilot'
) {
  if (sendingOrder.value) return;
  const cargo = production.data.units[id]?.cargo;
  if ((action === 'route' && cargo) || (action === 'recover' && !cargo)) return;
  sendingOrder.value = true;
  try {
    if (action === 'batch')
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
  colony = useColonyStore(),
  inventory = useInventoryStore();
const site = computed(() =>
  buildings.placedBuildings.find(
    (s) =>
      s.id === machines.activeBuildingId &&
      (PRODUCTION_BLUEPRINTS as readonly string[]).includes(s.blueprintId)
  )
);
const unit = computed(() => (site.value ? production.data.units[site.value.id] : undefined));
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
const industry = computed(() => planetIndustry(site.value?.blueprintId ?? ''));
const isStorage = computed(() => site.value?.blueprintId === 'storage_depot_01');
const storage = computed(() =>
  site.value ? storagePresentation(site.value, production.data) : undefined
);
const recipes = computed(() =>
  CraftingRegistry.getAllRecipes().filter((recipe) =>
    recipeFitsProcessor(recipe, site.value?.blueprintId ?? '')
  )
);
const recipeId = ref('refine_iron'),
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
async function transferItems(direction: 'deposit' | 'withdraw') {
  const current = site.value;
  if (!current || transferInFlight.value) return;
  transferInFlight.value = true;
  transferMessage.value = '';
  try {
    await production.transfer(current.id, resource.value, quantity.value, direction);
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
const validQuantity = computed(() => Number.isInteger(quantity.value) && quantity.value > 0);
const carriedQuantity = computed(() =>
  inventory.items
    .filter((item) => item.id === resource.value)
    .reduce((sum, item) => sum + item.quantity, 0)
);
const bufferedQuantity = computed(() => unit.value?.stock[resource.value] ?? 0);
const loadLimit = computed(() =>
  Math.min(
    carriedQuantity.value,
    industry.value ? capacity.value - usedCapacity(unit.value) : (storage.value?.free ?? 0)
  )
);
const collectLimit = computed(() =>
  bufferedQuantity.value > 0
    ? planInventoryAddition(
        inventory.items,
        productionItem(resource.value, bufferedQuantity.value),
        inventory.maxInventorySize
      ).added
    : 0
);
const selectedRecipe = computed(() => CraftingRegistry.getById(recipeId.value));
const inputPorts = computed(() =>
  selectedRecipe.value ? Object.keys(recipeInputs(selectedRecipe.value.id)) : []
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
const selectedInputs = computed(() =>
  Object.entries(selectedRecipe.value?.inputs || {})
    .map(([name, quantity]) => `${quantity} ${name}`)
    .join(' + ')
);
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
function stopName(id: string) {
  const stop = endpoints.value.find((s) => s.id === id);
  return stop ? endpointName(stop) : 'Missing stop';
}
const routeLocked = computed(() => {
  return !!unit.value?.cargo || onFreightRoad(unit.value);
});
const ground = computed(() =>
  site.value
    ? groundDeposit(site.value, production.data.groundSpent, production.data.groundCapacity)
    : { left: 0, capacity: 0 }
);
const polar = computed(() =>
  polarSurfaceAt(
    site.value?.globalPosition || site.value?.position || { x: 0, z: 0 },
    useInventoryStore().polarSpent
  )
);
watch(
  () => site.value?.id,
  async (id) => {
    if (!id) return;
    transferMessage.value = '';
    if (production.ready) production.message = '';
    if (!production.ready) await production.load();
    const saved = production.data.units[id];
    recipeId.value = saved?.recipeId || 'refine_iron';
    batches.value = saved?.batches || 1;
    repeat.value = !!saved?.continuous;
    const route = saved?.autopilot ? saved.manualRoute : saved;
    sourceId.value = route?.sourceId || '';
    destinationId.value = route?.destinationId || '';
    resource.value =
      route?.itemId ||
      (saved?.oreDepositId
        ? production.data.ore?.deposits[saved.oreDepositId]?.itemId
        : undefined) ||
      acceptedItem.value ||
      'regolith';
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
.storage-summary {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
}
.storage-summary progress,
.storage-summary small,
.storage-summary p {
  grid-column: 1 / -1;
}
progress {
  width: 100%;
  accent-color: #72d7f2;
}
.storage-groups {
  font-size: 0.8rem;
}
.group-key {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 2px;
  margin-right: 4px;
}
.storage-custody {
  min-width: 0;
}
.storage-custody summary {
  cursor: pointer;
  min-height: 44px;
  display: flex;
  align-items: center;
  overflow-wrap: anywhere;
}
.storage-custody summary::before {
  content: '▸';
  margin-right: 8px;
}
.storage-custody[open] summary::before {
  content: '▾';
}
.storage-custody p {
  color: #a4c3ce;
  font-size: 0.8rem;
  margin-bottom: 8px;
}
.storage-custody li {
  display: grid;
  gap: 4px;
}
.storage-custody li span {
  overflow-wrap: anywhere;
}
.transfer-hint {
  font-size: 0.84rem;
  color: #b7d9e5;
}
.transfer-status {
  min-height: 1.5em;
  font-size: 0.84rem;
  color: #ffe0a4;
}
</style>

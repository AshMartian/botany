<script setup lang="ts">
import { foodStage } from '@/models/machines/Freshness';
import { organicRoom } from '@/models/machines/OrganicInlet';
import { bufferMismatch, servesMeals } from '@/models/machines/PlanetIndustry';
import { mealReservations } from '@/services/Dining';
import { useColonyStore } from '@/stores/colonyStore';
import { METHANE_GENERATOR, generatorRoom } from '@/models/machines/MethaneGenerator';
import { useDepotLayout } from './depotLayout';
import { useInventoryStore, type InventoryItemWithPosition } from '@/stores/inventoryStore';
import { computed, ref, watch } from 'vue';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import { STORAGE_ACCESS_RADIUS } from '@/models/machines/MaterialAccess';
import { productionItemIds, type ProductionSite } from '@/models/machines/Production';
import { storagePresentation, storageGroup } from '@/models/machines/StoragePresentation';
import { transferStock, useStockTransferLimits, type StockMove } from './stockTransfer';
import { useProductionStore } from '@/stores/productionStore';
import IconSelect from './IconSelect.vue';
import InfoTooltip from './InfoTooltip.vue';
import QuantityControl from './QuantityControl.vue';
import StorageTargets from './StorageTargets.vue';
import StockView from './StockView.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';

type TransferDraft = { item: string; quantity: number; source: 'deposit' | 'withdraw' };
const emit = defineEmits<{ 'draft-change': [patch: Partial<TransferDraft>] }>();
const props = defineProps<{
  site: Pick<ProductionSite, 'id' | 'blueprintId'>;
  compact?: boolean;
  draft?: TransferDraft;
}>();
const production = useProductionStore();
const storage = computed(() => storagePresentation(props.site, production.data));
const hauler = computed(() => props.site.blueprintId === 'hauler_01');
const cargo = computed(() =>
  hauler.value ? production.data.units[props.site.id]?.cargo : undefined
);
const stock = computed(() => ({
  ...production.data.units[props.site.id]?.stock,
  ...(cargo.value ? { [cargo.value.itemId]: cargo.value.quantity } : {}),
}));
const generator = computed(() => props.site.blueprintId === METHANE_GENERATOR.host);
const items = computed(() =>
  ['freezer_01','restaurant_01','grocery_01'].includes(props.site.blueprintId) ? ['food', 'spoiled_food'] :
  props.site.blueprintId === 'hydroponics_01' ? ['food', 'spoiled_food', 'biomass', 'enriched_soil'] :
  props.site.blueprintId === 'digester_01' ? ['water', 'spoiled_food', 'biomass', 'food', 'nutrients', 'methane'] :
  generator.value ? Object.keys(METHANE_GENERATOR.fuel) :
  props.site.blueprintId === 'rover_pad_01'
    ? ['maintenance_kit']
    : [...new Set(productionItemIds())]
);
const warehouse = computed(() => props.site.blueprintId === 'storage_depot_01');
const colony = useColonyStore();
const reserved = computed(() =>
  servesMeals(props.site.blueprintId) && !colony.data.disabled[props.site.id]
    ? mealReservations(props.site.id, colony.data.residents)
    : 0
);
function blockedTransfer(id: string, direction: Direction) {
  if (direction === 'deposit') return bufferMismatch(props.site.blueprintId, id);
  if (id === 'food' && stock.value.food && stock.value.food <= reserved.value)
    return 'Reserved for residents';
}
const { carried, protectedSpores, loadLimit, collectLimit, planDrop } = useStockTransferLimits(
  () => reserved.value
    ? { ...stock.value, food: Math.max(0, (stock.value.food ?? 0) - reserved.value) }
    : stock.value,
  (id) => {
    if (bufferMismatch(props.site.blueprintId, id)) return 0;
    if (generator.value) return generatorRoom(stock.value, id);
    return Math.min(storage.value.free, organicRoom(props.site.blueprintId, stock.value, id, storage.value.capacity));
  }
);
const inventory = useInventoryStore();
const { layout, filter, arranging, picked, temporary, move, choose, toggle } = useDepotLayout(
  () => [inventory.currentPlayerId, props.site.id],
  () => hauler.value ? Object.entries(stock.value).filter(([, quantity]) => quantity > 0).map(([id]) => id) : storage.value.items.map((entry) => entry.id),
  items.value
);
const tabs = computed(
  () =>
    [
      { id: 'all', label: 'All', quantity: storage.value.used, icon: 'grid' },
      ...storage.value.groups.map((g) => ({
        ...g,
        icon: ({ minerals: 'auger', volatiles: 'pipe', components: 'settings' } as const)[g.id],
      })),
    ] as const
);
const selectedStack = ref<InventoryItemWithPosition>();
const hasSelection = ref(false);
const filtersOpen = ref(false);
const selectedPack = computed(() => inventory.items.find((row) => row.stackId === selectedStack.value?.stackId && row.id === item.value));
function selectTile(id: string, shelf: 'pack' | 'here', stack?: InventoryItemWithPosition) {
  if (arranging.value) choose(id);
  else { hasSelection.value = true; selectedStack.value = stack; select(id, shelf); }
}
function arrange(id: string, index: number) {
  if (saving.value) return;
  move(id, index);
  message.value = '';
}
const choices = computed(() =>
  items.value.map((id) => ({
    value: id,
    label: getItemDisplayName(id),
    item: id,
    description: `${carried.value[id] ?? 0} in pack · ${stock.value[id] ?? 0} here`,
  }))
);

type Direction = 'deposit' | 'withdraw';
const localItem = ref('regolith'),
  localQuantity = ref(1),
  localSource = ref<Direction>('deposit');
const item = computed({
  get: () => props.draft?.item ?? localItem.value,
  set: (value: string) => {
    if (props.draft) emit('draft-change', { item: value });
    else localItem.value = value;
  },
});
const quantity = computed({
  get: () => props.draft?.quantity ?? localQuantity.value,
  set: (value: number) => {
    if (props.draft) emit('draft-change', { quantity: value });
    else localQuantity.value = value;
  },
});
const source = computed({
  get: () => props.draft?.source ?? localSource.value,
  set: (value: Direction) => {
    if (props.draft) emit('draft-change', { source: value });
    else localSource.value = value;
  },
});
const saving = ref(false);
const message = ref('');
const controls = ref<HTMLElement>();
function bulk() {
  controls.value?.scrollIntoView({ block: 'nearest' });
  controls.value?.querySelector('input')?.focus({ preventScroll: true });
}

const limits = computed(() => ({
  deposit: hauler.value || !items.value.includes(item.value) ? 0 : loadLimit(item.value),
  withdraw: collectLimit(item.value),
}));
function select(id: string, shelf?: 'pack' | 'here') {
  item.value = id;
  message.value = '';
  source.value = shelf
    ? shelf === 'pack'
      ? 'deposit'
      : 'withdraw'
    : limits.value.deposit || !limits.value.withdraw
      ? 'deposit'
      : 'withdraw';
  const limit = limits.value[source.value];
  quantity.value = Math.min(
    limit || 1,
    Number.isInteger(quantity.value) && quantity.value > 0 ? quantity.value : 1
  );
}
// Pick an actionable item once. Never change a player's draft when a rover arrives.
watch(
  [() => props.site.id, () => production.ready],
  () => {
    if (!production.ready || (props.draft && items.value.includes(item.value))) return;
    quantity.value = props.compact ? 1 : 3;
    select(
      items.value.find((id) => loadLimit(id)) ??
        items.value.find((id) => collectLimit(id)) ??
        items.value.find((id) => stock.value[id] || carried.value[id]) ??
        items.value[0]
    );
  },
  { immediate: true }
);
const actions = computed(
  () =>
    [
      {
        direction: 'deposit',
        icon: 'load',
        label: props.compact ? 'Load from pack' : 'Load from inventory',
        name: 'Load',
      },
      {
        direction: 'withdraw',
        icon: 'collect',
        label: props.compact ? 'Take to pack' : 'Collect to inventory',
        name: props.compact ? 'Take' : 'Collect',
      },
    ] as const
);
function valid(direction: Direction) {
  return (
    production.ready &&
    !saving.value &&
    Number.isInteger(quantity.value) &&
    quantity.value > 0 &&
    quantity.value <= limits.value[direction]
  );
}
const hint = computed(() => {
  const blocked = blockedTransfer(item.value, source.value);
  if (blocked && (source.value === 'withdraw' || carried.value[item.value])) return blocked;
  if (props.compact) {
    if (source.value === 'deposit' && item.value === 'dome_spore' && protectedSpores.value) return 'Plant inherited spores directly to keep their traits.';
    if (source.value === 'deposit' && storage.value.free > 0 && carried.value[item.value] && !limits.value.deposit) return 'No space here.';
    if (source.value === 'withdraw' && stock.value[item.value] && !limits.value.withdraw) return 'No pack space for this item.';
    return '';
  }
  if (!Number.isInteger(quantity.value) || quantity.value <= 0)
    return 'Enter a whole quantity above zero.';
  if (item.value === 'dome_spore' && protectedSpores.value)
    return 'Plant inherited spores directly to keep their traits.';
  if (!hauler.value && !storage.value.free && carried.value[item.value])
    return 'Collect items to free storage space.';
  if (stock.value[item.value] && !limits.value.withdraw) return 'No pack space for this item.';
  if (!limits.value.withdraw && !limits.value.deposit)
    return 'Choose an item from storage or your pack.';
  if (quantity.value > Math.max(limits.value.deposit, limits.value.withdraw))
    return 'Reduce the quantity or choose Max.';
  return '';
});
function maximum(direction: Direction) {
  source.value = direction;
  quantity.value = limits.value[direction];
  message.value = '';
}
// A drag is an explicit transfer. Keep taps as selection only. Never infer
// the opposite direction when the source empties during a gesture.
function drop(id: string, shelf: 'pack' | 'here', { stack, slot, quantity: requested }: StockMove = {}) {
  if (!production.ready || saving.value || !items.value.includes(id)) return;
  if (hauler.value && shelf === 'pack') return;
  hasSelection.value = true;
  selectedStack.value = shelf === 'pack' ? stack : undefined;
  const plan = planDrop(id, shelf, requested === undefined ? quantity.value : Math.max(1, requested), stack);
  item.value = id;
  source.value = plan.direction;
  message.value = blockedTransfer(id, plan.direction) ?? plan.reason;
  if (!plan.quantity) return;
  quantity.value = plan.quantity;
  void transfer(plan.direction, stack?.stackId, slot, id, plan.quantity);
}
// Only the requested transaction locks controls. The store validates the whole
// transfer again against the latest inventory and buffer in its durable queue.
async function transfer(direction: Direction, stackId?: string, slot?: number, pickedId?: string, pickedQuantity?: number) {
  if (pickedQuantity === undefined && !valid(direction)) return;
  if (!production.ready || saving.value) return;
  const id = props.site.id,
    selected = pickedId ?? item.value,
    amount = pickedQuantity ?? quantity.value;
  const place =
    direction === 'deposit' &&
    slot !== undefined &&
    !stock.value[selected] &&
    !stock.value[layout.value[slot]];
  saving.value = true;
  source.value = direction;
  message.value = '';
  try {
    const ok = await transferStock(id, selected, amount, direction, stackId);
    if (id !== props.site.id) return;
    if (ok && direction === 'deposit') {
      if (filter.value !== 'all' && storageGroup(selected) !== filter.value) filter.value = 'all';
      if (place && slot !== undefined && !stock.value[layout.value[slot]]) move(selected, slot);
    }
    message.value = ok
      ? `${production.message} ${amount} ${getItemDisplayName(selected)}`
      : production.message;
  } catch (error) {
    if (id === props.site.id)
      message.value =
        error instanceof Error ? error.message : 'Check saved counts before retrying.';
  } finally {
    saving.value = false;
  }
}
function transferLimit(id: string, shelf: 'pack' | 'here', count: number) {
  return Math.min(count, shelf === 'pack' ? (hauler.value ? 0 : loadLimit(id)) : collectLimit(id));
}
// Replace the generic transfer hint when inspecting food, never a blocker.
const foodGuide = computed(() => {
  if (!hasSelection.value || item.value !== 'food' || source.value !== 'withdraw') return '';
  const stage = foodStage(production.data.units[props.site.id]);
  return stage ? 'Oldest · ' + stage : '';
});
const selectedMoveLabel = computed(() => {
  const shelf = source.value === 'deposit' ? 'pack' : 'here';
  const count = shelf === 'pack' ? selectedPack.value?.quantity ?? 0 : stock.value[item.value] ?? 0;
  const amount = transferLimit(item.value, shelf, count);
  const name = getItemDisplayName(item.value);
  return shelf === 'pack'
    ? `Store ${amount ? amount + ' ' : ''}${name}`
    : `Take ${amount ? amount + ' ' : ''}${name} to pack`;
});
function moveSelected() {
  const shelf = source.value === 'deposit' ? 'pack' : 'here';
  const stack = shelf === 'pack' ? inventory.items.find((row) => row.stackId === selectedStack.value?.stackId) : undefined;
  const count = shelf === 'pack' ? stack?.quantity ?? 0 : stock.value[item.value] ?? 0;
  if (count) drop(item.value, shelf, { stack, quantity: count });
}

</script>

<template>
  <section class="storage-transfer" :class="{ compact }" data-testid="storage-transfer">
    <div class="summary" data-testid="storage-summary">
      <strong v-if="hauler">Cargo · {{ cargo?.quantity ?? 0 }} items</strong>
      <div v-else>
        <strong>{{ storage.used }} / {{ storage.capacity }} items</strong>
        <progress aria-label="Storage occupancy" :value="storage.used" :max="storage.capacity" />
        <b>{{ storage.free }} free</b>
      </div>
      <InfoTooltip
        :label="warehouse ? 'Storage access and gauges' : 'Buffer access and gauges'"
        :text="`Drag inside All to organize, or use Arrange and tap two slots. Drag a stack to transfer it. Shift moves half; Control moves one. ${warehouse ? `Both crates share one limit. Build within ${STORAGE_ACCESS_RADIUS} m when enabled.` : 'Items share this machine buffer. Transfers keep existing cargo and inventory safeguards.'}`"
      />
      <p v-if="storage.overflow" role="alert">
        {{ storage.overflow }} items over capacity. Collect items to make room.
      </p>
      <p v-else-if="!hauler && !storage.free">{{ stock.spoiled_food ? 'Route waste to a Bio Digester.' : 'Storage full. Collect items to make room.' }}</p>
    </div>
    <button type="button" class="group-trigger" :aria-expanded="filtersOpen" :aria-label="'Storage filters: ' + (tabs.find(tab => tab.id === filter)?.label ?? 'All')" @click="filtersOpen = !filtersOpen"><WorldBuildIcon name="grid" /> Filters <span class="filter-current">· {{ tabs.find(tab => tab.id === filter)?.label ?? 'All' }}</span></button>
    <div class="groups" :class="{ 'filters-open': filtersOpen }" role="group" aria-label="Stored material groups">
      <template v-if="!arranging">
        <button
          type="button"
          v-for="tab in tabs"
          :key="tab.id"
          :aria-label="tab.label + ' · ' + tab.quantity"
          :aria-pressed="filter === tab.id"
          @click="
            filter = tab.id;
            filtersOpen = false;
            message = '';
          "
        >
          <WorldBuildIcon :name="tab.icon" /><span>{{ tab.label }}</span
          ><b v-if="tab.id !== 'all'">{{ tab.quantity }}</b>
        </button>
      </template>
      <span v-else role="status">{{
        picked ? 'Move ' + getItemDisplayName(picked) + ' to a slot' : 'Choose an item to move'
      }}</span>
      <button
        class="arrange"
        type="button"
        :disabled="saving || (!storage.used && !arranging)"
        :aria-label="arranging ? 'Finish arranging' : 'Arrange storage'"
        :aria-pressed="arranging"
        @click="
          toggle();
          if (!arranging) filtersOpen = false;
          message = '';
        "
      >
        <WorldBuildIcon :name="arranging ? 'check' : 'transfer'" /><span>{{
          arranging ? 'Done' : 'Arrange'
        }}</span>
      </button>
    </div>
    <small class="hint" v-if="temporary">Layout available this session only.</small>
    <StockView
      :stock="stock"
      :allowed="items"
      :selected="arranging ? picked : compact && source === 'deposit' && !selectedPack ? '' : item"
      :layout="layout"
      :here-label="filter === 'all' ? undefined : tabs.find((tab) => tab.id === filter)?.label"
      :reorder="filter === 'all'"
      :arranging="arranging"
      @move="arrange"
      :storage="warehouse"
      :source="arranging || source === 'withdraw' ? 'here' : 'pack'"
      :disabled="saving"
      :transfer-limit="transferLimit"
      @select="selectTile"
      @transfer="drop"
    />
    <template v-if="!arranging">
      <div class="feedback" data-testid="storage-transfer-hint">
        <button
          v-if="compact && hasSelection && (source === 'withdraw' ? !!stock[item] : !!selectedPack)"
          type="button"
          class="move-selected"
          :disabled="saving || !limits[source] || (source === 'deposit' && !selectedPack)"
          @click="moveSelected"
        >{{ selectedMoveLabel }}</button>
        <StorageTargets v-if="warehouse" :id="site.id" :selected="compact && !hasSelection ? undefined : item" />
        <button v-if="!compact" class="bulk" type="button" @click="bulk">
          <WorldBuildIcon name="transfer" />Bulk transfer
        </button>
        <span role="status" aria-live="polite" data-testid="storage-transfer-status">{{
          saving ? 'Saving transfer…' : message
        }}</span>
        <template v-if="!saving && !message">
          <span v-if="hint" class="hint">{{ hint }}</span>
          <span v-else-if="foodGuide" class="guide">{{ foodGuide }}</span>
          <span v-else class="guide">{{
            compact ? 'Tap or drag · Shift half · Ctrl one' : storage.used ? 'Drag to transfer a stack' : 'Drop pack items into storage'
          }}</span>
        </template>
      </div>
      <div v-if="!compact" ref="controls" class="controls" role="group" aria-label="Bulk transfer">
        <IconSelect
          :model-value="item"
          :label="compact ? 'Transfer item' : 'Resource'"
          :options="choices"
          :disabled="saving"
          @change="select(String($event))"
        />
        <QuantityControl
          v-model="quantity"
          label="Quantity"
          :min="1"
          :max="draft ? 240 : Math.max(storage.capacity, cargo?.quantity ?? 0, 1)"
          :disabled="saving"
          @update:model-value="message = ''"
        />
        <div class="actions">
          <div v-for="action in actions" :key="action.direction">
            <button
              type="button"
              class="move"
              :aria-label="action.label"
              :title="action.label"
              :class="{ primary: source === action.direction && valid(action.direction) }"
              :disabled="!valid(action.direction)"
              @click="transfer(action.direction)"
            >
              <WorldBuildIcon :name="action.icon" />{{ action.name }}
            </button>
            <button
              type="button"
              class="max"
              :disabled="saving || !limits[action.direction]"
              :aria-label="
                'Set maximum to ' + action.name.toLowerCase() + ' · ' + limits[action.direction]
              "
              @click="maximum(action.direction)"
            >
              Max {{ limits[action.direction] }}
            </button>
          </div>
        </div>
      </div>
    </template>
    <details v-if="storage.movements.length" class="custody" data-testid="storage-custody">
      <summary>
        <WorldBuildIcon name="cargo" /> Cargo in transit · {{ storage.movements.length }}
        {{ storage.movements.length === 1 ? 'manifest' : 'manifests' }}
      </summary>
      <p>Carried and reserved items are outside storage. Incoming cargo needs space on arrival.</p>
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
            movement.items
              .map((entry) => `${entry.quantity} ${getItemDisplayName(entry.id)}`)
              .join(', ')
          }}</span>
        </li>
      </ul>
    </details>
  </section>
</template>

<style scoped>
.storage-transfer {
  container-type: inline-size;
  position: relative;
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  font: 14px system-ui;
  color: #d9eff8;
}
.summary,
.summary > div,
.groups,
.groups span,
.custody summary {
  display: flex;
  align-items: center;
  gap: 8px;
}
.summary {
  flex-wrap: wrap;
  row-gap: 2px;
}
.summary > div {
  flex: 1;
}
.summary progress {
  flex: 1;
  min-width: 12px;
  width: 0;
  accent-color: #75efcd;
}
.summary b {
  color: #91f6d9;
}
.summary p {
  flex-basis: 100%;
  color: #ffcf98;
}
p,
ul {
  margin: 0;
}
.group-trigger { display: flex; align-items: center; justify-content: center; gap: 4px; justify-self: start; min-height: 44px; min-width: 44px; padding: 4px 10px; border: 1px solid #35546a; border-radius: 7px; background: #112e40; color: #d9eff8; font: 600 12px system-ui; }
.group-trigger svg { width: 16px; height: 16px; }
.groups:not(.filters-open) { display: none; }
.groups {
  gap: 5px;
  color: #bed5e4;
  font-size: 13px;
}
.groups button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  flex: 1 1 auto;
  min-width: 44px;
  background: #112e40;
  border: 1px solid #35546a;
  border-radius: 7px;
  color: #bfd7e4;
  min-height: 44px;
  padding: 4px;
  font: 600 12px system-ui;
  cursor: pointer;
}
.groups button[aria-pressed='true'],
.groups button:hover:enabled {
  background: #184053;
  border-color: #68deee;
  color: #92f4ff;
}
.groups button:disabled {
  opacity: 0.6;
  cursor: default;
}
.groups button b {
  color: #fff;
  font-variant-numeric: tabular-nums;
}
.groups .arrange {
  flex: none;
  margin-left: auto;
  padding-inline: 8px;
}
.groups svg {
  width: 17px;
  height: 17px;
  flex: none;
}
@container (max-width:539px) {
  .groups button:not(.arrange) {
    flex-direction: column;
    gap: 0;
    font-size: 10px;
  }
  .groups button:not(.arrange) svg { display: none; }
  .groups button.arrange { flex-direction: row; }
}

@media (max-height: 450px) {
  .storage-transfer {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .storage-transfer > :not(.summary, .group-trigger) {
    grid-column: 1 / -1;
  }
  .group-trigger {
    align-self: start;
    padding: 4px;
  }
  .filter-current { display: none; }
}
.controls {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(160px, 1fr) minmax(191px, 1fr);
  gap: 9px;
  align-items: start;
}
.actions {
  display: grid;
  gap: 6px;
  align-self: end;
}
.actions > div {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 82px;
  gap: 4px;
}
.storage-transfer .actions button {
  box-sizing: border-box;
  min-height: 44px;
  min-width: 44px;
  max-width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 4px;
  border: 1px solid #416279;
  background: #183649;
  color: #d8f3ff;
  border-radius: 7px;
  font: 600 14px system-ui;
  cursor: pointer;
}
.storage-transfer .actions .max {
  font-size: 12px;
  background: #122b3c;
  color: #a7eaff;
}
.storage-transfer .actions button.primary {
  background: #215266;
  color: #8ff5ff;
  border-color: #78dcef;
}
.storage-transfer .actions button:disabled {
  opacity: 0.55;
  cursor: default;
}
.storage-transfer .actions button:hover:enabled,
.storage-transfer .actions button:focus-visible {
  outline: 2px solid #89e4fa;
}
.feedback {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.bulk {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 44px;
  background: #112e40;
  border: 1px solid #35546a;
  color: #95e4fa;
  border-radius: 7px;
  font: 600 13px system-ui;
  padding: 4px 10px;
  cursor: pointer;
}
.move-selected { justify-self: start; max-width: 100%; padding: 4px 12px; min-height: 44px; border: 1px solid #5b9aab; border-radius: 7px; background: #183d4c; color: #d8f3ff; font: 600 14px system-ui; }
.move-selected:disabled { opacity: .5; }
.feedback {
  font-size: 13px;
  color: #8cf3d7;
  min-height: 1.3em;
}
.guide {
  display: flex;
  align-items: center;
  gap: 5px;
  color: #a9cdda;
  font-size: 12px;
}
.hint {
  color: #ffcf98;
}
.custody summary {
  min-height: 44px;
  cursor: pointer;
  color: #beeaff;
}
.custody summary::before {
  content: '▸';
}
.custody[open] summary::before {
  content: '▾';
}
.custody ul {
  list-style: none;
  display: grid;
  padding: 0;
  gap: 5px;
}
.custody p {
  color: #b0cede;
  font-size: 13px;
  margin-bottom: 8px;
}
.custody li {
  display: grid;
  background: #173445;
  padding: 8px;
  border-radius: 5px;
  font-size: 13px;
  overflow-wrap: anywhere;
}
.compact .custody {
  order: 2;
}
@container (max-width:600px) {
  .controls {
    grid-template-columns: minmax(0, 1fr) minmax(150px, 1fr);
  }
  .actions {
    grid-column: 1/-1;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@container (max-width:412px) {
  .controls {
    grid-template-columns: minmax(0, 1fr);
  }
  .actions > div {
    grid-template-columns: minmax(0, 1fr);
  }
  .groups {
    gap: 4px;
  }
}
@container (max-width:300px) {
  .summary > div {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 4px;
  }
  .summary progress {
    grid-row: 2;
    grid-column: 1/-1;
    width: 100%;
  }
  .groups {
    font-size: 11px;
  }
}
</style>

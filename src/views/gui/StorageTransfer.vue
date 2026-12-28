<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import { STORAGE_ACCESS_RADIUS } from '@/models/machines/MaterialAccess';
import { productionItemIds, type ProductionSite } from '@/models/machines/Production';
import { storagePresentation } from '@/models/machines/StoragePresentation';
import { useStockTransferLimits } from './stockTransfer';
import { useProductionStore } from '@/stores/productionStore';
import IconSelect from './IconSelect.vue';
import InfoTooltip from './InfoTooltip.vue';
import QuantityControl from './QuantityControl.vue';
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
const items = computed(() =>
  props.site.blueprintId === 'rover_pad_01'
    ? ['maintenance_kit']
    : [...new Set(productionItemIds())]
);
const warehouse = computed(() => props.site.blueprintId === 'storage_depot_01');
const { carried, protectedSpores, loadLimit, collectLimit, planDrop } = useStockTransferLimits(
  () => stock.value,
  () => storage.value.free
);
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
    if (!production.ready || props.draft) return;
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
function drop(id: string, shelf: 'pack' | 'here') {
  if (!production.ready || saving.value || !items.value.includes(id)) return;
  if (hauler.value && shelf === 'pack') return;
  const plan = planDrop(id, shelf, quantity.value);
  item.value = id;
  source.value = plan.direction;
  message.value = plan.reason;
  if (!plan.quantity) return;
  quantity.value = plan.quantity;
  void transfer(plan.direction);
}
// Only the requested transaction locks controls. The store validates the whole
// transfer again against the latest inventory and buffer in its durable queue.
async function transfer(direction: Direction) {
  if (!valid(direction)) return;
  const id = props.site.id,
    selected = item.value,
    amount = quantity.value;
  saving.value = true;
  source.value = direction;
  message.value = '';
  try {
    const ok = await production.transfer(id, selected, amount, direction);
    if (id !== props.site.id) return;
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
        :text="`Tap to select. Drag between grids to move the shown quantity, up to what fits. Max sets the amount without moving items. ${warehouse ? `Both crates share one limit. Build within ${STORAGE_ACCESS_RADIUS} m when enabled.` : 'Items share this machine buffer. Transfers keep existing cargo and inventory safeguards.'}`"
      />
      <p v-if="storage.overflow" role="alert">
        {{ storage.overflow }} items over capacity. Collect items to make room.
      </p>
      <p v-else-if="!hauler && !storage.free">Storage full. Collect items to make room.</p>
    </div>
    <div class="groups" role="list" aria-label="Stored material groups">
      <span role="listitem" v-for="group in storage.groups" :key="group.id">
        <i :style="{ background: group.color }" />{{ group.label }} <b>{{ group.quantity }}</b>
      </span>
    </div>
    <StockView
      :stock="stock"
      :allowed="items"
      :selected="item"
      :storage="warehouse"
      :source="source === 'deposit' ? 'pack' : 'here'"
      :disabled="saving"
      @select="select"
      @transfer="drop"
    />
    <div class="feedback" data-testid="storage-transfer-hint">
      <span role="status" aria-live="polite" data-testid="storage-transfer-status">{{
        saving ? 'Saving transfer…' : message
      }}</span>
      <template v-if="!saving && !message">
        <span v-if="hint" class="hint">{{ hint }}</span>
        <span v-else class="guide"
          ><WorldBuildIcon name="transfer" /> Drag up to {{ quantity }} · Tap to select</span
        >
      </template>
    </div>
    <div class="controls">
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
.groups {
  flex-wrap: wrap;
  gap: 5px 14px;
  font-size: 12px;
  color: #bed5e4;
}
.groups span {
  gap: 5px;
}
.groups i {
  width: 8px;
  height: 8px;
  border-radius: 2px;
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
.compact .groups {
  order: 1;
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
    gap: 4px 9px;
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

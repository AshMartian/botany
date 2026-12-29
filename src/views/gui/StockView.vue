<script setup lang="ts">
import { computed, ref } from 'vue';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import { useInventoryStore, type InventoryItemWithPosition } from '@/stores/inventoryStore';
import { useInventoryDock } from './inventoryDock';
import type { StockMove } from './stockTransfer';
import InventoryGrid from './InventoryGrid.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';

type Shelf = 'pack' | 'here';
const props = defineProps<{
  stock?: Record<string, number>;
  allowed: string[];
  selected: string;
  storage: boolean;
  layout?: string[];
  reorder?: boolean;
  arranging?: boolean;
  hereLabel?: string;
  source?: Shelf;
  disabled?: boolean;
  transferLimit?: (id: string, shelf: Shelf, quantity: number) => number;
}>();
const emit = defineEmits<{
  select: [id: string, shelf: Shelf, stack?: InventoryItemWithPosition];
  transfer: [id: string, shelf: Shelf, gesture: StockMove];
  move: [id: string, slot: number];
}>();
const inventory = useInventoryStore();
const dock = useInventoryDock();
const sections = ref<HTMLElement[]>([]);
function reveal() {
  const buffer = sections.value.find((el) => el.dataset.shelf === 'here');
  if (dock?.value) buffer?.scrollIntoView?.({ block: 'nearest' });
}
const selectedKey = ref('');
function select(key: string, shelf: Shelf, drop = false, slot?: number, shortcut?: number | 'all') {
  const entry = shelves.value.find((s) => s.id === shelf)?.items.find((e) => e.key === key);
  if (!entry) return;
  selectedKey.value = key;
  if (drop) {
    if (props.arranging || props.disabled) return;
    const all = shortcut === 'all';
    const quantity = all
      ? shelf === 'pack'
        ? inventory.items.reduce((sum, i) => (i.id === entry.id ? sum + i.quantity : sum), 0)
        : entry.quantity
      : shortcut;
    emit('transfer', entry.id, shelf, { stack: all ? undefined : entry.stack, slot, quantity });
  } else emit('select', entry.id, shelf, entry.stack);
  if (shelf === 'pack') reveal();
}

function destination(from: Shelf, hit: Element) {
  const shelf = hit.closest<HTMLElement>('[data-shelf]');
  return shelf && sections.value.includes(shelf) && shelf.dataset.shelf !== from ? shelf : null;
}
const shelves = computed(() => {
  const allowed = new Set(props.allowed);
  const seen = new Set<string>();
  function entry(id: string, quantity: number, stack?: InventoryItemWithPosition) {
    const key = stack?.stackId || id;
    const testKey = seen.has(id) && stack ? key : id;
    seen.add(id);
    return {
      id,
      key,
      testKey,
      name: getItemDisplayName(id),
      quantity,
      icon: stack?.iconPath,
      position: stack?.position,
      stack,
    };
  }
  const pack = inventory.items
    .filter((i) => allowed.has(i.id) && i.quantity > 0)
    .map((i) => entry(i.id, i.quantity, i));
  return [
    {
      id: 'pack',
      label: 'In your pack',
      list: 'Transferable inventory',
      empty: 'No compatible items in your pack.',
      items: pack,
    },
    {
      id: 'here',
      label: props.hereLabel ?? (props.storage ? 'In storage' : 'In buffer'),
      list:
        props.hereLabel ??
        (props.storage ? 'Available storage inventory' : 'Available buffer inventory'),
      empty: props.hereLabel ? 'No whole litres · Drop here' : 'Empty · Drop items here',
      items: Object.entries(props.stock ?? {})
        .filter(([id, n]) => allowed.has(id) && n > 0)
        .map(([id, n]) => entry(id, n)),
    },
  ] as const;
});
</script>
<template>
  <div class="racks" :class="{ docked: !!dock, depot: !!layout }" data-testid="stock-view">
    <Teleport
      v-for="shelf in shelves"
      :key="shelf.id"
      :to="dock ?? 'body'"
      :disabled="shelf.id !== 'pack' || !dock"
    >
      <section
        ref="sections"
        class="inventory-shelf"
        :class="{ detached: dock && shelf.id === 'pack' }"
        :data-shelf="shelf.id"
      >
        <strong
          ><WorldBuildIcon :name="shelf.id === 'pack' ? 'pack' : 'cargo'" />{{
            shelf.label
          }}</strong
        >
        <InventoryGrid
          v-if="shelf.items.length || (shelf.id === 'here' && layout?.length)"
          :layout="shelf.id === 'here' ? layout : undefined"
          :reorder="shelf.id === 'here' && reorder"
          :arranging="shelf.id === 'here' && arranging"
          @move="(id, index) => $emit('move', id, index)"
          :entries="shelf.items"
          :label="shelf.list"
          :selected="
            !source || source === shelf.id
              ? (
                  shelf.items.find((i) => i.id === selected && i.key === selectedKey) ??
                  shelf.items.find((i) => i.id === selected)
                )?.key
              : undefined
          "
          :test-prefix="'stock-' + shelf.id + '-'"
          :disabled="disabled || (shelf.id === 'pack' && arranging)"
          :target="(hit) => destination(shelf.id, hit)"
          :transfer-limit="transferLimit ? (entry) => transferLimit!(entry.id, shelf.id, entry.quantity) : undefined"
          @select="select($event, shelf.id)"
          @pointerdown="shelf.id === 'pack' && reveal()"
          @drop="(key, index, shortcut) => select(key, shelf.id, true, index, shortcut)"
        />
        <p v-else-if="shelf.id !== 'here' || !layout">{{ shelf.empty }}</p>
        <p v-if="shelf.id === 'here' && layout && !layout.length">No items in this category</p>
      </section>
    </Teleport>
  </div>
</template>
<style scoped>
.racks {
  display: grid;
  /* Keep transfer targets beside each other. Vertical swipes scroll the pack. */
  grid-template-columns: min(64%, clamp(158px, calc(25% + 5.25px), 216px)) minmax(0, 1fr);
  gap: 7px;
  min-width: 0;
  font: 13px system-ui;
  color: #d9eff8;
}
.racks.docked {
  grid-template-columns: 1fr;
}
.inventory-shelf.detached {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  max-height: 100%;
  padding: 10px;
}
.detached :deep(.pack-grid) {
  max-height: none;
}
.inventory-shelf.detached strong {
  font-size: 14px;
}
.inventory-shelf {
  font: 13px system-ui;
  color: #d9eff8;
  background: #0d2534;
  padding: 6px;
  border: 1px solid #305066;
  border-radius: 8px;
  min-width: 0;
}
.inventory-shelf[data-drop-hover] {
  border-color: #66efcf;
  background: #12403a;
  box-shadow: inset 0 0 0 1px #66efcf;
}
.inventory-shelf strong {
  display: flex;
  gap: 5px;
  align-items: center;
  font-size: 12px;
  color: #b3ddeb;
  margin-bottom: 4px;
}
.inventory-shelf p {
  display: block;
  font-size: 12px;
  color: #a9c4d1;
  margin: 3px 0 0;
  overflow-wrap: anywhere;
}
.depot:not(.docked) :deep(.pack-grid) {
  max-height: 174px;
}
.depot .inventory-shelf {
  container-type: inline-size;
}
.depot:not(.docked) .inventory-shelf :deep(.positioned) {
  max-height: calc(100cqw - 4px);
}
@container (min-width:460px) {
  .depot .inventory-shelf :deep(.bank) {
    max-height: calc((100cqw - 12px) / 3);
  }
  .depot :deep(.bank ul) {
    grid-template-columns: repeat(9, minmax(0, 1fr));
  }
}
</style>

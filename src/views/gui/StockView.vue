<script setup lang="ts">
import { computed, ref } from 'vue';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useInventoryDock } from './inventoryDock';
import InventoryGrid from './InventoryGrid.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';

type Shelf = 'pack' | 'here';
const props = defineProps<{
  stock?: Record<string, number>;
  allowed: string[];
  selected: string;
  storage: boolean;
  hereLabel?: string;
  source?: Shelf;
  disabled?: boolean;
}>();
const emit = defineEmits<{
  select: [id: string, shelf: Shelf];
  transfer: [id: string, shelf: Shelf];
}>();
const inventory = useInventoryStore();
const dock = useInventoryDock();
const sections = ref<HTMLElement[]>([]);
function reveal() {
  const buffer = sections.value.find((el) => el.dataset.shelf === 'here');
  if (dock?.value) buffer?.scrollIntoView?.({ block: 'nearest' });
}
function select(id: string, shelf: Shelf) {
  emit('select', id, shelf);
  if (shelf === 'pack') reveal();
}
const hover = ref<Record<Shelf, string>>({ here: '', pack: '' });
function destination(from: Shelf, hit: Element) {
  const shelf = hit.closest<HTMLElement>('[data-shelf]');
  return shelf && sections.value.includes(shelf) && shelf.dataset.shelf !== from ? shelf : null;
}
const shelves = computed(() => {
  const pack = new Map<string, { quantity: number; icon?: string }>();
  const allowed = new Set(props.allowed);
  for (const item of inventory.items) {
    if (!allowed.has(item.id) || item.quantity <= 0) continue;
    const row = pack.get(item.id);
    if (row) row.quantity += item.quantity;
    else pack.set(item.id, { quantity: item.quantity, icon: item.iconPath });
  }
  const entry = (id: string, quantity: number, icon?: string) => ({
    id,
    key: id,
    name: getItemDisplayName(id),
    quantity,
    icon,
  });
  return [
    {
      id: 'pack',
      label: 'In your pack',
      list: 'Transferable inventory',
      empty: 'No compatible items in your pack.',
      items: Array.from(pack, ([id, row]) => entry(id, row.quantity, row.icon)),
    },
    {
      id: 'here',
      label: props.hereLabel ?? (props.storage ? 'In storage' : 'In buffer'),
      list: props.storage ? 'Available storage inventory' : 'Available buffer inventory',
      empty: props.hereLabel ? 'No whole litres · Drop here' : 'Empty · Drop items here',
      items: Object.entries(props.stock ?? {})
        .filter(([id, n]) => allowed.has(id) && n > 0)
        .map(([id, n]) => entry(id, n)),
    },
  ] as const;
});
</script>
<template>
  <div class="racks" :class="{ docked: !!dock }" data-testid="stock-view">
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
          v-if="shelf.items.length"
          :entries="shelf.items"
          :label="shelf.list"
          :selected="!source || source === shelf.id ? selected : undefined"
          :test-prefix="'stock-' + shelf.id + '-'"
          :disabled="disabled"
          :target="(hit) => destination(shelf.id, hit)"
          @inspect="hover[shelf.id] = $event"
          @select="select($event, shelf.id)"
          @pointerdown="shelf.id === 'pack' && reveal()"
          @drop="$emit('transfer', $event, shelf.id)"
        />
        <p v-else>{{ shelf.empty }}</p>
        <small v-if="shelf.items.length">{{
          hover[shelf.id] || shelf.items.find((i) => i.id === selected)?.name || 'Tap or drag'
        }}</small>
      </section>
    </Teleport>
  </div>
</template>
<style scoped>
.racks {
  display: grid;
  grid-template-columns: 1fr 1fr;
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
.inventory-shelf small,
.inventory-shelf p {
  display: block;
  font-size: 12px;
  color: #a9c4d1;
  margin: 3px 0 0;
  overflow-wrap: anywhere;
}
.inventory-shelf small {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>

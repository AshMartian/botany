<script setup lang="ts">
import { computed, ref, onMounted } from 'vue';
import { packLayout } from './packLayout';
import {
  useInventoryStore,
  type InventoryItemWithPosition,
  type ItemPosition,
} from '@/stores/inventoryStore';
import ItemTooltip from './ItemTooltip.vue';
import { useItemTooltip } from './useItemTooltip';
import InventoryTile from './InventoryTile.vue';
import { moveInventoryStack, useItemGesture, stackGestureQuantity } from './useInventoryDrag';
interface Entry {
  key: string;
  id: string;
  name: string;
  quantity: number;
  icon?: string;
  description?: string;
  disabled?: boolean;
  position?: ItemPosition;
  stack?: InventoryItemWithPosition;
  testKey?: string;
}
const props = defineProps<{
  entries: Entry[];
  layout?: string[];
  reorder?: boolean;
  arranging?: boolean;
  selected?: string;
  label: string;
  disabled?: boolean;
  testPrefix?: string;
  target?: (hit: Element) => HTMLElement | null;
  transferLimit?: (entry: Entry) => number;
}>();
const emit = defineEmits<{
  select: [key: string];
  drop: [key: string, slot?: number, shortcut?: number | 'all'];
  move: [key: string, slot: number];
  inspect: [name: string, key?: string];
}>();
const inventory = useInventoryStore();
const { tip, show, hide } = useItemTooltip();
const hovered = computed(() => props.entries.find((e) => e.key === tip.value?.key));
const positioned = computed(() => props.entries.length && props.entries.every((e) => e.position));
const groups = computed(() => {
  if (positioned.value) return packLayout(props.entries);
  if (!props.layout) return [{ label: '', slots: props.entries, positions: undefined }];
  const byKey = new Map(props.entries.map((e) => [e.key, e]));
  return [{ label: '', slots: props.layout.map((id) => byKey.get(id)), positions: undefined }];
});
const grid = ref<HTMLElement>();
onMounted(() => {
  const list = grid.value;
  if (!list || (!positioned.value && !props.layout)) return;
  const first =
    list.querySelector<HTMLElement>('.pack-cell[aria-pressed=true]') ??
    list.querySelector<HTMLElement>('.pack-cell');
  if (!first) return;
  const top = first.getBoundingClientRect().top - list.getBoundingClientRect().top;
  if (top + first.offsetHeight > list.clientHeight) list.scrollTop = Math.max(0, top - 2);
});
function inspect(event: Event, entry: Entry) {
  emit('inspect', entry.name, entry.key);
  show(event, entry.key);
}
function clear() {
  hide();
  emit('inspect', '');
}
const { drag, suppressDragClick } = useItemGesture();
function activate(event: MouseEvent, entry: Entry) {
  clear();
  if (props.target && !props.arranging && (event.shiftKey || event.ctrlKey || event.metaKey)) {
    const requested = stackGestureQuantity(entry.quantity, event);
    return emit('drop', entry.key, undefined, Math.min(requested, props.transferLimit?.(entry) ?? requested));
  }
  emit('select', entry.key);
}
function begin(e: PointerEvent, key: string) {
  show(e, key);
  if ((!props.target && !props.reorder) || props.disabled) return;
  const entry = props.entries.find((row) => row.key === key);
  if (!entry) return;
  const requested = stackGestureQuantity(entry.quantity, e);
  const amount = props.transferLimit ? Math.min(requested, props.transferLimit(entry)) : (e.shiftKey || e.ctrlKey || e.metaKey ? requested : undefined);
  drag(e, {
    prepareGhost: amount === undefined ? undefined : (ghost) => {
      const badge = ghost.querySelector<HTMLElement>('.item-quantity');
      if (badge) badge.textContent = String(amount);
    },
    updateGhost: amount === undefined ? undefined : (ghost, target) => {
      const badge = ghost.querySelector<HTMLElement>('.item-quantity');
      if (badge) badge.textContent = String(target && grid.value?.contains(target) ? entry.quantity : amount);
    },
    target(hit) {
      const cell = hit.closest<HTMLElement>('[data-inventory-type]');
      if (positioned.value && cell && grid.value?.contains(cell)) return cell;
      const slot = hit.closest<HTMLElement>('[data-grid-slot]');
      if (props.reorder && slot && grid.value?.contains(slot)) return slot;
      if (props.arranging) return null;
      const shelf = props.target?.(hit);
      return shelf && slot && shelf.contains(slot) ? slot : (shelf ?? null);
    },
    started: clear,
    drop: (target) => {
      if (props.disabled || !props.entries.some((entry) => entry.key === key && !entry.disabled))
        return;
      const slot = target.dataset.gridSlot;
      if (grid.value?.contains(target)) {
        if (positioned.value) {
          const index = Number(target.dataset.inventoryIndex);
          const type = target.dataset.inventoryType;
          if (type !== 'inventory' && type !== 'hotbar') return;
          const occupied = inventory.getItemAtPosition(type, index);
          // Filtered equipment must never be silently swapped.
          if (occupied && !props.entries.some((e) => e.key === occupied.stackId)) return;
          void moveInventoryStack(inventory, key, target);
        } else if (props.reorder && slot !== undefined) emit('move', key, Number(slot));
      } else if (!props.arranging) emit('drop', key, slot === undefined ? undefined : Number(slot), amount);
    },
  });
}
</script>
<template>
  <div
    ref="grid"
    class="pack-grid"
    :class="{ positioned, bank: !!layout, arranging }"
    :aria-label="label"
    role="group"
    @click.capture="suppressDragClick"
  >
    <template v-for="group in groups" :key="group.label">
      <span v-if="group.label && (groups.length > 1 || group.label !== 'Bay 1')" class="bay">{{
        group.label
      }}</span>
      <ul :aria-label="groups.length === 1 ? label : label + ' · ' + group.label">
        <li
          v-for="(entry, index) in group.slots"
          :key="entry?.key ?? index"
          :aria-hidden="(!entry && !arranging) || undefined"
          :data-grid-slot="reorder ? index : undefined"
          :data-inventory-type="target ? group.positions?.[index]?.type : undefined"
          :data-inventory-index="target ? group.positions?.[index]?.index : undefined"
          :class="{ empty: !entry }"
        >
          <button
            v-if="entry"
            type="button"
            class="pack-cell"
            :class="{ transferable: !!target }"
            :data-testid="testPrefix && testPrefix + (entry.testKey ?? entry.key)"
            :data-pack-index="entry.position?.index"
            :data-pack-type="entry.position?.type"
            :aria-pressed="selected === entry.key"
            :disabled="disabled || entry.disabled"
            :aria-label="
              [entry.name, entry.quantity, entry.description].filter(Boolean).join(' · ')
            "
            @focus="inspect($event, entry)"
            @blur="clear"
            @pointerenter="inspect($event, entry)"
            @pointerleave="clear"
            @pointerdown="begin($event, entry.key)"
            @click="activate($event, entry)"
          >
            <InventoryTile
              :id="entry.id"
              :name="entry.name"
              :icon="entry.icon"
              :quantity="entry.quantity"
              decorative
            />
          </button>
          <button
            v-else-if="arranging && selected"
            type="button"
            class="pack-cell vacancy"
            :aria-label="'Move to slot ' + (index + 1)"
            @click="emit('move', selected, index)"
          >
            +
          </button>
        </li>
      </ul>
    </template>
    <ItemTooltip
      v-if="tip && hovered"
      :item="hovered.stack"
      :entry="{
        ...hovered,
        description: [
          hovered.stack?.stackable
            ? 'Stack ' + hovered.quantity + '/' + hovered.stack.maxStackSize
            : hovered.quantity + ' · ' + label,
          hovered.description,
          target && !arranging
            ? 'Shift: half · Ctrl/⌘: one'
            : '',
          arranging
            ? 'Choose a slot'
            : reorder
              ? 'Drag to rearrange or take'
              : target
                ? 'Drag to transfer or stack'
                : '',
        ]
          .filter(Boolean)
          .join(' · '),
      }"
      show
      :target-rect="tip.rect"
    />
  </div>
</template>
<style scoped>
.pack-grid ul {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 44px), 1fr));
  align-content: start;
  gap: 4px;
  list-style: none;
  margin: 0;
  padding: 0;
}
/* The track determines one dimension only. Images and theme button rules
   never participate in sizing a slot, even in a very wide inspector. */
.pack-grid li {
  position: relative;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  min-height: 0;
  aspect-ratio: 1;
  align-self: start;
  margin: 0;
  padding: 0;
}
.positioned ul {
  max-width: 198px;
  margin-inline: auto;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
}
.positioned .empty {
  background: #0b1f2c;
  border: 1px solid #223c4b;
  border-radius: 7px;
}
.bay {
  display: block;
  font: 600 12px/22px system-ui;
  color: #a3c6db;
}
.pack-grid {
  padding: 2px;
  max-height: 128px;
  min-width: 0;
  scrollbar-width: thin;
  overflow: auto;
  overscroll-behavior: contain;
}
.pack-cell {
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  position: absolute;
  inset: 0;
  min-height: 0;
  min-width: 0;
  padding: 0;
  border: 1px solid #39586a;
  border-radius: 7px;
  background: #0a1c28;
  cursor: pointer;
  user-select: none;
  -webkit-touch-callout: none;
}
.pack-cell.transferable {
  cursor: grab;
  touch-action: pan-y;
}
.pack-cell:disabled {
  opacity: 0.55;
  cursor: default;
}
.pack-cell:hover,
.pack-cell:focus-visible {
  outline: 2px solid #9ee4fc;
  outline-offset: -2px;
}
.pack-cell[aria-pressed='true'] {
  background: #174153;
  box-shadow: inset 0 0 0 1px #67e8f9;
  border-color: #67e8f9;
}
.bank {
  max-height: 156px;
  scrollbar-width: thin;
}

.bank .empty {
  box-sizing: border-box;
  border: 1px solid #294454;
  background: #091e2b;
  border-radius: 7px;
}
.bank .empty:has(.vacancy) {
  border: none;
}
.bank .vacancy {
  color: #8bd7e8;
  font-size: 18px;
  border: 1px dashed #42849b;
}
.pack-grid [data-drop-hover] {
  outline: 2px solid #6ff5dc;
  outline-offset: -2px;
  border-radius: 7px;
}
.bank.arranging .transferable {
  touch-action: none;
}
</style>

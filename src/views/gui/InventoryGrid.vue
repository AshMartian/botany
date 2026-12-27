<script setup lang="ts">
import InventoryTile from './InventoryTile.vue';
import { useItemGesture } from './useInventoryDrag';
interface Entry {
  key: string;
  id: string;
  name: string;
  quantity: number;
  icon?: string;
  description?: string;
  disabled?: boolean;
}
const props = defineProps<{
  entries: Entry[];
  selected?: string;
  label: string;
  disabled?: boolean;
  testPrefix?: string;
  target?: (hit: Element) => HTMLElement | null;
}>();
const emit = defineEmits<{
  select: [key: string];
  drop: [key: string];
  inspect: [name: string, key?: string];
}>();
const { drag, suppressDragClick } = useItemGesture();
function begin(e: PointerEvent, key: string) {
  if (!props.target || props.disabled) return;
  drag(e, {
    target: props.target,
    drop: () => {
      if (!props.disabled && props.entries.some((entry) => entry.key === key && !entry.disabled))
        emit('drop', key);
    },
  });
}
</script>
<template>
  <ul
    class="pack-grid"
    :aria-label="label"
    @click.capture="suppressDragClick"
    @mouseleave="emit('inspect', '')"
  >
    <li v-for="entry in entries" :key="entry.key">
      <button
        type="button"
        class="pack-cell"
        :class="{ transferable: !!target }"
        :data-testid="testPrefix && testPrefix + entry.key"
        :aria-pressed="selected === entry.key"
        :disabled="disabled || entry.disabled"
        :aria-label="[entry.name, entry.quantity, entry.description].filter(Boolean).join(' · ')"
        :title="[entry.name, entry.description].filter(Boolean).join(' · ')"
        @focus="emit('inspect', entry.name, entry.key)"
        @blur="emit('inspect', '')"
        @mouseenter="emit('inspect', entry.name, entry.key)"
        @pointerdown="begin($event, entry.key)"
        @click="emit('select', entry.key)"
      >
        <InventoryTile v-bind="entry" decorative />
      </button>
    </li>
  </ul>
</template>
<style scoped>
.pack-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(46px, 1fr));
  align-content: start;
  gap: 4px;
  list-style: none;
  margin: 0;
  padding: 2px;
  max-height: 104px;
  overflow: auto;
  overscroll-behavior: contain;
}
.pack-cell {
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: 100%;
  height: 48px;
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
</style>

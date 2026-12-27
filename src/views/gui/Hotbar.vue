<template>
  <div
    class="hotbar-container"
    data-testid="hotbar-component"
    :class="{ 'inventory-mode': inInventory }"
  >
    <div
      v-for="slotIndex in 9"
      :key="'hotbar-' + (slotIndex - 1)"
      class="hotbar-slot"
      :class="{ active: slotIndex - 1 === activeSlot }"
      @click="(e: any) => selectSlot(slotIndex - 1, e)"
      @dragover.prevent
      @drop="(e: any) => onDropToHotbar(e, slotIndex - 1)"
    >
      <template v-if="getItemAtPosition('hotbar', slotIndex - 1)">
        <InventoryItem
          :item="getItemAtPosition('hotbar', slotIndex - 1)!"
          :slot-number="slotIndex"
          :show-slot-number="true"
          :removable="true"
          :slot-id="'hotbar-' + (slotIndex - 1)"
          :is-hotbar-item="true"
          @remove="removeItemFromSlot(slotIndex - 1)"
          @hover="onItemHover"
          @hover-end="onItemHoverEnd"
          @dragstart="onDragStart"
          @dragend="onDragEnd"
        />
      </template>
      <div v-else class="slot-number">{{ slotIndex }}</div>
    </div>

    <Teleport to="body">
      <div
        v-if="
          !inInventory &&
          !inventory.isOpen &&
          !machine.workshop &&
          (pack || inventory.gliding || inventory.loadout.hand)
        "
        class="gear-status no_focus_game"
      >
        <div class="shovel" v-if="inventory.loadout.hand?.id === 'shovel'">
          <div class="shovel-modes" role="group" aria-label="Shovel mode">
            <button
              v-for="mode in shovelModes"
              :key="mode"
              :aria-pressed="mode === inventory.shovelMode"
              @mousedown.prevent
              @click="inventory.shovelMode = mode"
            >
              {{ mode }}
            </button>
          </div>
          <div class="shovel-hint">
            <span>{{ regolith }} regolith</span><span class="keys">R cycle · Hold F to work</span>
          </div>
        </div>
        <span v-else-if="inventory.loadout.hand">{{ inventory.loadout.hand.name }}</span>
        <span v-if="pack"
          >{{ inventory.hovering ? 'Hover' : 'Fuel' }} {{ Math.round(inventory.fuel * 100) }}%</span
        >
        <span v-if="inventory.gliding">Gliding</span>
      </div>
    </Teleport>
    <ItemTooltip
      :item="hoveredItem"
      :show="!!hoveredItem"
      :target-rect="tooltipTarget"
      :is-hotbar-item="true"
    />
  </div>
</template>

<script lang="ts">
import { shovelModes } from '@/models/terrain/ShovelBrush';
import { jets, gearId, equipment } from '@/models/inventory/Equipment';
import { defineComponent, computed, ref } from 'vue';
import InventoryItem from './InventoryItem.vue';
import ItemTooltip from './ItemTooltip.vue';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { usePlayerStore } from '@/stores/playerStore';
import type { InventoryItemWithPosition } from '@/stores/inventoryStore';

export default defineComponent({
  name: 'GameHotbar',

  components: {
    InventoryItem,
    ItemTooltip,
  },

  props: {
    // Add a prop to adjust styling/behavior when used within inventory
    inInventory: {
      type: Boolean,
      default: false,
    },
  },

  setup() {
    // Use Pinia stores
    const inventoryStore = useInventoryStore();
    const playerStore = usePlayerStore();

    // Get player ID from player store
    const playerId = computed(() => playerStore.currentPlayerId || 'default');

    // Use a ref for the active slot since we don't have a Pinia store for hotbar yet
    const activeSlot = computed(() => inventoryStore.activeHotbarSlot);

    // Get item at position using the store getter
    const getItemAtPosition = (
      type: 'inventory' | 'hotbar',
      index: number
    ): InventoryItemWithPosition | undefined => {
      return inventoryStore.getItemAtPosition(type, index);
    };

    const selectSlot = async (slotIndex: number, event: MouseEvent) => {
      const item = getItemAtPosition('hotbar', slotIndex);
      if (!item || !playerId.value) {
        inventoryStore.setActiveHotbarSlot(slotIndex);
        return;
      }
      const gear = gearId(item.id);
      inventoryStore.setActiveHotbarSlot(slotIndex);
      if (gear && equipment[gear].slot !== 'hand') {
        await inventoryStore.equipItem(playerId.value, item.stackId, !!item.equipped);
        return;
      }

      if ((event.shiftKey || event.ctrlKey) && item.stackable && item.quantity > 1) {
        const newQuantity = event.shiftKey ? Math.floor(item.quantity / 2) : 1;
        const remainingQuantity = item.quantity - newQuantity;

        // Find first empty inventory slot
        let emptySlotIndex = 0;
        while (
          getItemAtPosition('inventory', emptySlotIndex) &&
          emptySlotIndex < inventoryStore.maxInventorySize
        ) {
          emptySlotIndex++;
        }

        if (emptySlotIndex < inventoryStore.maxInventorySize) {
          await inventoryStore.updateItemQuantity(playerId.value, item.stackId, remainingQuantity);

          await inventoryStore.addSplitStack(playerId.value, item, newQuantity, {
            type: 'inventory',
            index: emptySlotIndex,
          });
        }
        return;
      }
    };

    const onDropToHotbar = async (event: DragEvent, slotIndex: number) => {
      if (!event.dataTransfer || !playerId.value) return;

      const stackId = event.dataTransfer.getData('stackId');
      if (!stackId) {
        console.warn('No stackId found in drag data');
        return;
      }

      try {
        // Move the item to the hotbar position using Pinia action
        await inventoryStore.moveItem(playerId.value, stackId, {
          type: 'hotbar',
          index: slotIndex,
        });
      } catch (error) {
        console.error('Error moving item to hotbar:', error);
        // If there was an error, force a refresh anyway
        if (playerId.value) {
          await inventoryStore.forceRefreshInventory(playerId.value);
        }
      }
    };

    const removeItemFromSlot = async (slotIndex: number) => {
      // Find the item at this hotbar position
      const item = getItemAtPosition('hotbar', slotIndex);
      if (!item?.stackId || !playerId.value) return;
      tooltipTarget.value = null;

      // Find an empty inventory slot
      let emptySlotIndex = 0;
      while (
        getItemAtPosition('inventory', emptySlotIndex) &&
        emptySlotIndex < inventoryStore.maxInventorySize
      ) {
        emptySlotIndex++;
      }

      if (emptySlotIndex < inventoryStore.maxInventorySize) {
        // Move the item to the inventory using Pinia action
        await inventoryStore.moveItem(playerId.value, item.stackId, {
          type: 'inventory',
          index: emptySlotIndex,
        });
      } else {
        console.warn('Inventory is full, item cannot be moved from hotbar');
      }
    };

    const isDragging = ref(false);

    const hoveredItem = ref<InventoryItemWithPosition | null>(null);
    const tooltipTarget = ref<DOMRect | null>(null);

    const onItemHover = (rect: DOMRect, item: InventoryItemWithPosition) => {
      if (!isDragging.value) {
        hoveredItem.value = item;
        tooltipTarget.value = rect;
      }
    };

    const onItemHoverEnd = () => {
      hoveredItem.value = null;
      tooltipTarget.value = null;
    };

    const onDragStart = () => {
      isDragging.value = true;
      hoveredItem.value = null;
      tooltipTarget.value = null;
    };

    const onDragEnd = () => {
      isDragging.value = false;
    };

    return {
      shovelModes,
      regolith: computed(() =>
        inventoryStore.items.reduce((n, i) => n + (i.id === 'regolith' ? i.quantity : 0), 0)
      ),
      machine: useMachineStore(),
      inventory: inventoryStore,
      pack: computed(() => jets(inventoryStore.loadout.back?.id)),
      activeSlot,
      getItemAtPosition,
      selectSlot,
      onDropToHotbar,
      removeItemFromSlot,
      isDragging,
      hoveredItem,
      tooltipTarget,
      onItemHover,
      onItemHoverEnd,
      onDragStart,
      onDragEnd,
    };
  },
});
</script>

<style scoped>
.gear-status {
  position: fixed;
  bottom: calc(112px + env(safe-area-inset-bottom));
  z-index: 100;
  letter-spacing: normal;
  text-transform: none;
  font: 500 13px system-ui;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  gap: 10px;
  align-items: center;
  white-space: nowrap;
  padding: 6px 10px;
  border-radius: 8px;
  background: #0a1f31ed;
  color: #effcff;
  font-size: 13px;
}
.gear-status button {
  padding: 5px 8px;
  background: #26546a;
  color: #a5f7ff;
  border: 0;
  border-radius: 4px;
  cursor: pointer;
}
.shovel-modes {
  display: flex;
  gap: 3px;
}
.shovel-modes button {
  min-height: 34px;
  font: 600 13px system-ui;
  touch-action: manipulation;
}
.shovel-modes button[aria-pressed='true'] {
  color: #061d2c;
  background: #99f3eb;
}
.shovel-hint {
  display: flex;
  gap: 10px;
  justify-content: space-between;
  margin-top: 5px;
  font-size: 12px;
  color: #c8e6ef;
}
@media (max-width: 600px), (pointer: coarse) {
  .gear-status:has(.shovel) {
    flex-wrap: wrap;
    justify-content: center;
    gap: 3px 9px;
    bottom: calc(60px + env(safe-area-inset-bottom));
    padding: 4px 6px;
  }
  .shovel-modes button {
    padding: 4px 7px;
    min-height: 38px;
  }
  .shovel-hint {
    margin-top: 2px;
    justify-content: center;
  }
  .shovel-hint .keys {
    display: none;
  }
}
.hotbar-container.inventory-mode {
  display: grid;
  grid-template-columns: repeat(9, minmax(0, 1fr));
  gap: 6px;
  width: 100%;
}
.hotbar-container.inventory-mode .hotbar-slot {
  box-sizing: border-box;
  width: 100%;
  height: auto;
  aspect-ratio: 1;
  min-width: 0;
}
.hotbar-container {
  position: fixed;
  bottom: 20px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  gap: 10px;
  padding: 10px;
  background-color: rgba(0, 0, 0, 0.5);
  border-radius: 8px;
  z-index: 100;
  backdrop-filter: blur(10px) saturate(180%);
  box-shadow: 0 0 10px rgba(0, 0, 0, 0.5);
}

/* Styling for when the hotbar is used inside the inventory */
.hotbar-container.inventory-mode {
  position: static;
  transform: none;
  background-color: transparent;
  box-shadow: none;
  padding: 0;
  justify-content: center;
}

.hotbar-slot {
  background-color: rgba(60, 60, 60, 0.6);
  border: 1px solid rgba(255, 255, 255, 0.3);
  border-radius: 4px;
  width: 60px;
  height: 60px;
  display: flex;
  justify-content: center;
  align-items: center;
  position: relative;
  cursor: pointer;
  transition: all 0.2s ease;
}

.inventory-mode .hotbar-slot {
  width: 70px;
  height: 70px;
}

.hotbar-slot:hover {
  background-color: rgba(80, 80, 80, 0.7);
  transform: translateY(-2px);
}

.hotbar-slot.active {
  border-color: rgba(255, 215, 0, 0.8);
  box-shadow: 0 0 8px rgba(255, 215, 0, 0.7);
  transform: translateY(-3px);
}

.slot-number {
  position: absolute;
  bottom: 3px;
  left: 3px;
  font-size: 10px;
  opacity: 0.7;
  color: white;
  pointer-events: none;
}
@media (min-width: 801px) and (pointer: fine) {
  .hotbar-container:not(.inventory-mode) {
    gap: 5px;
    bottom: 14px;
    padding: 6px;
    background: #081927d9;
    border: 1px solid #bbe1f23b;
    box-shadow: 0 4px 14px #11192430;
    backdrop-filter: blur(6px);
  }
  .hotbar-container:not(.inventory-mode) .hotbar-slot {
    background: #abcddb14;
    border-color: #a8d7ec42;
    width: 49px;
    height: 49px;
    overflow: hidden;
  }
  .hotbar-container:not(.inventory-mode) .hotbar-slot.active {
    border-color: #95edff;
    transform: none;
    box-shadow: inset 0 -3px #95edff;
    background: #56daf326;
  }
  .hotbar-container:not(.inventory-mode) .slot-number {
    bottom: auto;
    top: 5px;
    left: 6px;
    font-size: 11px;
    opacity: 0.88;
    color: #c5dfec;
  }
  .hotbar-container:not(.inventory-mode) :deep(.inventory-item) {
    width: 100%;
    height: 100%;
  }
}
@media (max-width: 800px), (pointer: coarse) {
  .gear-status {
    bottom: calc(74px + env(safe-area-inset-bottom));
  }
  .hotbar-container {
    width: min(600px, calc(100% - 24px));
    box-sizing: border-box;
    bottom: calc(10px + env(safe-area-inset-bottom));
    display: grid;
    grid-template-columns: repeat(9, minmax(0, 1fr));
    gap: 3px;
    padding: 5px;
  }
  .hotbar-slot,
  .inventory-mode .hotbar-slot {
    width: 100%;
    height: auto;
    min-width: 0;
    aspect-ratio: 1;
    box-sizing: border-box;
    touch-action: manipulation;
  }
  .hotbar-container :deep(.inventory-item) {
    width: 100%;
    height: 100%;
    min-width: 0;
  }
  .hotbar-container :deep(img) {
    max-width: 100%;
    max-height: 100%;
  }
  .hotbar-container.inventory-mode {
    width: 100%;
  }
}
/* Inventory keeps every drop target. In play, leave the viewport clear until a tool is equipped. */
@media (pointer: coarse) {
  .hotbar-container:not(.inventory-mode) {
    display: flex;
    width: max-content;
    max-width: calc(100% - 24px);
    overflow-x: auto;
    overscroll-behavior-x: contain;
    background: #091b29d9;
    box-shadow: 0 3px 14px #06101c38;
    border-radius: 15px;
    gap: 4px;
    padding: 4px;
  }
  .hotbar-container:not(.inventory-mode):not(:has(.inventory-item)),
  .hotbar-container:not(.inventory-mode) .hotbar-slot:has(> .slot-number) {
    display: none;
  }
  .hotbar-container:not(.inventory-mode) .hotbar-slot {
    flex: 0 0 44px;
    height: 44px;
    border-radius: 11px;
    border-color: #aedffb44;
    background: #aedffb14;
    transform: none;
  }
  .hotbar-container:not(.inventory-mode) .hotbar-slot.active {
    border-color: #95edff;
    background: #95edff40;
    box-shadow: inset 0 0 0 1px #95edff;
  }
}
</style>

<template>
  <div
    class="hotbar-container"
    data-testid="hotbar-component"
    :class="{ 'inventory-mode': inInventory }"
  >
    <button
      class="hotbar-slot hands-slot"
      :class="{ active: activeSlot === -1 }"
      aria-label="Empty hands (0)"
      :aria-pressed="activeSlot === -1"
      @pointerdown="!inInventory && touchActions.start($event, slotToken(-1))"
      @pointermove="!inInventory && touchActions.move($event)"
      @pointerup="
        !inInventory &&
        touchActions.end($event, slotToken(-1), () => selectGameplaySlot(-1, $event))
      "
      @pointercancel="!inInventory && touchActions.cancel($event)"
      @lostpointercapture="!inInventory && touchActions.cancel($event)"
      @click="
        (e: MouseEvent) =>
          inInventory
            ? inventory.setActiveHotbarSlot(-1)
            : touchActions.click(e, () => selectGameplaySlot(-1, e))
      "
    >
      <span aria-hidden="true">✋</span><small>0</small>
    </button>
    <div
      v-for="slotIndex in 9"
      :key="'hotbar-' + (slotIndex - 1)"
      class="hotbar-slot"
      :class="{ active: slotIndex - 1 === activeSlot }"
      @pointerdown="!inInventory && touchActions.start($event, slotToken(slotIndex - 1))"
      @pointermove="!inInventory && touchActions.move($event)"
      @pointerup="
        !inInventory &&
        touchActions.end($event, slotToken(slotIndex - 1), () =>
          selectGameplaySlot(slotIndex - 1, $event)
        )
      "
      @pointercancel="!inInventory && touchActions.cancel($event)"
      @lostpointercapture="!inInventory && touchActions.cancel($event)"
      @click="
        (e: MouseEvent) =>
          inInventory
            ? selectSlot(slotIndex - 1, e)
            : touchActions.click(e, () => selectGameplaySlot(slotIndex - 1, e))
      "
      data-inventory-type="hotbar"
      :data-inventory-index="slotIndex - 1"
      @dragover.prevent
      @drop.prevent.stop="(e: any) => onDropToHotbar(e, slotIndex - 1)"
    >
      <template v-if="getItemAtPosition('hotbar', slotIndex - 1)">
        <InventoryItem
          :item="getItemAtPosition('hotbar', slotIndex - 1)!"
          :slot-number="slotIndex"
          :show-slot-number="true"
          :removable="inInventory"
          :slot-id="'hotbar-' + (slotIndex - 1)"
          :is-hotbar-item="true"
          @remove="removeItemFromSlot(slotIndex - 1)"
          @hover="onItemHover"
          @hover-end="onItemHoverEnd"
          @drag-start="onDragStart"
          @drag-end="onDragEnd"
        />
      </template>
      <div v-else class="slot-number">{{ slotIndex }}</div>
    </div>

    <Teleport to="body">
      <SurveyField v-if="!inInventory" />
      <div
        v-if="!inInventory && !inventory.isOpen && !machine.workshop && (pack || inventory.gliding)"
        class="gear-status no_focus_game"
      >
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
import SurveyField from './SurveyField.vue';
import { TouchActionGesture } from './TouchActionGesture';
import { isGameplayInputBlocked } from '@/models/playerSelf/ControllerJoystick';
import { jets, gearId, equipment } from '@/models/inventory/Equipment';
import { defineComponent, computed, ref, onBeforeUnmount } from 'vue';
import InventoryItem from './InventoryItem.vue';
import ItemTooltip from './ItemTooltip.vue';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { usePlayerStore } from '@/stores/playerStore';
import type { InventoryItemWithPosition } from '@/stores/inventoryStore';

export default defineComponent({
  name: 'GameHotbar',

  components: {
    SurveyField,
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
    const touchActions = new TouchActionGesture();
    onBeforeUnmount(() => touchActions.dispose());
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

    const slotToken = (index: number) =>
      JSON.stringify([index, getItemAtPosition('hotbar', index)?.stackId]);
    const selectGameplaySlot = (index: number, event: MouseEvent) => {
      if (!isGameplayInputBlocked()) void selectSlot(index, event);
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
      touchActions,
      slotToken,
      selectGameplaySlot,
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
.hotbar-container.inventory-mode {
  display: grid;
  grid-template-columns: repeat(10, minmax(0, 1fr));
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
    grid-template-columns: repeat(10, minmax(0, 1fr));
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
@media (pointer: coarse) {
  .gear-status {
    bottom: calc(112px + env(safe-area-inset-bottom));
  }
}
/* Inventory keeps every drop target. In play, leave the viewport clear until a tool is equipped. */
@media (pointer: coarse) {
  .hotbar-container:not(.inventory-mode) {
    /* Reserve the XP control's full 44 px touch area, not just its 6 px track. */
    bottom: calc(52px + env(safe-area-inset-bottom));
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
@media (pointer: coarse) and (orientation: landscape) and (max-height: 540px) {
  .hotbar-container:not(.inventory-mode) {
    max-width: calc(100% - 304px);
  }
}
.hands-slot {
  flex: none;
  position: relative;
  color: #bfe7ec;
  font: 20px system-ui;
  cursor: pointer;
}
.hands-slot small {
  position: absolute;
  bottom: 2px;
  left: 5px;
  font-size: 11px;
}
@media (pointer: coarse) {
  .hotbar-container:not(.inventory-mode):not(:has(.inventory-item)) {
    display: flex;
  }
}
</style>

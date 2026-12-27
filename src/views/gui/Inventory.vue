<template>
  <div class="inventory-panel no_focus_game" v-if="isOpen">
    <div class="inventory-header">
      <span class="identity">Terr-A / Equipment</span>
      <h2>Inventory</h2>
      <span class="capacity"
        >{{ inventory.inventoryItemCount }} / {{ inventory.maxInventorySize }}</span
      >
      <button aria-label="Close inventory" class="close-btn" @click="closeInventory">
        <WorldBuildIcon name="cancel" />
      </button>
    </div>

    <div class="layout">
      <aside class="fittings">
        <EquipmentPreview />
        <div class="slots">
          <div class="fitting" v-for="slot in slots" :key="slot">
            <img v-if="inventory.loadout[slot]" :src="inventory.loadout[slot]?.iconPath" alt="" />
            <span
              ><small>{{ slot }}</small
              >{{ inventory.loadout[slot]?.name || 'Empty' }}</span
            >
            <button
              v-if="inventory.loadout[slot]"
              :aria-label="'Unequip ' + inventory.loadout[slot]?.name"
              @click="unequip(slot)"
            >
              <WorldBuildIcon name="collect" />
            </button>
          </div>
        </div>
      </aside>
      <div class="pack">
        <div class="inventory-content">
          <nav v-if="pages > 1" class="pages" aria-label="Inventory pages">
            <button v-for="p in pages" :key="p" :aria-pressed="p === page" @click="page = p">
              <WorldBuildIcon name="cargo" />
              Bay {{ p }}
            </button>
          </nav>
          <div class="inventory-grid">
            <div
              v-for="index in indices"
              :key="'inv-' + (index - 1)"
              class="inventory-slot"
              :class="{
                worn: getItemAtPosition('inventory', index - 1)?.equipped,
                'selected-slot':
                  selectedItem &&
                  getItemAtPosition('inventory', index - 1)?.stackId === selectedItem.stackId,
                'placeable-slot': Boolean(
                  getItemAtPosition('inventory', index - 1)?.placeableBlueprintId
                ),
              }"
              @dragover.prevent
              @drop.stop="(e: any) => onDrop(e, index - 1)"
              @click.stop="
                (e: any) => onInventorySlotClick(getItemAtPosition('inventory', index - 1), e)
              "
            >
              <template v-if="getItemAtPosition('inventory', index - 1)">
                <InventoryItem
                  :item="getItemAtPosition('inventory', index - 1)!"
                  :slot-id="'inv-' + (index - 1)"
                  :removable="false"
                  @hover="onItemHover"
                  @hover-end="onItemHoverEnd"
                  @dragstart="onDragStart"
                  @dragend="onDragEnd"
                />
              </template>
            </div>
          </div>

          <div class="gear-action" v-if="selectedGear && selectedItem">
            <span
              ><strong>{{ selectedGear.name }}</strong
              >{{ selectedGear.description }}</span
            >
            <button @click="toggleGear">
              <WorldBuildIcon :name="selectedItem.equipped ? 'collect' : 'check'" />
              {{
                selectedItem.equipped ? 'Unequip' : selectedGear.slot === 'hand' ? 'Wield' : 'Equip'
              }}
            </button>
          </div>
          <p class="hint" v-else-if="!selectedItem?.placeableBlueprintId">
            Select gear to equip it. Craft tools and upgrades at a Replicator.
          </p>
          <p v-if="gearError" role="alert">{{ gearError }}</p>
          <!-- Placeable item action bar -->
          <div
            v-if="selectedItem && selectedItem.placeableBlueprintId"
            class="inventory-place-bar"
            data-testid="inventory-place-bar"
          >
            <div class="place-bar-icon-wrap">
              <img :src="selectedItem.iconPath" :alt="selectedItem.name" class="place-bar-icon" />
            </div>
            <div class="place-bar-info">
              <div class="place-bar-title">
                <span class="place-bar-name">{{ selectedItem.name }}</span>
                <span class="place-bar-badge">Placeable Structure Kit</span>
              </div>
              <p class="place-bar-desc">{{ selectedItemDescription }}</p>
            </div>
            <button
              type="button"
              class="place-bar-btn"
              data-testid="inventory-build-place-btn"
              @click="placeSelectedItem"
            >
              <WorldBuildIcon name="place" />
              Build / Place
            </button>
          </div>
        </div>

        <!-- Using the Hotbar component for hotbar slots -->
        <div class="inventory-hotbar-container">
          <Hotbar class="inventory-hotbar" :inInventory="true" />
        </div>

        <div class="inventory-instructions">
          <p>Drag items between inventory slots and hotbar</p>
          <p>Press 1-9 keys to select hotbar slots</p>
          <p>Press I or ESC to close inventory</p>
        </div>
      </div>
    </div>
    <ItemTooltip
      :item="hoveredItem"
      :show="!!hoveredItem"
      :target-rect="tooltipTarget"
      :is-hotbar-item="false"
    />
  </div>
</template>

<script lang="ts">
import WorldBuildIcon from './WorldBuildIcon.vue';
import { defineComponent, computed, ref, onMounted, onBeforeUnmount } from 'vue';
import { useAppStore } from '@/stores/appStore';
import type { InventoryItemWithPosition } from '@/stores/inventoryStore';
import { equipment, gearId, type EquipmentSlot } from '@/models/inventory/Equipment';
import EquipmentPreview from './EquipmentPreview.vue';
import Hotbar from './Hotbar.vue';
import InventoryItem from './InventoryItem.vue';
import ItemTooltip from './ItemTooltip.vue';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useBuildingStore } from '@/stores/buildingStore';

export default defineComponent({
  name: 'InventoryPanel',

  components: {
    WorldBuildIcon,
    EquipmentPreview,
    Hotbar,
    InventoryItem,
    ItemTooltip,
  },

  setup() {
    const inventoryStore = useInventoryStore();
    const playerStore = usePlayerStore();
    const buildingStore = useBuildingStore();
    const playerId = computed(() => playerStore.currentPlayerId || 'default');
    const isOpen = computed(() => inventoryStore.isOpen);
    const isDragging = ref(false);
    const selectedStackId = ref<string | null>(null);

    const selectedItem = computed<InventoryItemWithPosition | null>(() => {
      if (!selectedStackId.value) return null;
      return inventoryStore.getItemByStackId(selectedStackId.value) ?? null;
    });

    const page = ref(1);
    const pages = computed(() =>
      Math.min(
        Math.ceil(inventoryStore.maxInventorySize / 27),
        Math.max(
          1,
          ...inventoryStore.inventoryItems.map((i) => Math.floor(i.position.index / 27) + 1)
        )
      )
    );
    const indices = computed(() =>
      Array.from({ length: 27 }, (_, i) => (Math.min(page.value, pages.value) - 1) * 27 + i + 1)
    );
    const slots: EquipmentSlot[] = ['hand', 'back', 'armor'];
    const selectedGear = computed(() => {
      const id = gearId(selectedItem.value?.id);
      return id ? equipment[id] : null;
    });
    const gearError = ref('');
    const changeGear = async (stackId: string, remove: boolean) => {
      gearError.value = '';
      if (!(await inventoryStore.equipItem(playerId.value, stackId, remove))) {
        gearError.value = 'Could not change gear. Check free inventory space and browser storage.';
      } else if (inventoryStore.loadout.hand?.stackId === stackId) selectedStackId.value = null;
    };
    const toggleGear = () =>
      selectedItem.value && changeGear(selectedItem.value.stackId, !!selectedItem.value.equipped);
    const unequip = (slot: EquipmentSlot) => {
      const item = inventoryStore.loadout[slot];
      if (item) void changeGear(item.stackId, true);
    };
    const selectedItemDescription = computed<string>(() => {
      const item = selectedItem.value;
      if (!item) return '';
      const itemClass = inventoryStore.getItemClass(item);
      if (itemClass) {
        return itemClass.getDescription();
      }
      if (item.placeableBlueprintId) {
        const bp = buildingStore.availableBlueprints.find(
          (b) => b.id === item.placeableBlueprintId
        );
        if (bp) return bp.description;
      }
      return `Ready to deploy ${item.name}.`;
    });

    const getItemAtPosition = (type: 'inventory' | 'hotbar', index: number) => {
      return inventoryStore.getItemAtPosition(type, index);
    };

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

    // Handle dropping items
    const onDrop = async (event: DragEvent & Record<string, never>, index: number) => {
      event.preventDefault();
      if (!event.dataTransfer || !playerId.value) return;

      const stackId = event.dataTransfer.getData('stackId');
      if (!stackId) {
        console.warn('No stackId found in drag data');
        return;
      }

      try {
        await inventoryStore.moveItem(playerId.value, stackId, {
          type: 'inventory',
          index: index,
        });
      } catch (error) {
        console.error('Error moving item:', error);
        if (playerId.value) {
          await inventoryStore.forceRefreshInventory(playerId.value);
        }
      }
    };

    // Handle clicking items
    const onInventorySlotClick = async (
      item: InventoryItemWithPosition | undefined,
      event: MouseEvent & Record<string, never>
    ) => {
      if (!item || !playerId.value) {
        selectedStackId.value = null;
        return;
      }

      // Handle shift-click for stack splitting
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

      // Track selected slot item
      selectedStackId.value = item.stackId;

      // Placeable kits are deployed via the Build / Place action bar instead of immediate use
      gearError.value = '';
      if (item.placeableBlueprintId || gearId(item.id)) {
        return;
      }

      // Regular item use
      await inventoryStore.useItem(playerId.value, item.stackId);
    };

    const placeSelectedItem = () => {
      const item = selectedItem.value;
      if (!item || !item.placeableBlueprintId) return;

      const started = buildingStore.startPlacementFromInventory(
        item.stackId,
        item.placeableBlueprintId
      );
      if (started) {
        selectedStackId.value = null;
        hoveredItem.value = null;
        tooltipTarget.value = null;
        try {
          const canvas = document.getElementById('canvas');
          if (canvas && canvas.requestPointerLock && !useAppStore().isMobile) {
            void canvas
              .requestPointerLock()
              ?.catch((error) => console.warn('Pointer lock unavailable:', error));
          }
        } catch (error) {
          console.warn('Pointer lock request failed:', error);
        }
      }
    };

    // Add keyboard event handling
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        isOpen.value &&
        (event.code === 'Escape' || event.code === 'KeyI' || event.code === 'Tab')
      ) {
        console.log('Closing inventory via key press');
        closeInventory();
        event.preventDefault();
        event.stopImmediatePropagation();
        return false;
      }
    };

    // Add and remove event listeners
    onMounted(async () => {
      window.addEventListener('keydown', handleKeyDown, true);

      // Initialize inventory when component mounts
      if (playerId.value) {
        await inventoryStore.initializeInventory(playerId.value);
      }
    });

    onBeforeUnmount(() => {
      window.removeEventListener('keydown', handleKeyDown, true);
    });

    const closeInventory = () => {
      onItemHoverEnd();
      gearError.value = '';
      selectedStackId.value = null;
      // re-capture the cursor
      try {
        const canvas = document.getElementById('canvas');
        if (canvas && canvas.requestPointerLock && !useAppStore().isMobile) {
          void canvas
            .requestPointerLock()
            ?.catch((error) => console.warn('Pointer lock unavailable:', error));
        }
      } catch (error) {
        console.warn('Pointer lock request failed:', error);
      }

      // Use Pinia action instead of Vuex mutation
      inventoryStore.toggleInventory();
    };

    const useItem = async (item: InventoryItemWithPosition & { stackId?: string }) => {
      if (item?.stackId && playerId.value) {
        // Use the useItem action from the store
        await inventoryStore.useItem(playerId.value, item.stackId);
      }
    };

    return {
      inventory: inventoryStore,
      page,
      pages,
      indices,
      slots,
      unequip,
      gearError,
      toggleGear,
      selectedGear,
      isOpen,
      getItemAtPosition,
      closeInventory,
      useItem,
      onDrop,
      onInventorySlotClick,
      selectedItem,
      selectedItemDescription,
      placeSelectedItem,
      hoveredItem,
      tooltipTarget,
      onItemHover,
      onItemHoverEnd,
      isDragging,
      onDragStart,
      onDragEnd,
    };
  },
});
</script>

<style scoped>
.inventory-panel {
  font-family: system-ui, sans-serif;
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: min(920px, 95vw);
  box-sizing: border-box;
  max-height: 94dvh;
  overflow: auto;
  padding: 20px 24px;
  background: linear-gradient(130deg, #102d40f7, #081622f7);
  color: #e4f3fb;
  border: 1px solid #8cd5ee55;
  border-radius: 16px;
  box-shadow: 0 22px 72px #03162388;
  backdrop-filter: blur(14px);
  z-index: 1000;
  user-select: none;
  letter-spacing: normal;
  text-transform: none;
}
.inventory-header,
.layout {
  display: grid;
  grid-template-columns: 26% minmax(0, 1fr);
  gap: 22px;
}
.inventory-header {
  grid-template-columns: 26% 1fr auto auto;
  align-items: center;
  border-bottom: 1px solid #699fb94a;
  margin-bottom: 14px;
  padding-bottom: 12px;
}
.inventory-header h2 {
  margin: 0;
  font-size: 22px;
}
.identity,
.capacity,
.fitting small {
  color: #90c9da;
  font-size: 12px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 1.5px;
}
.fittings {
  border-radius: 12px;
  background: radial-gradient(ellipse at 50% 28%, #305872, #0c2335 66%);
  border: 1px solid #78cbe536;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}
.fittings canvas {
  width: 100%;
  height: 245px;
  object-fit: contain;
  cursor: ew-resize;
  filter: drop-shadow(0 8px 8px #01152288);
}
.slots {
  padding: 10px;
  display: grid;
  gap: 6px;
}
.fitting {
  display: flex;
  gap: 9px;
  align-items: center;
  min-height: 48px;
  background: #05142195;
  border-radius: 7px;
  font-size: 14px;
  padding: 0 8px;
}
.fitting small {
  font-size: 10px;
  display: block;
  margin-bottom: 2px;
}
.fitting img {
  width: 34px;
  height: 34px;
  border-radius: 6px;
}
.fitting button,
.close-btn {
  background: none;
  border: none;
  color: #c9ecf5;
  font-size: 24px;
  cursor: pointer;
  margin-left: auto;
  min-width: 33px;
  min-height: 34px;
}
.fitting button:hover,
.close-btn:hover {
  color: #fa9779;
}
.inventory-grid {
  display: grid;
  grid-template-columns: repeat(9, minmax(0, 1fr));
  gap: 6px;
}
.inventory-slot {
  box-sizing: border-box;
  border-radius: 7px;
  aspect-ratio: 1;
  min-width: 0;
  cursor: pointer;
  background: #86bdea0e;
  border: 1px solid #87bfdf40;
}
.inventory-slot:hover {
  background: #77c8e535;
}
.inventory-slot.worn {
  border-color: #79ebbf;
  box-shadow: inset 0 -3px #79ebbf;
}
.pages {
  display: flex;
  gap: 6px;
  margin-bottom: 10px;
}
.pages button,
.gear-action button {
  padding: 9px 13px;
  background: #20415a;
  border: none;
  color: #cfe6f4;
  border-radius: 7px;
  cursor: pointer;
  font-weight: 600;
}
.pages button[aria-pressed='true'],
.gear-action button {
  background: #88e4ee;
  color: #092432;
}
.gear-action,
.hint {
  margin: 12px 0;
  font-size: 13px;
  line-height: 1.4;
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  min-height: 52px;
  color: #aed1de;
}
.gear-action strong {
  display: block;
  color: #f5fdff;
  font-size: 15px;
}
.inventory-slot.placeable-slot {
  border-color: rgba(34, 229, 255, 0.55);
  box-shadow: inset 0 0 8px rgba(34, 229, 255, 0.16);
}

.inventory-slot.selected-slot {
  border-color: #22e5ff;
  background-color: rgba(34, 229, 255, 0.18);
  box-shadow: 0 0 10px rgba(34, 229, 255, 0.45);
}

.inventory-place-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 16px;
  margin-bottom: 16px;
  border-radius: 8px;
  background: linear-gradient(135deg, rgba(16, 36, 52, 0.92), rgba(20, 28, 40, 0.92));
  border: 1px solid rgba(34, 229, 255, 0.45);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
}

.place-bar-info {
  flex: 1;
  min-width: 0;
}

.place-bar-title {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 4px;
}

.place-bar-name {
  font-size: 15px;
  font-weight: 700;
  color: #f1f5f9;
}

.place-bar-icon-wrap {
  flex-shrink: 0;
  width: 44px;
  height: 44px;
  border-radius: 7px;
  background: #000000;
  border: 1px solid rgba(34, 229, 255, 0.45);
  overflow: hidden;
}

.place-bar-icon {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.place-bar-badge {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(34, 229, 255, 0.16);
  color: #67e8f9;
  border: 1px solid rgba(34, 229, 255, 0.35);
}

.place-bar-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.4;
  color: rgba(226, 232, 240, 0.85);
}

.place-bar-btn {
  flex-shrink: 0;
  padding: 9px 18px;
  border: 1px solid rgba(103, 232, 249, 0.8);
  border-radius: 6px;
  background: linear-gradient(135deg, #0ea5e9, #06b6d4);
  color: #06131f;
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0.03em;
  cursor: pointer;
  transition:
    transform 0.15s ease,
    box-shadow 0.15s ease,
    filter 0.15s ease;
}

.place-bar-btn:hover {
  transform: translateY(-1px);
  filter: brightness(1.08);
  box-shadow: 0 4px 12px rgba(34, 229, 255, 0.35);
}

.place-bar-btn:active {
  transform: translateY(0);
}

.inventory-hotbar-container {
  padding-top: 15px;
  border-top: 1px solid rgba(255, 255, 255, 0.3);
  margin-bottom: 15px;
}

.inventory-hotbar {
  /* Style overrides for hotbar when displayed in inventory */
  position: static !important;
  transform: none !important;
  background-color: transparent !important;
  box-shadow: none !important;
  padding: 0 !important;
}

.inventory-instructions {
  text-align: center;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.6);
  margin-top: 10px;
}

.inventory-instructions p {
  margin: 5px 0;
}
@media (max-width: 800px), (max-height: 540px) {
  .inventory-panel {
    padding: 12px;
    max-height: calc(100dvh - 24px - env(safe-area-inset-top) - env(safe-area-inset-bottom));
  }
  .inventory-header {
    grid-template-columns: 1fr auto auto;
    margin-bottom: 8px;
    padding-bottom: 6px;
  }
  .identity,
  .inventory-instructions {
    display: none;
  }
  .layout {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .fittings {
    flex-direction: row;
    align-items: center;
  }
  .fittings canvas {
    width: 36%;
    height: 158px;
  }
  .slots {
    flex: 1;
    gap: 4px;
    padding: 6px;
  }
  .fitting {
    min-height: 44px;
    font-size: 13px;
  }
  .fitting button,
  .close-btn,
  .gear-action button,
  .place-bar-btn {
    min-height: 44px;
  }
  .inventory-grid {
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 4px;
  }
  .inventory-hotbar-container {
    margin: 0;
    padding-top: 10px;
  }
  .inventory-place-bar,
  .place-bar-title {
    flex-wrap: wrap;
    gap: 8px;
  }
}
@media (max-height: 540px) and (min-width: 600px) {
  .layout {
    display: grid;
    grid-template-columns: 30% minmax(0, 1fr);
  }
  .fittings {
    flex-direction: column;
  }
  .fittings canvas {
    height: 130px;
    width: 100%;
  }
  .slots {
    width: 95%;
  }
  .inventory-grid {
    grid-template-columns: repeat(9, minmax(0, 1fr));
  }
}
</style>

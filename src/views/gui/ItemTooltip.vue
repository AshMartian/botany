<template>
  <Teleport to="body">
    <div
      class="item-tooltip"
      role="tooltip"
      :aria-hidden="!show"
      ref="panel"
      :class="[rarity?.toLowerCase(), show ? 'visible' : 'hidden']"
      :style="position"
    >
      <div v-if="item || entry" class="tooltip-container">
        <div class="tooltip-header">
          <span class="tooltip-title">{{ entry?.name ?? item?.name }}</span>
        </div>

        <div v-if="description" class="tooltip-description">{{ description }}</div>

        <div v-if="!entry && item?.stackable" class="tooltip-stack-info">
          Stack: {{ item.quantity }}/{{ item.maxStackSize }}
        </div>

        <div v-if="entry" class="context">{{ entry.description }}</div>
        <div v-else-if="item" class="tooltip-actions">
          <div v-if="item.stackable && item.quantity > 1" class="item-action">
            <kbd>Shift+Click</kbd> to split
          </div>
          <div class="item-action"><kbd>Drag</kbd> to move</div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script lang="ts">
import { defineComponent, computed, ref, watchPostEffect, type PropType } from 'vue';
import { IInventoryItem } from '@/models/inventory/InventoryItem';
import { useInventoryStore } from '@/stores/inventoryStore';

export default defineComponent({
  name: 'ItemTooltip',

  props: {
    entry: Object as PropType<{ name: string; id: string; quantity: number; description?: string }>,
    item: {
      type: Object as () => IInventoryItem | null,
      default: null,
    },
    show: {
      type: Boolean,
      default: false,
    },
    targetRect: {
      type: Object as () => DOMRect | null,
      default: null,
    },
    isHotbarItem: {
      type: Boolean,
      default: false,
    },
  },

  setup(props) {
    const inventoryStore = useInventoryStore();
    const panel = ref<HTMLElement>();
    const position = ref({});
    watchPostEffect(() => {
      const rect = props.targetRect;
      if (!rect || !props.show || !panel.value) return;
      const { offsetWidth: width, offsetHeight: height } = panel.value;
      const left = props.isHotbarItem
        ? rect.left + (rect.width - width) / 2
        : rect.right + width + 18 <= window.innerWidth
          ? rect.right + 10
          : rect.left - width - 10;
      const top =
        props.isHotbarItem || left < 8
          ? rect.top >= height + 18
            ? rect.top - height - 10
            : rect.bottom + 10
          : rect.top + (rect.height - height) / 2;
      position.value = {
        left: Math.max(8, Math.min(left, window.innerWidth - width - 8)) + 'px',
        top: Math.max(8, Math.min(top, window.innerHeight - height - 8)) + 'px',
      };
    });
    const itemClass = computed(() =>
      props.item
        ? inventoryStore.getItemClass(props.item)
        : props.entry
          ? inventoryStore.createItemClassFromId(props.entry.id, props.entry.quantity)
          : null
    );
    const rarity = computed(() => {
      const item = itemClass.value;
      return item && 'getRarity' in item && typeof item.getRarity === 'function'
        ? item.getRarity()
        : 'Common';
    });
    const description = computed(() => {
      const g = props.item?.lineage;
      const text = itemClass.value?.getDescription();
      return g
        ? `${text} Generation ${g.generation} · ${g.lobes} lobes · ${Math.round(g.vigor * 100)}% vigor`
        : text;
    });

    return {
      panel,
      position,
      rarity,
      description,
    };
  },
});
</script>

<style scoped>
.item-tooltip {
  position: fixed;
  width: min(220px, calc(100vw - 16px));
  max-height: calc(100dvh - 16px);
  box-sizing: border-box;
  overflow-wrap: anywhere;
  text-transform: none;
  letter-spacing: normal;
  font: 13px system-ui;
  background-color: #0a1d2df7;
  color: white;
  border-radius: 6px;
  padding: 10px;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.5);
  z-index: 9999;
  pointer-events: none;
  backdrop-filter: blur(10px);
  border: 1px solid rgba(255, 255, 255, 0.1);
  transition: opacity 0.1s ease-out;
  opacity: 0;
}

.item-tooltip.visible {
  opacity: 1;
  visibility: visible;
}

.context {
  color: #9fe9f5;
  font-weight: 600;
}
.tooltip-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 5px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.2);
  padding-bottom: 5px;
}

.tooltip-title {
  font-weight: 800;
  font-size: 16px;
}

.item-tooltip.common {
  border-color: #edf9ff;
  .tooltip-title {
    color: #edf9ff;
  }
}

.item-tooltip.uncommon {
  border-color: #2dc50e;
  .tooltip-title {
    color: #2dc50e;
  }
}

.item-tooltip.rare {
  border-color: #0070dd;
  .tooltip-title {
    color: #0070dd;
  }
}

.item-tooltip.epic {
  border-color: #a335ee;
  .tooltip-title {
    color: #a335ee;
  }
}

.item-tooltip.legendary {
  border-color: #ff8000;
  .tooltip-title {
    color: #ff8000;
  }
}

.tooltip-description {
  font-size: 12px;
  line-height: 1.4;
  margin-bottom: 8px;
  color: #cccccc;
}

.tooltip-stack-info {
  font-size: 11px;
  color: #aaaaaa;
  margin-bottom: 5px;
}

.tooltip-actions {
  margin-top: 8px;
  border-top: 1px solid rgba(255, 255, 255, 0.2);
  padding-top: 5px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.item-action {
  font-size: 11px;
  margin-bottom: 3px;
  color: #aaaaaa;
}

kbd {
  background-color: #333;
  border-radius: 3px;
  border: 1px solid #666;
  box-shadow: 0 1px 1px rgba(0, 0, 0, 0.2);
  font-size: 10px;
  padding: 1px 4px;
  margin-right: 3px;
}
</style>

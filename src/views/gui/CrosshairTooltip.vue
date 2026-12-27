`
<template>
  <MachineGlance v-if="!placement && glance.card" />
  <div
    class="crosshair-tooltip"
    :class="{ working: working && !placement, placement }"
    :role="placement ? 'status' : undefined"
    :aria-label="placement ? 'Placement controls' : undefined"
    v-else-if="interactions.length > 0"
  >
    <div class="tooltip-content" v-for="(interaction, index) in interactions" :key="index">
      <span class="key">{{ interaction.key }}</span>
      <span class="text">{{ interaction.text }}</span>
    </div>
  </div>
</template>

<script lang="ts">
import MachineGlance from './MachineGlance.vue';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { defineComponent, computed } from 'vue';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useBuildingStore } from '@/stores/buildingStore';

export default defineComponent({
  name: 'CrosshairTooltip',
  components: { MachineGlance },
  props: { placement: { type: Boolean, default: false } },

  setup() {
    const store = usePlayerStore(),
      buildings = useBuildingStore(),
      materials = useMaterialStore();

    return {
      glance: useMachineGlanceStore(),
      working: computed(() =>
        ['pickaxe', 'shovel'].includes(useInventoryStore().loadout.hand?.id ?? '')
      ),
      interactions: computed(() => {
        if (!buildings.isPlacing || buildings.canPlace) return store.interactions;
        const blueprint = buildings.availableBlueprints.find(
          (b) => b.id === buildings.selectedBlueprintId
        );
        const baseRegolith = buildings.placingFromInventoryStackId
          ? 0
          : blueprint
            ? (buildings.configuredBlueprint(blueprint).resourceCost.Regolith ?? 0)
            : 0;
        const fill = buildings.earthworksPreview.regolithNeeded;
        const fillUnaffordable = fill > 0 && materials.count('Regolith') < baseRegolith + fill;
        return store.interactions.map((interaction) => {
          if (interaction.key.toUpperCase() !== 'F') return interaction;
          // Safety/route causes take precedence over the handler's generic fill hint.
          const quantitativeFill = /Regolith.*Fill/i.test(interaction.text);
          if (!buildings.placementError && quantitativeFill && fillUnaffordable) return interaction;
          return { ...interaction, text: '(Cannot Place)' };
        });
      }),
    };
  },
});
</script>

<style lang="scss" scoped>
.crosshair-tooltip {
  position: fixed;
  left: 50%;
  top: 50%;
  width: max-content;
  max-width: min(calc(100vw - 32px), 360px);
  box-sizing: border-box;
  transform: translate(-50%, 30px);
  background: rgba(0, 0, 0, 0.75);
  padding: 8px 12px;
  border-radius: 4px;
  color: white;
  font:
    500 14px/1.35 system-ui,
    sans-serif;
  letter-spacing: normal;
  text-transform: none;
  pointer-events: none;
  z-index: 1000;
  box-shadow: 0 0 10px rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(10px) saturate(180%);
  transition: opacity 0.3s ease;

  &.placement {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px 12px;
    max-width: min(calc(100vw - 24px), 720px);
    .tooltip-content {
      margin-bottom: 0;
    }
  }
  &.working {
    right: auto;
    left: 50%;
    width: max-content;
    max-width: min(85vw, 300px);
    transform: translate(-50%, calc(-100% - min(19vh, 155px)));
    background: #081d2be8;
    letter-spacing: normal;
    text-transform: none;
    font: 500 14px system-ui;
    border-radius: 8px;
    .key {
      font: 600 13px system-ui;
      color: #a7f8ed;
    }
  }
  .tooltip-content {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    align-items: center;
    gap: 8px;
    margin-bottom: 4px;

    &:last-child {
      margin-bottom: 0;
    }

    .key {
      background: rgba(255, 255, 255, 0.2);
      padding: 2px 8px;
      border-radius: 3px;
      font-size: 18px;
      text-align: center;
      letter-spacing: normal;
    }

    .text {
      font-size: 14px;
      min-width: 0;
      white-space: normal;
      overflow-wrap: break-word;
      word-break: normal;
    }
  }
}
</style>
`

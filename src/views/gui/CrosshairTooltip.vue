<template>
  <MachineGlance v-if="!placement && glance.card" />
  <div
    v-if="interactions.length && (app.isMobile ? !blocked : placement || !glance.card)"
    class="crosshair-tooltip"
    :class="{
      side: app.isMobile,
      docked,
      supplies: interactions.some((a) => a.delivery?.length),
      working: working && !placement,
      placement,
    }"
    :role="placement ? 'status' : 'group'"
    :aria-label="placement ? 'Placement controls' : 'Target actions'"
  >
    <template v-for="action in interactions" :key="(action.targetId || '') + ':' + action.key">
      <WorksiteMaterials
        v-if="action.delivery?.length"
        :rows="action.delivery"
        :site-id="action.targetId"
        pack-only
      />
      <component
        :is="app.isMobile ? 'button' : 'div'"
        class="tooltip-content"
        :class="{ 'touch-interact': app.isMobile, unavailable: action.disabled }"
        :type="app.isMobile ? 'button' : undefined"
        :disabled="action.disabled"
        :aria-label="action.text"
        :aria-description="action.detail"
        :aria-keyshortcuts="shortcut(action.key) || undefined"
        @mousedown.prevent
        @pointerdown="touchActions.start($event, actionToken(action))"
        @pointermove="touchActions.move($event)"
        @pointerup="touchActions.end($event, actionToken(action), () => useAction(action))"
        @pointercancel="touchActions.cancel($event)"
        @lostpointercapture="touchActions.cancel($event)"
        @click="touchActions.click($event, () => useAction(action))"
      >
        <WorldBuildIcon :name="action.icon || 'info'" />
        <span class="copy">
          <span class="text">{{ action.text }}</span>
          <small v-if="action.detail">{{ action.detail }}</small>
        </span>
        <kbd class="key" v-if="shortcut(action.key)">{{ shortcut(action.key) }}</kbd>
      </component>
    </template>
  </div>
</template>

<script lang="ts">
import MachineGlance from './MachineGlance.vue';
import WorksiteMaterials from './WorksiteMaterials.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import { useAppStore } from '@/stores/appStore';
import { commands, useMachineControlsStore } from '@/stores/machineControlsStore';
import { isGameplayInputBlocked } from '@/models/playerSelf/ControllerJoystick';
import { crosshairService } from '@/services/CrosshairService';
import type { PlayerState } from '@/stores/playerStore';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { TouchActionGesture } from './TouchActionGesture';
import { defineComponent, computed, onBeforeUnmount } from 'vue';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useBuildingStore } from '@/stores/buildingStore';

export default defineComponent({
  name: 'CrosshairTooltip',
  components: { MachineGlance, WorldBuildIcon, WorksiteMaterials },
  props: {
    placement: { type: Boolean, default: false },
    docked: { type: Boolean, default: false },
  },

  setup() {
    const app = useAppStore(),
      glance = useMachineGlanceStore(),
      controls = useMachineControlsStore();
    const store = usePlayerStore(),
      buildings = useBuildingStore(),
      materials = useMaterialStore();

    const interactions = computed(() => {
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
    });
    const touchActions = new TouchActionGesture();
    onBeforeUnmount(() => touchActions.dispose());
    const actionToken = (action: PlayerState['interactions'][number]) =>
      JSON.stringify([action.key, action.targetId, action.text, !!action.disabled]);

    return {
      app,
      glance,
      interactions,
      touchActions,
      actionToken,
      blocked: computed(isGameplayInputBlocked),
      shortcut(key: string) {
        if (app.isMobile && !app.keyboardDetected) return '';
        const command = commands.find((id) => id === key);
        return glance.card && command ? controls.bindings.key[command] : key;
      },
      useAction(action: PlayerState['interactions'][number]) {
        if (
          app.isMobile &&
          !isGameplayInputBlocked() &&
          !action.disabled &&
          interactions.value.some((current) => actionToken(current) === actionToken(action))
        )
          crosshairService.interact(action.key);
      },
      working: computed(() =>
        ['pickaxe', 'shovel'].includes(useInventoryStore().loadout.hand?.id ?? '')
      ),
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
  background: rgba(7, 25, 39, 0.64);
  border: 1px solid #c4efff47;
  padding: 6px 11px 6px 7px;
  border-radius: 11px;
  color: #f5fbff;
  font:
    500 14px/1.35 system-ui,
    sans-serif;
  letter-spacing: normal;
  text-transform: none;
  pointer-events: none;
  z-index: 1000;
  box-shadow: 0 3px 12px #02131e29;
  -webkit-backdrop-filter: blur(12px) saturate(125%);
  backdrop-filter: blur(12px) saturate(125%);
  transition: opacity 0.3s ease;

  // The player is slightly right of the reticle in the shoulder camera.
  &:not(.working):not(.placement):not(.side):not(.docked) {
    left: auto;
    right: calc(50% + clamp(52px, 8vw, 122px));
    max-width: min(340px, calc(42vw - 24px - env(safe-area-inset-left)));
    transform: translateY(-50%);
    @media (max-width: 640px) {
      left: 50%;
      right: auto;
      max-width: calc(100vw - 36px);
      transform: translate(-50%, calc(-100% - 10dvh));
    }
  }

  &.placement:not(.side) {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px 12px;
    max-width: min(calc(100vw - 24px), 720px);
    .tooltip-content {
      margin-bottom: 0;
    }
  }
  &.working:not(.side):not(.docked) {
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
    grid-template-columns: max-content minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
    margin-bottom: 4px;

    &:last-child {
      margin-bottom: 0;
    }

    .key {
      background: #acede81f;
      border: 1px solid #a7f8ed52;
      color: #b8fff1;
      min-width: 24px;
      box-sizing: border-box;
      padding: 3px 6px;
      border-radius: 6px;
      font: 650 13px/1.3 system-ui;
      text-align: center;
      letter-spacing: normal;
    }

    .build-icon {
      color: #91e7e4;
      width: 17px;
      height: 17px;
    }
    .copy {
      min-width: 0;
      display: grid;
      gap: 2px;
    }
    small {
      color: #b8d5e4;
      font-size: 11px;
      line-height: 1.25;
    }
    &.unavailable {
      opacity: 0.72;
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
.crosshair-tooltip.supplies {
  width: 296px;
  .delivery-preview {
    margin: 2px 4px 5px;
    border-radius: 7px;
    background: #06121c66;
    padding: 3px;
  }
}
.crosshair-tooltip.side.supplies {
  width: min(242px, 43vw);
  .delivery-preview {
    max-height: min(170px, 32dvh);
    overflow-y: auto;
    pointer-events: auto;
    overscroll-behavior: contain;
    touch-action: pan-y;
  }
  @media (max-width: 600px) {
    width: 49vw;
  }
  @media (max-height: 420px) {
    .delivery-preview {
      max-height: 26dvh;
    }
  }
}
// Independent of the reticle transform and stable when a keyboard user taps a row.
.crosshair-tooltip.side {
  inset: auto max(12px, env(safe-area-inset-right)) calc(144px + env(safe-area-inset-bottom)) auto;
  transform: none;
  max-width: min(264px, 43vw);
  z-index: 103;
  padding: 3px;
  background: #071a2bca;
  box-shadow: 0 4px 16px #020d2040;
  .tooltip-content {
    pointer-events: auto;
    touch-action: none;
    cursor: pointer;
    text-align: left;
    width: 100%;
    min-height: 44px;
    padding: 6px 9px;
    margin: 0;
    border-radius: 8px;
    border: 0;
    background: transparent;
    color: inherit;
    line-height: 1.25;
    text-transform: none;
    letter-spacing: normal;
    font-family: system-ui, sans-serif;
    .text {
      font-size: 13px;
      font-weight: 550;
    }
    &:disabled {
      cursor: default;
    }
    &:enabled:hover,
    &:enabled:focus-visible {
      background: #abfff51a;
    }
    &:enabled:active {
      background: #abfff533;
    }
    & + .tooltip-content {
      box-shadow: 0 -1px #afdee12e;
    }
  }
  @media (max-width: 600px) {
    max-width: min(210px, 49vw);
    .tooltip-content {
      gap: 5px;
      padding: 5px;
    }
    .text {
      font-size: 12px;
    }
  }
  @media (orientation: landscape) and (max-height: 420px) {
    bottom: calc(68px + env(safe-area-inset-bottom));
    right: calc(80px + env(safe-area-inset-right));
    max-width: min(200px, 34vw);
  }
}
</style>

<style scoped>
.crosshair-tooltip.docked,
.crosshair-tooltip.docked.supplies,
.crosshair-tooltip.docked.placement {
  position: static;
  inset: auto;
  transform: none;
  width: 100%;
  max-width: 100%;
  max-height: none;
  pointer-events: auto;
  flex: none;
}
</style>

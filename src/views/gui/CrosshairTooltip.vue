<template>
  <MachineGlance v-if="!placement && glance.card" />
  <div
    v-if="
      (interactions.length || completedOnly) &&
      (app.isMobile ? !blocked : placement || !glance.card)
    "
    class="crosshair-tooltip"
    :class="{
      side: app.isMobile,
      'line-actions': app.isMobile && glance.connection && interactions.length === 2,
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
      <PlacementTurn
        v-if="placement && action.icon === 'rotate' && action.key === 'E'"
        field
        :disabled="!!action.disabled"
        @turn="turnBuilding($event, action)"
      />
      <button
        v-else-if="!placement || action.icon !== 'rotate'"
        class="tooltip-content"
        :data-testid="
          placement && action.disabled && action.key === 'F' ? 'placement-reason' : undefined
        "
        :class="{
          'touch-interact': app.isMobile,
          unavailable: action.disabled,
          'blocked-target':
            action.disabled &&
            !displayAction(action).resourceItemId &&
            (placement || action.icon === 'terrain' || action.icon === 'collect'),
          'resource-action': displayAction(action).resourceItemId,
        }"
        type="button"
        :disabled="action.disabled"
        :aria-busy="action.cooldown?.pending || undefined"
        :aria-label="action.text"
        :aria-description="action.detail"
        :aria-keyshortcuts="action.disabled ? undefined : shortcut(action.key) || undefined"
        @mousedown.prevent
        @contextmenu.prevent
        @pointerdown="holdAction($event, action)"
        @pointermove="touchActions.move($event)"
        @pointerup="touchActions.end($event, actionToken(action), () => useAction(action))"
        @pointercancel="touchActions.cancel($event)"
        @lostpointercapture="touchActions.cancel($event)"
        @click="touchActions.click($event, () => useAction(action))"
        @keydown="holdButtonKey($event, action)"
        @keyup="releaseButtonKey($event)"
        @blur="releaseButtonKeys"
      >
        <ActionFeedback :action="action" />
        <span
          v-if="(!action.disabled && (shortcut(action.key) || padShortcut(action.key))) || feedbackFor(action).remainingMs > 0"
          class="action-status"
        >
          <small
            v-if="feedbackFor(action).remainingMs > 0"
            class="cooldown-countdown"
            aria-hidden="true"
            >{{ cooldownLabel(feedbackFor(action).remainingMs) }}</small
          >
          <InputBindingHint v-else-if="!action.disabled" :keyboard="shortcut(action.key)" :gamepad="padShortcut(action.key)" />
        </span>
        <span class="copy">
          <ActionLabel class="text" :action="displayAction(action)" />
          <small v-if="action.detail">{{ action.detail }}</small>
        </span>
        <WorldBuildIcon
          v-if="!displayAction(action).resourceItemId"
          :name="action.icon || 'info'"
        />
      </button>
    </template>
    <div
      v-if="completedOnly"
      class="tooltip-content resource-action completed-resource-action"
      aria-label="Completed resource action"
    >
      <span class="action-status" aria-hidden="true">✓</span>
      <span class="copy"><ActionLabel class="text" :action="completedOnly" /></span>
    </div>
    <span
      v-if="receiptAnnouncement"
      :key="resourceReceipt.sequence"
      class="completion-announcement"
      role="status"
      >{{ receiptAnnouncement }}</span
    >
  </div>
</template>

<script lang="ts">
import PlacementTurn from './PlacementTurn.vue';
import { activePlacement } from '@/services/BuildingPlacementService';
import MachineGlance from './MachineGlance.vue';
import ActionFeedback from './ActionFeedback.vue';
import InputBindingHint from './InputBindingHint.vue';
import { gamepadUI } from '@/services/GamepadState';
import ActionLabel from './ActionLabel.vue';
import {
  actionCooldown,
  cooldownLabel,
  resourceReceipt,
  resourceFeedbackKey,
} from '@/services/ActionFeedback';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import WorksiteMaterials from './WorksiteMaterials.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import { useAppStore } from '@/stores/appStore';
import { commands, useMachineControlsStore } from '@/stores/machineControlsStore';
import { isGameplayInputBlocked } from '@/models/playerSelf/ControllerJoystick';
import { crosshairService } from '@/services/CrosshairService';
import type { PlayerState } from '@/stores/playerStore';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { TouchActionGesture } from './TouchActionGesture';
import { defineComponent, computed, onBeforeUnmount, getCurrentInstance } from 'vue';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useBuildingStore } from '@/stores/buildingStore';

export default defineComponent({
  name: 'CrosshairTooltip',
  components: {
    PlacementTurn,
    MachineGlance,
    WorldBuildIcon,
    WorksiteMaterials,
    ActionFeedback,
    InputBindingHint,
    ActionLabel,
  },
  props: {
    placement: { type: Boolean, default: false },
    docked: { type: Boolean, default: false },
  },

  setup() {
    const app = useAppStore(),
      glance = useMachineGlanceStore(),
      controls = useMachineControlsStore();
    const store = usePlayerStore(),
      buildings = useBuildingStore();
    const interactions = computed(() => store.interactions);
    const touchActions = new TouchActionGesture();
    const owner = 'action-button:' + getCurrentInstance()?.uid + ':';
    const buttonKeys = new Set<string>();
    function releaseButtonKeys() {
      for (const key of buttonKeys) crosshairService.endHold(owner + key);
      buttonKeys.clear();
    }
    onBeforeUnmount(() => {
      releaseButtonKeys();
      touchActions.dispose();
    });
    const actionToken = (action: PlayerState['interactions'][number]) =>
      JSON.stringify([action.key, action.targetId, action.text, !!action.disabled]);
    const canUseAction = (action: PlayerState['interactions'][number]) =>
      !isGameplayInputBlocked() &&
      !action.disabled &&
      interactions.value.some((current) => actionToken(current) === actionToken(action));
    const matchesReceipt = (action: PlayerState['interactions'][number]) => {
      const receipt = resourceReceipt.action;
      return (
        !!receipt &&
        resourceFeedbackKey(action, receipt.resourceItemId) === resourceFeedbackKey(receipt)
      );
    };
    const displayAction = (action: PlayerState['interactions'][number]) => {
      if (matchesReceipt(action) && resourceReceipt.action)
        return {
          ...action,
          resourceItemId: resourceReceipt.action.resourceItemId,
          resourceDelta: resourceReceipt.action.resourceDelta,
        };
      if (app.isMobile && glance.connection && action.text.endsWith(' line'))
        return { ...action, displayText: action.text.slice(0, -5) };
      if (
        app.isMobile &&
        glance.card &&
        !glance.connection &&
        !glance.worldTarget &&
        action.key === 'F'
      )
        return { ...action, displayText: 'Console' };
      return action;
    };
    const completedOnly = computed(() => {
      const receipt = resourceReceipt.action;
      if (
        !receipt ||
        isGameplayInputBlocked() ||
        buildings.isPlacing ||
        interactions.value.some(matchesReceipt)
      )
        return null;
      return {
        ...receipt,
        resourceIntent: receipt.resourceIntent ?? receipt.displayText ?? receipt.text,
        displayText: (receipt.resourceDelta ?? 0) > 0 ? 'Gained' : 'Spent',
        text: `${(receipt.resourceDelta ?? 0) > 0 ? 'Gained' : 'Consumed'} ${Math.abs(receipt.resourceDelta ?? 0)} ${getItemDisplayName(receipt.resourceItemId ?? '')}`,
      };
    });

    return {
      app,
      glance,
      interactions,
      touchActions,
      actionToken,
      feedbackFor: actionCooldown,
      displayAction,
      cooldownLabel,
      resourceReceipt,
      completedOnly,
      receiptAnnouncement: computed(() => {
        const receipt = resourceReceipt.action;
        return receipt?.resourceDelta
          ? `${receipt.resourceDelta > 0 ? 'Gained' : 'Consumed'} ${Math.abs(receipt.resourceDelta)} ${getItemDisplayName(receipt.resourceItemId ?? '')}`
          : '';
      }),
      holdAction(event: PointerEvent, action: PlayerState['interactions'][number]) {
        if (!canUseAction(action)) return;
        const id = owner + event.pointerId;
        touchActions.hold(
          event,
          actionToken(action),
          () => crosshairService.beginHold(id, action.key),
          () => crosshairService.endHold(id)
        );
      },
      holdButtonKey(event: KeyboardEvent, action: PlayerState['interactions'][number]) {
        if (![' ', 'Enter'].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat || !canUseAction(action)) return;
        buttonKeys.add(event.key);
        crosshairService.beginHold(owner + event.key, action.key);
      },
      releaseButtonKey(event: KeyboardEvent) {
        if (!buttonKeys.delete(event.key)) return;
        event.preventDefault();
        crosshairService.endHold(owner + event.key);
      },
      releaseButtonKeys,
      blocked: computed(isGameplayInputBlocked),
      shortcut(key: string) {
        if (app.isMobile && !app.keyboardDetected) return '';
        const command = commands.find((id) => id === key);
        return glance.card && command ? controls.bindings.key[command] : key;
      },
      padShortcut(key:string) {
        if(!gamepadUI.active) return '';
        const command=commands.find(id=>id===key);
        return glance.card && command ? controls.bindings.pad[command] :
          ({F:'RT',E:'X',Q:'Y',R:'LT',Z:'LB'} as Record<string,string>)[key] ?? '';
      },
      turnBuilding(delta: number, action: PlayerState['interactions'][number]) {
        if (buildings.isPlacing && !buildings.worldBuild && canUseAction(action))
          activePlacement()?.rotateGhost(delta);
      },
      useAction(action: PlayerState['interactions'][number]) {
        if (canUseAction(action)) crosshairService.interact(action.key);
      },
      working: computed(() =>
        ['pickaxe', 'shovel', 'auger'].includes(useInventoryStore().loadout.hand?.id ?? '')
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
    width: 100%;
    box-sizing: border-box;
    position: relative;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: inherit;
    text-align: left;
    font: inherit;
    padding: 4px;
    min-height: 44px;
    pointer-events: auto;
    touch-action: none;
    cursor: pointer;
    user-select: none;
    -webkit-touch-callout: none;
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 4px;
    > .copy,
    > .build-icon,
    > .action-status {
      z-index: 1;
    }
    .action-status {
      width: 30px;
      min-width: 30px;
      text-align: right;
      display: flex;
      align-items: center;
      justify-content: center;
      flex: none;
    }
    .cooldown-countdown {
      color: #caffec;
      font-size: 11px;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    &:focus-visible {
      outline: 2px solid #a3f5ff;
      outline-offset: -2px;
    }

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
      flex: none;
    }
    .copy {
      min-width: 0;
      display: grid;
      gap: 2px;
      flex: 1;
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
.completed-resource-action {
  pointer-events: none !important;
  color: #caffdf;
}
.completion-announcement {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
@media (min-width: 641px) {
  .crosshair-tooltip .tooltip-content {
    min-height: 54px;
    padding: 8px 12px;
    gap: 14px;
  }
  .crosshair-tooltip .tooltip-content .action-status {
    width: 36px;
    min-width: 36px;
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

.crosshair-tooltip.side.line-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.crosshair-tooltip.side.line-actions .tooltip-content {
  display: flex;
  flex-direction: column-reverse;
  justify-content: center;
  gap: 2px;
  padding: 4px 2px;
  text-align: center;
  min-width: 0;
}
.crosshair-tooltip.side.line-actions .tooltip-content + .tooltip-content {
  box-shadow: -1px 0 #afdee12e;
}
.crosshair-tooltip.side.line-actions .copy {
  flex: none;
  max-width: 100%;
  overflow-wrap: anywhere;
}
.crosshair-tooltip.docked .tooltip-content.blocked-target {
  grid-template-columns: max-content minmax(0, 1fr);
  opacity: 1;
  color: #ffe4b8;
  background: #63391680;
}
.crosshair-tooltip.docked .tooltip-content.blocked-target .build-icon,
.crosshair-tooltip.docked .tooltip-content.blocked-target small {
  color: #ffd49d;
}
.crosshair-tooltip.docked .tooltip-content.blocked-target .action-status {
  display: none;
}
@media (orientation: landscape) and (max-height: 540px) {
  .crosshair-tooltip.docked.placement {
    display: grid;
    grid-template-columns: minmax(136px, 1fr) auto;
    gap: 0;
    padding: 3px;
  }
  .crosshair-tooltip.docked.placement .tooltip-content {
    gap: 4px;
    min-height: 44px;
    margin: 0;
    padding: 4px;
  }
  .crosshair-tooltip.docked.placement .tooltip-content:first-child {
    grid-column: 1 / -1;
  }
  .crosshair-tooltip.docked.placement .action-status:empty {
    display: none;
  }
  .crosshair-tooltip.docked.placement .action-status {
    width: auto;
    min-width: 0;
  }
}
</style>

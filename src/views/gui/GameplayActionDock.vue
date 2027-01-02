<template>
  <div
    class="gameplay-action-dock no_focus_game"
    :class="{ 'portrait-actions': app.isMobile && app.touchControls, placing: buildings.isPlacing }"
    role="group"
    aria-label="Tools and target actions"
  >
    <div
      v-if="!ship.watching && !ship.boarding && !ship.disembarking && actionError"
      class="action-error"
      role="alert"
    >
      <span>{{ actionError }}</span>
      <button
        v-if="!buildings.pendingPlacementRefund"
        aria-label="Dismiss message"
        type="button"
        @click="buildings.placementError = null"
      >
        ×
      </button>
    </div>
    <ToolSettingsOverlay v-show="!ship.watching && !ship.boarding && !ship.disembarking" />
    <ResourceInspection v-show="!ship.watching && !ship.boarding && !ship.disembarking" />
    <OnFootElevation v-if="buildings.isPlacing && !buildings.worldBuild && !ship.watching && !ship.boarding && !ship.disembarking" />
    <CrosshairTooltip
      v-if="!ship.watching && !ship.boarding && !ship.disembarking"
      docked
      :placement="buildings.isPlacing && !buildings.worldBuild"
    />
    <ShipPanel />
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { siteIssue } from '@/services/PlacementFeedback';
import { useAppStore } from '@/stores/appStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useStarshipStore } from '@/stores/starshipStore';
import ToolSettingsOverlay from './ToolSettingsOverlay.vue';
import ResourceInspection from './ResourceInspection.vue';
import CrosshairTooltip from './CrosshairTooltip.vue';
import OnFootElevation from './OnFootElevation.vue';
import ShipPanel from './ShipPanel.vue';
const buildings = useBuildingStore();
const app = useAppStore();
const ship = useStarshipStore();
// A failed save needs attention even after the preview closes. It must not
// change the current tool or hide the machine under the reticle.
const actionError = computed(() => {
  const message = buildings.placementError;
  if (message && !siteIssue(message)) return message;
  return buildings.pendingPlacementRefund
    ? 'Material recovery is unsaved. Keep the game open and free browser storage.'
    : null;
});
</script>
<style scoped>
.action-error {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 10px;
  background: #251d17f5;
  border: 1px solid #ba8a62;
  border-radius: 10px;
  font:
    500 13px/1.4 system-ui,
    sans-serif;
  color: #ffe4b8;
  letter-spacing: normal;
  text-transform: none;
  overflow-wrap: anywhere;
}
.action-error button {
  flex: none;
  color: inherit;
  border: none;
  font-size: 20px;
  height: 44px;
  width: 44px;
  margin: -10px -10px 0 0;
  cursor: pointer;
  background: transparent;
}
.gameplay-action-dock {
  --dock-bottom-space: 144px;
  --dock-top: calc(var(--minimap-bottom, 162px) + 8px);
  position: fixed;
  z-index: 105;
  top: var(--dock-top);
  right: max(var(--minimap-right, 10px), env(safe-area-inset-right));
  width: min(220px, 40vw);
  max-height: max(
    44px,
    calc(100dvh - var(--dock-top) - var(--dock-bottom-space) - env(safe-area-inset-bottom))
  );
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  pointer-events: auto;
}
.gameplay-action-dock > :deep(*) {
  flex-shrink: 0;
}
.gameplay-action-dock > :deep(.tool-overlay) {
  display: flex;
  flex-direction: column;
  flex: 0 1 auto;
  min-height: 44px;
  overflow: hidden;
}
.gameplay-action-dock :deep(.tool-title) {
  flex: none;
}
.gameplay-action-dock :deep(.tool-overlay .settings) {
  flex: 0 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.gameplay-action-dock > :deep(.resource-inspection) {
  flex: 0 1 auto;
  min-height: 44px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  pointer-events: auto;
}
/* Preserve each card's contents when the secondary ship panel joins the stack.
   The shared dock scrolls instead of collapsing a tool slider to zero height. */
.gameplay-action-dock:has(.ship-panel) > :deep(.tool-overlay),
.gameplay-action-dock:has(.ship-panel) > :deep(.resource-inspection) {
  flex-shrink: 0;
}
.gameplay-action-dock:has(.ship-panel) > :deep(.tool-overlay:not(.scanner)),
.gameplay-action-dock:has(.ship-panel) > :deep(.resource-inspection) {
  overscroll-behavior-y: auto;
}
/* Let a gesture on ordinary settings continue through the shared stack.
   The fixed scanner keeps its independent scrolling region. */
.gameplay-action-dock:has(.ship-panel) :deep(.tool-overlay:not(.scanner) .settings) {
  overscroll-behavior-y: auto;
}
:global(body:has(.touch-stop) .gameplay-action-dock) {
  --dock-bottom-space: 195px;
}
@media (orientation: portrait) {
  .portrait-actions {
    top: auto;
    overflow: hidden;
    bottom: var(--touch-actions-clearance, calc(144px + env(safe-area-inset-bottom)));
    max-height: max(44px, calc(100dvh - var(--dock-top) - var(--touch-actions-clearance, 144px)));
  }
  .portrait-actions:has(.action-error, .ship-panel) {
    overflow-y: auto;
  }
  .portrait-actions > :deep(.crosshair-tooltip) {
    flex: none;
    max-height: max(
      44px,
      calc(100dvh - var(--dock-top) - var(--touch-actions-clearance, 144px) - 52px)
    );
    overflow-y: auto;
    overscroll-behavior: contain;
  }
}
@media (orientation: portrait) and (max-width: 620px) {
  .gameplay-action-dock {
    width: clamp(118px, 40vw, 200px);
  }
  :global(
    body:has(.gameplay-action-dock .tool-overlay, .gameplay-action-dock .crosshair-tooltip)
      .guidance-hud
  ) {
    max-width: calc(100vw - clamp(118px, 40vw, 200px) - 44px);
  }
}
@media (orientation: landscape) and (max-height: 540px) {
  .gameplay-action-dock {
    --dock-bottom-space: 144px;
    width: min(250px, 34vw);
  }
  /* Keep scanner controls beside the world instead of squeezing them above
     the target actions in the right-hand dock. */
  .portrait-actions > :deep(.tool-overlay.scanner:has(.tool-title[aria-expanded='true'])) {
    position: fixed;
    top: calc(var(--guidance-bottom, 126px) + 8px);
    left: max(10px, env(safe-area-inset-left));
    width: min(390px, calc(50vw - 28px));
    max-height: max(92px, calc(100dvh - var(--guidance-bottom, 126px) - 150px));
    display: grid;
    grid-template-columns: 44px minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
  }
  .portrait-actions :deep(.scanner:has(.tool-title[aria-expanded='true']) .tool-title) {
    position: relative;
    width: 44px;
    justify-content: center;
  }
  .portrait-actions :deep(.scanner:has(.tool-title[aria-expanded='true']) .tool-title strong) {
    position: absolute;
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
    overflow: hidden;
  }
  .portrait-actions :deep(.scanner:has(.tool-title[aria-expanded='true']) .tool-title span) {
    display: block;
    position: absolute;
    right: 2px;
    bottom: 0;
    margin: 0;
    font-size: 14px;
    line-height: 1;
  }
  .portrait-actions :deep(.scanner:has(.tool-title[aria-expanded='true']) .settings) {
    grid-column: 1 / -1;
    grid-template-columns: repeat(4, minmax(44px, 1fr));
    align-content: start;
  }
  .portrait-actions :deep(.scanner .settings > .choices) {
    grid-column: span 2;
  }
  .portrait-actions :deep(.scanner .settings > button:first-of-type) {
    grid-column: auto;
  }
  .portrait-actions :deep(.scanner .settings > .more-actions) {
    grid-column: auto;
  }
  .portrait-actions :deep(.scanner .settings > .more-actions.open) {
    grid-column: 1 / -1;
  }
  .portrait-actions :deep(.scanner .settings:has(.more-actions.open) > .choices),
  .portrait-actions :deep(.scanner .settings:has(.more-actions.open) > button:first-of-type) {
    display: none;
  }
  .portrait-actions :deep(.scanner .settings > .more-actions.open) {
    display: grid;
    grid-template-columns: repeat(4, minmax(44px, 1fr));
    gap: 2px;
    align-items: start;
  }
  .portrait-actions :deep(.scanner .more-actions.open > button) {
    min-width: 0;
    margin: 0;
    padding: 2px;
  }
  .portrait-actions :deep(.scanner .more-actions.open > .more-trigger),
  .portrait-actions :deep(.scanner .scan-details > summary) {
    padding: 2px;
    text-align: center;
    box-sizing: border-box;
  }
  .portrait-actions :deep(.scanner .scan-details[open]) {
    grid-column: 1 / -1;
  }
  .gameplay-action-dock.placing {
    --dock-bottom-space: 88px;
    width: clamp(222px, 38vw, 260px);
  }
  :global(body:has(.touch-stop) .gameplay-action-dock) {
    --dock-bottom-space: 144px;
  }
  :global(
    body:has(.gameplay-action-dock .tool-overlay, .gameplay-action-dock .crosshair-tooltip)
      .guidance-hud
  ) {
    max-width: calc(100vw - min(250px, 34vw) - 44px);
  }
}
:global(body:has(.touch-navigation) :is(.guidance-hud.guidance-hud, .field .readout.readout)) {
  max-width: calc(100vw - clamp(156px, 40vw, 220px) - 44px);
}
@media (orientation: landscape) and (max-height: 540px) {
  :global(body:has(.touch-navigation) :is(.guidance-hud.guidance-hud, .field .readout.readout)) {
    max-width: calc(100vw - min(420px, 48vw) - 44px);
  }
}
</style>

<style>
/* Precision expands only while its disclosure is open; the walking HUD stays compact. */
@media (orientation: portrait) {
  #level .gameplay-action-dock:has(> .on-foot-height[open]) {
    width: min(240px, calc(100vw - 20px));
  }
}
</style>

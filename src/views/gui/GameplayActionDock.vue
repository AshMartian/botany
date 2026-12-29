<template>
  <div
    class="gameplay-action-dock no_focus_game"
    :class="{ 'portrait-actions': app.isMobile && app.touchControls, placing: buildings.isPlacing }"
    role="group"
    aria-label="Tools and target actions"
  >
    <div v-if="actionError" class="action-error" role="alert">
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
    <ToolSettingsOverlay />
    <ResourceInspection />
    <CrosshairTooltip docked :placement="buildings.isPlacing && !buildings.worldBuild" />
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { siteIssue } from '@/services/PlacementFeedback';
import { useAppStore } from '@/stores/appStore';
import { useBuildingStore } from '@/stores/buildingStore';
import ToolSettingsOverlay from './ToolSettingsOverlay.vue';
import ResourceInspection from './ResourceInspection.vue';
import CrosshairTooltip from './CrosshairTooltip.vue';
const buildings = useBuildingStore();
const app = useAppStore();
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
  .portrait-actions:has(.action-error) {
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

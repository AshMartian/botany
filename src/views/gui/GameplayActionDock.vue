<template>
  <div
    class="gameplay-action-dock no_focus_game"
    :class="{ 'portrait-actions': app.isMobile && app.touchControls }"
    role="group"
    aria-label="Tools and target actions"
  >
    <ToolSettingsOverlay />
    <ResourceInspection />
    <CrosshairTooltip docked :placement="!!buildings.placementError" />
  </div>
</template>
<script setup lang="ts">
import { useAppStore } from '@/stores/appStore';
import { useBuildingStore } from '@/stores/buildingStore';
import ToolSettingsOverlay from './ToolSettingsOverlay.vue';
import ResourceInspection from './ResourceInspection.vue';
import CrosshairTooltip from './CrosshairTooltip.vue';
const buildings = useBuildingStore();
const app = useAppStore();
</script>
<style scoped>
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

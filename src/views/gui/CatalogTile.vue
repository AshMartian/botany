<script setup lang="ts">
import { ref } from 'vue';
import { gamepadUI } from '@/services/GamepadState';

// A touch can inspect a tile before revealing its paid action, including
// on hybrid tablets that also have a hovering mouse.
const touch = ref(false);
// Keep actions in the tab order during the focus handoff between siblings,
// including when the user starts tabbing after a mouse click.
const tabbing = ref(false);
function onFocusOut(event: FocusEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null))
    tabbing.value = false;
}
</script>

<template>
  <article
    class="catalog-tile"
    data-catalog-tile
    :class="{ touch, tabbing, 'controller-focus': gamepadUI.active }"
    @keydown.tab="tabbing = true"
    @pointerdown="tabbing = false"
    @focusout="onFocusOut"
    @pointerenter="touch = $event.pointerType !== 'mouse'"
  >
    <slot />
  </article>
</template>

<style scoped>
/* Keep the full tile as the details/drag target at rest. Actions share
   the caption's reserved row, so a reveal never covers art or shifts the grid. */
.catalog-tile {
  position: relative;
  display: grid;
  grid-template-columns: repeat(2, minmax(44px, 1fr));
  grid-template-rows: auto 44px;
  border-radius: 8px;
  min-width: 0;
}
.catalog-tile > :deep(button:first-child) {
  grid-area: 1 / 1 / -1 / -1;
  width: 100%;
  min-width: 0;
}
.catalog-tile :deep(.caption) {
  font: 500 11px/1.2 system-ui;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.catalog-tile > :deep(button + button) {
  grid-area: 2 / 1 / 3 / -1;
  z-index: 1;
  visibility: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  box-sizing: border-box;
  min-height: 44px;
  min-width: 44px;
  padding: 0 2px;
  font: 600 12px system-ui;
  border-radius: 0 0 6px 6px;
}
.catalog-tile > :deep(button:nth-child(2):not(:last-child)) {
  grid-column: 1;
  border-bottom-right-radius: 0;
}
.catalog-tile > :deep(button:nth-child(3)) {
  grid-column: 2;
  border-bottom-left-radius: 0;
}
.catalog-tile > :deep(button + button svg) {
  width: 16px;
  height: 16px;
}
/* Pinned details belong to one tile. Crossing a different caption must
   never offer to spend resources on an item whose costs aren't shown. */
.catalog-tile:has(> [aria-expanded='true']):is(:hover, .touch, .tabbing, :has(:focus-visible), .controller-focus:focus-within),
.catalog-tile:has(.quest-focus) {
  & > :deep(button + button) {
    visibility: visible;
  }
  & :deep(.caption) {
    visibility: hidden;
  }
}
</style>

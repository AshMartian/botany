<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue';
import { gamepadUI } from '@/services/GamepadState';
import { gamepadMenuActive } from '@/services/GamepadInput';
import ActionBindingHint from './ActionBindingHint.vue';
// Native buttons share the same focused activation. Explicit action components
// render their dedicated binding; this companion covers every other menu action.
// It never inserts children into another component's DOM or changes its layout.
const visible = ref(false),
  x = ref(0),
  y = ref(0),
  keyboard = ref('Enter');
let frame = 0,
  keyboardUsed = false;
function update() {
  frame = requestAnimationFrame(update);
  const e = (
    gamepadUI.active && gamepadUI.pointer
      ? document
          .elementFromPoint(gamepadUI.x, gamepadUI.y)
          ?.closest('button,[role=button],summary,a[href]')
      : document.activeElement
  ) as HTMLElement | null;
  if (
    !e?.matches('button,[role=button],summary,a[href]') ||
    e.matches(':disabled,[aria-disabled=true]') ||
    e.querySelector('.input-binding-hint') ||
    e.closest('.gamepad-keyboard .letters') ||
    (gamepadUI.active && !gamepadMenuActive()) ||
    !(gamepadUI.active || keyboardUsed)
  ) {
    visible.value = false;
    return;
  }
  const r = e.getBoundingClientRect();
  if (!r.width || !r.height || e.closest('[inert],[aria-hidden=true]')) {
    visible.value = false;
    return;
  }
  // Picker shortcut metadata can describe option commands, not activation of
  // the focused control. Dedicated action components own those shortcuts.
  keyboard.value = e.matches('[data-gamepad-hold]') ? 'Space' : 'Enter';
  const range = document.createRange();
  range.selectNodeContents(e);
  const contents = range.getBoundingClientRect();
  const catalog = e.matches('.catalog-card');
  const inside = catalog || (r.width >= 90 && r.right - contents.right >= 34);
  x.value = Math.max(4, Math.min(innerWidth - 54, r.right - (inside ? 32 : 25)));
  y.value = Math.max(
    4,
    Math.min(innerHeight - 29, catalog ? r.y + 6 : inside ? r.y + (r.height - 25) / 2 : r.y - 28)
  );
  visible.value = true;
}
function physical(e: Event) {
  if (e.isTrusted) keyboardUsed = e.type === 'keydown';
}
onMounted(() => {
  frame = requestAnimationFrame(update);
  window.addEventListener('keydown', physical, true);
  window.addEventListener('pointerdown', physical, true);
});
onBeforeUnmount(() => {
  cancelAnimationFrame(frame);
  window.removeEventListener('keydown', physical, true);
  window.removeEventListener('pointerdown', physical, true);
});
</script>
<template>
  <div
    v-if="visible"
    class="focused-action-binding"
    :style="{ left: x + 'px', top: y + 'px' }"
    aria-hidden="true"
  >
    <ActionBindingHint :keyboard="keyboard" />
  </div>
</template>
<style scoped>
.focused-action-binding {
  position: fixed;
  z-index: 2147483647;
  pointer-events: none;
  line-height: 0;
}
</style>

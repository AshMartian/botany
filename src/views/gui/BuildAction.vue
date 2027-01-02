<script setup lang="ts">
import ActionBindingHint from './ActionBindingHint.vue';
import type { InterfaceAction } from '@/models/InputHints';
withDefaults(defineProps<{ binding?: InterfaceAction }>(), { binding: 'select' });
</script>
<template>
  <button
    type="button"
    class="build-command"
    :aria-keyshortcuts="binding === 'place' ? 'F' : undefined"
  >
    <slot /><ActionBindingHint class="action-binding" :action="binding" />
  </button>
</template>

<style scoped>
button.build-command {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.action-binding {
  margin-inline-start: auto;
}
/* Match the catalog, teleported recipe guide and drone panel without
   changing the layout or disabled treatment of their buttons. */
button.build-command[type='button']:enabled {
  --build-icon-color: currentColor;
  background: #102c3d;
  border: 1px solid #75deee;
  color: #86e8ff;
  cursor: pointer;
}
button.build-command[type='button']:enabled:is(:focus-visible, :active) {
  background: #75deee;
  color: #08212e;
}
@media (hover: hover) {
  button.build-command[type='button']:enabled:hover {
    background: #75deee;
    color: #08212e;
  }
}
</style>

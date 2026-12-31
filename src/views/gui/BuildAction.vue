<template>
  <button type="button" class="build-command"><slot /></button>
</template>

<style scoped>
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

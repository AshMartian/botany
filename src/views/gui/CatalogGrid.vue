<template>
  <div class="catalog-grid"><slot /></div>
</template>
<style scoped>
.catalog-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 90px), 1fr));
  gap: 6px;
  align-content: start;
  min-width: 0;
  width: 100%;
  box-sizing: border-box;
}
.catalog-grid :deep([data-catalog-tile]) {
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
  position: relative;
  overflow-wrap: anywhere;
}
</style>

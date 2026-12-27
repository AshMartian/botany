<script setup lang="ts">
defineProps<{
  name:
    | 'dome'
    | 'tree'
    | 'vine'
    | 'mushroom'
    | 'flower'
    | 'seed'
    | 'roots'
    | 'health'
    | 'nutrients'
    | 'garden'
    | 'moth'
    | 'crew';
}>();
const paths = {
  dome: 'M3 19a9 12 0 0 1 18 0H3Zm4 0c0-10 2-13 5-13s5 3 5 13m-9-8 4 2 4-2m-4 2v6',
  tree: 'm12 3-6 8h3l-5 6h7v4h2v-4h7l-5-6h3l-6-8Z',
  vine: 'M6 21c15-7-6-12 9-18m-5 15c7 0 9-4 9-4-6-1-8 0-9 4Zm1-9C4 10 3 6 3 6c6-1 8 0 8 3Z',
  mushroom: 'M3 13a9 9 0 0 1 18 0H3Zm7 0-1 8h6l-1-8M7 9h.01M12 6h.01M16 9h.01',
  flower:
    'M12 14v7m0-3c-4 1-6-2-6-2 4-1 6 2 6 2Zm0-12c-4-7-10 1-5 4-6 3 0 10 5 5 4 5 11-2 5-5 5-3-1-11-5-4Z',
  seed: 'M12 14c-7 0-9-8-9-8 8-2 10 4 9 8Zm0 7v-7c-1-6 3-10 9-10 0 8-5 11-9 10',
  roots: 'M12 3v9m0-4-5-3m5 7-6 4m6-4 6 4m-6-4v9m-6-5-3 4m3-4v5m12-5 3 4m-3-4v5M8 8 4 9',
  health:
    'M20.5 5.5c-4-4-8.5 1-8.5 1s-4.5-5-8.5-1c-5 5 8.5 15 8.5 15s13.5-10 8.5-15ZM5 12h4l2-3 2 6 2-3h4',
  nutrients: 'M7 5h10l4 7-4 7H7l-4-7 4-7Zm1 7h8m-4-4v8',
  garden: 'M3 15h18l-2 6H5l-2-6Zm9 0V7m0 4C5 12 5 5 5 5c7 0 7 6 7 6Zm0-4c0-5 7-4 7-4s0 7-7 4',
  moth: 'M12 7v13m0-9C1-5-2 19 10 16m2-5C23-5 26 19 14 16M10 3l2 4 2-4',
  crew: 'M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0Zm-4 14v-3a8 8 0 0 1 16 0v3M8 15v6m8-6v6',
};
</script>
<template>
  <svg
    class="biology-icon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.6"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path :d="paths[name]" />
  </svg>
</template>
<style scoped>
.biology-icon {
  width: 20px;
  height: 20px;
  flex: none;
  display: block;
  pointer-events: none;
}
</style>

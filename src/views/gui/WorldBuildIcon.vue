<script lang="ts">
const icons = {
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 6v6l4 2',
  rover:
    'M2 16V9h12v7M5 9V5h7v4m2 2h4l4 4v2h-2m-5 0H9m-6 0H2v-1m6 1a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0m12 0a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  eye: 'M2 12Q6 5 12 5T22 12Q18 19 12 19T2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  drone:
    'M5 5l14 14M5 19 19 5M4 1.5a3 3 0 1 1 0 6 3 3 0 1 1 0-6Zm16 0a3 3 0 1 1 0 6 3 3 0 1 1 0-6ZM4 16.5a3 3 0 1 1 0 6 3 3 0 1 1 0-6Zm16 0a3 3 0 1 1 0 6 3 3 0 1 1 0-6ZM9 9h6v6H9z',
  road: 'M3 20 7 4m14 16L17 4M12 4v3m0 4v3m0 4v2M7 17v-5m-2 2 2-2 2 2m8-7v5m-2-2 2 2 2-2',
  info: 'M12 11v6m0-10v1m9 4a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  manage:
    'M8 3H4a1 1 0 0 0-1 1v4m13-5h4a1 1 0 0 1 1 1v4M3 16v4a1 1 0 0 0 1 1h4m13-5v4a1 1 0 0 1-1 1h-4M7 15h3l2-6 2 4h3',
  structures: 'M3 20V9l8-5 4 2.5V20m-12 0h18v-9l-6-3m-9 3 2-1m-2 5 2-1m3 3v-3m7 0v2',
  terrain: 'M2.5 15 7 9l3 3 4.5-7 7 10m-19 0 6.5 4h7l5.5-4m-19 0h19m-14.5 2L9 15m6 0 2 3',
  wire: 'M3 20h3a4 4 0 0 0 4-4v-1m4-2-2 2H8v-4l2-2m4 4-4-4 5-5 4 4-5 5Zm2-8 3-3m-1 5 3-3',
  pipe: 'M2.5 13H10a4 4 0 0 0 4-4V3m6 0v6a10 10 0 0 1-10 10H2.5M4 11v10M12 5h10',
  belt: 'M5.5 13h13a3.5 3.5 0 1 1 0 7h-13a3.5 3.5 0 0 1 0-7ZM6 16.5h.01m6 0h.01m6 0h.01M7 13V6h8v7m-8-7 3-2h8v7l-3 2m0-7 3-2m-7 2v3',
  factoryFloor: 'M3 3h18v18H3V3Zm5 0v18M3 8h5m-5 8h5m5-10h5v4h-5zm0 8h5v4h-5z',
  plan: 'm3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2V5Zm6-2v16m6-14v16M6 10h3m6 4h3',
  check: 'M4.5 12.5 9.5 17 19.5 7',
  zoomIn: 'M15.5 15.5 21 21M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM7.5 10.5h6m-3-3v6',
  zoomOut: 'M15.5 15.5 21 21M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM7.5 10.5h6',
  center:
    'M12 2v4m0 12v4M2 12h4m12 0h4m-3 0a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-5 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  pan: 'M8 13V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v6a7 7 0 0 1-7 7h-.5a6 6 0 0 1-4.6-2.2L4 15a1.6 1.6 0 0 1 2.3-2.2l1.7 1.6',
  orbit:
    'M13 4a8 8 0 1 0 7.8 10m.2 1v-3h-3M5 15c-2.4 1.5-3.5 3-2.8 4.2 1 1.8 6.3.8 11.8-2.3s9.1-7.1 8-9c-.6-1.1-2.6-1.1-5.2-.4m-4.8 4.5h.01',
  back: 'm10 6-6 6 6 6m-6-6h16',
  play: 'm7 4 13 8-13 8V4Z',
  pause: 'M8 5H5v14h3V5Zm11 0h-3v14h3V5Z',
  pin: 'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Zm-4.5 0a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
  route: 'M6 19h11a4 4 0 0 0 0-8H7a3 3 0 0 1 0-6h5m-2-2 2 2-2 2M6 19a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  save: 'M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2ZM7 3v6h9V3m-9 18v-8h10v8',
  reset: 'M5 8a8.5 8.5 0 1 1-.5 7M3 4v5h5',
  shapes: 'M3 4h11v10H3zM17.5 9a6 6 0 1 1-6 7.5',
  polygon: 'm5 6 11-2 4 7-5 9-11-3 1-11Zm0 0h.01m11-2h.01m4 7h.01m-5 9h.01m-11-3h.01',
  move: 'M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3',
  redo: 'M20 9H10a5 5 0 0 0 0 10h4M16 5l4 4-4 4',
  undo: 'M4 9h10a5 5 0 0 1 0 10h-4M8 5 4 9l4 4',
  outline: 'm4 6 9-3 7 5v10l-8 3-8-4V6Zm4 6 3 3 5-6',
  auger: 'M7 3h10v4H7zM12 7v14m-5-9 10-3m-10 8 10-3m-7 6 5-1',
  rotate: 'M20 10a8 8 0 0 0-15-2m0-4v5h5m-3 4 5-3 5 3v5l-5 3-5-3v-5Zm0 0 5 3 5-3m-5 3v5',
  build: 'M14 5a5 5 0 0 1 6 6l-3-3-3 3 3 3a5 5 0 0 1-5 0l-6 6-2-2 6-6a5 5 0 0 1 4-7Z',
  place: 'M11 4 3 8l8 4 8-4-8-4ZM3 8v8l8 4 4-2m-4-6v8m7-7v8m-4-4h8',
  remove: 'M3.5 6h17M9 6V3h6v3m-10 0 1 14h12l1-14m-9 4v6m4-6v6',
  cancel: 'm6 6 12 12M18 6 6 18',
  mix: 'M8 3h8v3H8zM9 6v5l-5 7a2 2 0 0 0 2 3h12a2 2 0 0 0 2-3l-5-7V6m-8.5 9h11M10 18h.01m4-1h.01',
  supply: 'M6 3h9l4 4v14H6V3Zm9 0v5h4M9 11h7m-7 4h7m-7 3h4',
  connect: 'm10 7 2-2a5 5 0 1 1 7 7l-2 2m-3 3-2 2a5 5 0 1 1-7-7l2-2m1 6 8-8',
  battery: 'M3 6h16v12H3zM22 10v4M12 8l-4 5h5l-3 3',
  power: 'M12 2v9m5.5-6a8.5 8.5 0 1 1-11 0',
  rooms: 'M3 3h18v18H3zM3 12h5m4-9v5m0 4v9m0-9h9',
  transfer: 'M3 8h17m-4-4 4 4-4 4M21 16H4m4-4-4 4 4 4',
  board: 'M10 3H3v18h7M7 12h14m-4-4 4 4-4 4',
  console: 'M11 4H4v16h16v-7M14 4h6v6m0-6-9 9',
  load: 'M12 3v11m-4-4 4 4 4-4M3 14v6h18v-6',
  collect: 'M12 15V4M8 8l4-4 4 4M3 14v6h18v-6',
  cargo: 'm12 3 9 5v8l-9 5-9-5V8l9-5ZM3 8l9 5 9-5m-9 5v8M8 5.5l9 5',
  survey: 'M12 20V9m0 6-4 6m4-6 4 6M4 8a8 8 0 0 0 16 0H4Zm8 0 5-5m0 0h.01M5 4l2 2m12 11 2 2',
  flow: 'M3 6h17m-4-4 4 4-4 4m5 8H4m4-4-4 4 4 4M10 6v5m4 2v5',
  warning:
    'M10.7 4.2a1.5 1.5 0 0 1 2.6 0l8.3 14.4a1.5 1.5 0 0 1-1.3 2.2H3.7a1.5 1.5 0 0 1-1.3-2.2L10.7 4.2ZM12 9v5m0 3.5h.01',
  ready: 'm12 3 9 9-9 9-9-9 9-9Zm-2 9 1.4 1.4 2.6-2.6',
  edit: 'm14 6 4 4m-6 8-7 2 2-7L17 3l4 4-9 11Z',
  add: 'M12 5v14M5 12h14',
  mill: 'M3 20h18M5 20V9h14v11M8 9V4h8v5m-8 5h8m-6-2v4m4-4v4',
  press: 'M3 20h18M5 20V4h14v16M12 4v7m-3 0h6v3H9zm-2 6h10',
  assembler: 'M3 20h18M6 20v-3h9v3m-6-3V9l5-4 5 4-4 4m-2-2 2 2-1 2m1-2 3 1M9 9h.01m5-4h.01',
  helmet: 'M5 20v-4a8 8 0 1 1 16 0v4H5Zm2-4h8a3 3 0 0 0 3-3v-2H6m-1 7h4',
  suit: 'm8 4-4 3-2 6 4 1 2-4-1 10h10l-1-10 2 4 4-1-2-6-4-3m-8 0a4 4 0 0 0 8 0m-4 4v12',
  portrait:
    'M8 3H4v5m12-5h4v5M4 16v5h4m12-5v5h-4m-1-11a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM7 18a5 5 0 0 1 10 0',
  shuffle: 'M3 6h3c3 0 4 3 6 6s3 6 6 6h3m-4-4 4 4-4 4M3 18h3c3 0 4-3 6-6s3-6 6-6h3m-4-4 4 4-4 4',
  palette:
    'M12 3a9 9 0 1 0 0 18h1c2 0 3-1.5 2-3s0-3 2-3h1a3 3 0 0 0 3-3 9 9 0 0 0-9-9ZM7 12h.01M9 7.7h.01m4-1h.01m4 3h.01',
  pattern: 'M4 4h16v16H4zM4 12h16M12 4v16M4 20 20 4',
  menu: 'M4 6h16M4 12h12M4 18h16',
  performance: 'M2 13h5l3-9 4 16 3-7h5',
  pack: 'M9 5V3h6v2M8 5h8a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V9a4 4 0 0 1 4-4Zm-1 7h10v5H7zm3-3h4',
  robot:
    'M9 5V3h6v2m-7 0h8a4 4 0 0 1 4 4v7a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V9a4 4 0 0 1 4-4Zm1 6h.01m6 0h.01m-5 5h4M2 10v4m20-4v4',
  ice: 'M3 8V4h4m10 0h4v4M3 16v4h4m10 0h4v-4M12 6v12m-5-9 10 6m0-6L7 15',
  star: 'm12 3 2.7 5.6 6.3 1-4.5 4.4 1.1 6.3-5.6-3-5.6 3 1.1-6.3L3 9.6l6.3-1L12 3Z',
  leaf: 'M4 20 17 7m-10 10C1 8 10 4 21 3c-1 9-3 17-14 14Zm4-4h5m-5-5v5',
  grid: 'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z',
  home: 'm3 11 9-8 9 8M5 10v11h14V10m-9 11v-7h4v7',
  settings: 'M4 6h16M4 12h16M4 18h16M8 3v6M16 9v6M9 15v6',
} satisfies Record<string, string>;
</script>

<script setup lang="ts">
defineProps<{ name: keyof typeof icons }>();
</script>

<template>
  <svg
    class="build-icon"
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.65"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path :d="icons[name]" />
  </svg>
</template>

<style scoped>
.build-icon {
  display: block;
  flex: none;
  width: 19px;
  height: 19px;
  color: var(--build-icon-color, currentColor);
  pointer-events: none;
}
</style>

<style>
:where(button:has(> .build-icon)) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
</style>

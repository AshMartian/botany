<script setup lang="ts">
import { furniture, type Furnishing } from '@/models/building/InteriorLayout';
defineProps<{ kind: Furnishing }>();
</script>
<template>
  <g stroke="#09202a" stroke-width=".045" stroke-linejoin="round" :fill="furniture[kind].color">
    <template v-if="kind === 'sofa'">
      <rect x="-1.5" y="-.5" width="3" height="1" rx=".16" />
      <rect
        v-for="n in [-1, 0, 1]"
        :key="n"
        :x="n * 0.86 - 0.42"
        y="-.48"
        width=".84"
        height=".71"
        rx=".09"
      />
      <path d="M-1.28 .25h2.56" fill="none" />
    </template>
    <template v-else-if="kind === 'bunk'">
      <rect x="-1.5" y="-.5" width="3" height="1" rx=".08" />
      <rect x="-1.36" y="-.37" width=".54" height=".74" rx=".1" fill="#e1daf7" />
      <path d="M-.71-.47v.94M-.53-.47v.94M1.3-.4v.8" fill="none" />
    </template>
    <template v-else-if="kind === 'bench'">
      <rect x="-1.5" y="-.5" width="3" height="1" rx=".08" />
      <g v-for="n in [-1, 1]" :key="n" :transform="'translate(' + n * 0.7 + ' 0)'">
        <rect x="-.57" y=".15" width="1.14" height=".18" rx=".03" fill="#19405c" />
        <rect x="-.47" y="-.33" width=".94" height=".31" rx=".04" fill="#d6eff6" />
        <path d="M-.36-.17h.72" fill="none" />
      </g>
    </template>
    <template v-else-if="kind === 'grow' || kind === 'pot'">
      <rect v-if="kind === 'grow'" x="-1.5" y="-.5" width="3" height="1" rx=".12" fill="#527670" />
      <g
        v-for="n in kind === 'grow' ? [-1, 0, 1] : [0]"
        :key="n"
        :transform="'translate(' + n * 0.88 + ' 0)'"
      >
        <circle r=".39" fill="#385f54" />
        <path
          d="M0 0Q-.18-.2 0-.38Q.19-.21 0 0Q.18-.23.38-.04Q.22 .14 0 0Q.2 .22 .03 .38Q-.17 .19 0 0Q-.19 .22-.38 .04Q-.2-.15 0 0Z"
        />
      </g>
    </template>
    <template v-else-if="kind === 'locker'">
      <rect x="-.4" y="-.35" width=".8" height=".7" rx=".04" />
      <path d="M0-.35v.7M-.39-.22h.78" />
    </template>
    <template v-else-if="kind === 'seat'">
      <rect x="-.4" y="-.4" width=".8" height=".77" rx=".15" />
      <rect x="-.36" y=".16" width=".72" height=".21" rx=".06" />
    </template>
    <template v-else>
      <rect x="-.75" y="-.5" width="1.5" height="1" rx=".08" />
      <path d="M-.56-.42v.84M.56-.42v.84" opacity=".4" />
    </template>
  </g>
</template>

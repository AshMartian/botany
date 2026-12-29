<script setup lang="ts">
import { computed } from 'vue';
import type { ConstructionView } from '@/services/ConstructionView';

type Point = { x: number; y: number };
const props = defineProps<{
  view: ConstructionView;
  disabled: boolean;
  heading: {
    center: Point;
    direction: Point;
    pivot: { x: number; z: number };
    height?: number;
    yaw: number;
    radius: number;
  };
}>();
defineEmits<{ turning: [active: boolean] }>();
const arrow = computed(() => {
  const { center, direction } = props.heading;
  const angle = Math.atan2(direction.y - center.y, direction.x - center.x);
  return `translate(${direction.x},${direction.y}) rotate(${(angle * 180) / Math.PI + 90})`;
});
</script>
<template>
  <path d="M-8 3 L0 -8 L8 3 L0 0 Z" fill="currentColor" :transform="arrow" />
</template>

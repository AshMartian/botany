<script setup lang="ts">
import { computed } from 'vue';
import type { SiteLine } from '@/models/building/SitePlan';
import { localBuilding, orderId, type ConstructionOrder } from '@/models/machines/Worksite';
import { engineToOre, orePointToEngine } from '@/models/terrain/OreCoordinates';
import type { VolumePoint } from '@/models/terrain/VolumeTypes';
import WorldManager from '@/models/terrain/WorldManager';
import type { ConstructionView } from '@/services/ConstructionView';
import { orderMarkers, projectedPoints, quarryGeometry } from '@/services/DroneWorkGeometry';
import { quarryAtWorkface } from '@/services/QuarryView';
import { useDroneLayersStore } from '@/stores/droneLayersStore';
import { useProductionStore } from '@/stores/productionStore';

const props = defineProps<{
  view: ConstructionView;
  revision: number;
  sites: readonly { id: string }[];
  orders: readonly ConstructionOrder[];
  lineAnchor: (line: SiteLine) => { style: { left?: string; top?: string } } | undefined;
}>();
const layers = useDroneLayersStore();
const production = useProductionStore();

// Rebuild authored geometry only on plan changes. Panning only reprojects it.
const plans = computed(() => {
  if (!layers.excavations) return [];
  const source = engineToOre({ x: 0, y: 0, z: 0 });
  return props.sites.flatMap(({ id }) => {
    const saved = production.data.units[id]?.quarryPlan;
    if (!saved) return [];
    const plan = quarryGeometry(quarryAtWorkface(saved, source));
    return [
      {
        id,
        opening: plan.opening.map(orePointToEngine),
        route: plan.route.map(orePointToEngine),
      },
    ];
  });
});
const zones = computed(() => {
  if (!plans.value.length) return [];
  props.revision;
  const project = (p: VolumePoint) => props.view.screenPoint(p, 0.45, p.y);
  return plans.value.map(({ id, opening, route }) => ({
    id,
    opening: projectedPoints(opening, project),
    route: projectedPoints(route, project),
  }));
});
const markers = computed(() => {
  if (!layers.orders || !props.orders.length) return [];
  props.revision;
  const origin = WorldManager.getSpatialOrigin();
  return orderMarkers(props.orders, props.view.viewportWidth, window.innerHeight, (order) => {
    if ('line' in order) {
      const style = props.lineAnchor(order.line)?.style;
      if (style?.left && style.top) return { x: parseFloat(style.left), y: parseFloat(style.top) };
      return;
    }
    const p = localBuilding(order, origin).position;
    return props.view.screenPoint(p, 1, p.y);
  });
});
</script>

<template>
  <svg
    v-if="zones.length || markers.length"
    data-testid="drone-work-layers"
    aria-hidden="true"
    class="work-layers"
    :width="view.viewportWidth"
    height="100%"
  >
    <g v-for="zone in zones" :key="zone.id" :data-quarry-zone="zone.id" stroke="#ffd18c">
      <polygon
        v-if="zone.opening"
        :points="zone.opening"
        fill="#ffb556"
        fill-opacity=".09"
        stroke-dasharray="6 4"
        stroke-width="2"
      />
      <polyline
        v-if="zone.route"
        :points="zone.route"
        fill="none"
        stroke-dasharray="3 4"
        stroke-width="1.5"
      />
    </g>
    <g
      v-for="m in markers"
      :key="orderId(m.item)"
      :data-drone-order="orderId(m.item)"
      :data-order-rank="m.rank"
      :transform="`translate(${m.x},${m.y})`"
    >
      <rect x="-15" y="-10" width="30" height="20" rx="6" fill="#0c2434" stroke="#93eaff" />
      <text y="4" fill="#e4fbff" text-anchor="middle">{{ m.rank }}</text>
    </g>
  </svg>
</template>

<style scoped>
.work-layers {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  font: 700 12px system-ui;
}
</style>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { diningStatus, diningVenue } from '@/services/Dining';
import { organicRoom } from '@/models/machines/OrganicInlet';
import { foodStage } from '@/models/machines/Freshness';
import { DIGESTER, DIGEST_SECONDS } from '@/models/machines/Digester';
import { bufferCapacity, usedCapacity } from '@/models/machines/FactoryFlow';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useColonyStore } from '@/stores/colonyStore';
import ResourceItemIcon from './ResourceItemIcon.vue';

const props = defineProps<{ site: PlacedBuildingData }>();
const colony = useColonyStore(),
  buildings = useBuildingStore(),
  production = useProductionStore(),
  pack = useInventoryStore();
const digest = computed(() => props.site.blueprintId === DIGESTER);
const unit = computed(() => production.data.units[props.site.id]);
const cap = computed(() => bufferCapacity(props.site.blueprintId));
const stats = computed(() =>
  diningVenue(props.site)
    ? diningStatus(
        props.site,
        buildings.placedBuildings,
        colony.data.residents,
        colony.data.disabled
      )
    : undefined
);
const stored = (item: string) => unit.value?.stock[item] ?? 0;
const held = (item: string) => pack.items.reduce((n, i) => n + (i.id === item ? i.quantity : 0), 0);
const pending = ref(false),
  error = ref('');
const frozen = computed(
  () => !colony.data.disabled[props.site.id] && unit.value?.status === 'Frozen'
);
const stage = computed(() => foodStage(unit.value) || 'Fresh');
const groups = computed(() => [
  { load: true, items: digest.value ? ['water', 'biomass', 'spoiled_food'] : ['food'] },
  {
    load: false,
    items: digest.value
      ? ['nutrients', 'methane']
      : stored('spoiled_food')
        ? ['food', 'spoiled_food']
        : ['food'],
  },
]);
function available(item: string, load: boolean) {
  return load
    ? held(item) > 0 &&
        usedCapacity(unit.value) < cap.value &&
        organicRoom(props.site.blueprintId, unit.value?.stock, item, cap.value) > 0
    : stored(item) > (item === 'food' ? (stats.value?.reserved ?? 0) : 0);
}
async function move(item: string, load: boolean) {
  if (pending.value || !production.ready || !available(item, load)) return;
  pending.value = true;
  try {
    const ok = await production.transfer(props.site.id, item, 1, load ? 'deposit' : 'withdraw');
    error.value = ok ? '' : production.message;
  } finally {
    pending.value = false;
  }
}
</script>
<template>
  <section class="food-station" data-testid="food-station">
    <template v-if="digest">
      <div class="row"><strong>Nutrients + methane</strong><span>4 kW · 30 s</span></div>
      <progress :max="DIGEST_SECONDS" :value="unit?.progress ?? 0" aria-label="Digestion" />
    </template>
    <template v-else>
      <div class="row">
        <strong
          >Food {{ stored('food') }} / {{ cap
          }}<template v-if="stored('spoiled_food')">
            · {{ stored('spoiled_food') }} spoiled</template
          ><template v-else-if="stats && stored('food')"> · {{ stage }}</template></strong
        >
        <span v-if="stats"
          >{{ stats.guests }}/{{ stats.seats }}
          {{ site.blueprintId === 'grocery_01' ? 'pickups' : 'guests' }}</span
        >
        <span v-else-if="!stored('food')">1 kW · {{ frozen ? 'Cooling' : 'Offline' }}</span>
        <span v-else :class="{ warning: !frozen }">{{
          frozen ? 'Frozen' : 'Thawing · ' + stage
        }}</span>
      </div>
      <progress
        :max="cap"
        :value="stored('food') + stored('spoiled_food')"
        aria-label="Food stock"
      />
      <div v-if="stats" class="row">
        <span v-if="!stats.homes" class="warning">Face nearby homes · clear the path</span>
        <span v-else>{{ stats.homes }} {{ stats.homes === 1 ? 'home' : 'homes' }} in reach</span>
        <span v-if="stats.reserved">{{ stats.reserved }} reserved</span>
      </div>
    </template>
    <div class="actions" :class="{ digest }">
      <div v-for="group in groups" :key="String(group.load)" class="group">
        <span v-if="digest">{{ group.load ? 'Load 1' : 'Take 1' }}</span>
        <button
          v-for="item in group.items"
          :key="item"
          type="button"
          :disabled="pending || !production.ready || !available(item, group.load)"
          :aria-label="(group.load ? 'Load' : 'Take') + ' 1 ' + item.replace('_', ' ')"
          @click="move(item, group.load)"
        >
          <b v-if="digest"><ResourceItemIcon :item="item" decorative />{{ stored(item) }}</b>
          <template v-if="digest">{{ item === 'spoiled_food' ? 'waste' : item }}</template>
          <template v-else
            ><ResourceItemIcon :item="item" decorative />{{
              group.load ? 'Load 1' : item === 'spoiled_food' ? 'Take waste' : 'Take 1'
            }}</template
          >
        </button>
      </div>
    </div>
    <span class="warning" role="status" v-if="error">{{ error }}</span>
  </section>
</template>
<style scoped>
.food-station {
  display: grid;
  gap: 9px;
  font-size: 14px;
  color: #c5dae4;
}
.row,
.group,
.actions,
.group span,
.group button {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.food-station .row {
  justify-content: space-between;
  width: 100%;
}
strong {
  color: #f3fcff;
}
progress {
  width: 100%;
  height: 8px;
  accent-color: #81eac7;
}
.group span {
  font-size: 14px;
}
.digest .group {
  display: grid;
  grid-template-columns: 50px repeat(3, minmax(0, 1fr));
  width: 100%;
}
.digest .group:last-child {
  grid-template-columns: 50px repeat(2, minmax(0, 1fr));
}
.food-station .digest button {
  flex-direction: column;
  padding: 5px 2px;
  gap: 2px;
}
.digest b {
  display: flex;
  align-items: center;
  gap: 6px;
}
.group button {
  min-height: 44px;
  padding: 5px 9px;
  font-size: 14px;
  flex-wrap: nowrap;
  white-space: nowrap;
}
.group b {
  color: #99f6d8;
}
.group img {
  width: 22px;
  height: 22px;
}
.food-station .warning {
  color: #ffcc92;
}
.food-station .group button:disabled {
  cursor: default;
  color: #abc1cd;
  opacity: 1;
  background: #122431;
  border-color: #344956;
}
.group button:enabled {
  border-color: #75d7c0;
}
</style>

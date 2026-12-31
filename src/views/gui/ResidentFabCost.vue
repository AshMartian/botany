<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { fabCosts, fabSpare } from '@/models/building/ResidentFabs';
import type { Furnishing } from '@/models/building/InteriorLayout';
import { STORAGE_ACCESS_RADIUS } from '@/models/machines/MaterialAccess';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMaterialStore } from '@/stores/materialStore';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import ResourceItemIcon from './ResourceItemIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
const props = defineProps<{
  named?: boolean;
  kind?: Furnishing;
  siteId?: string;
  cost?: Record<string, number>;
}>();
const materials = useMaterialStore(),
  buildings = useBuildingStore();
const spare = computed(() => {
  if (!props.kind || !props.siteId) return 0;
  const site = buildings.placedBuildings.find((s) => s.id === props.siteId);
  return site ? fabSpare(site, props.kind) : 0;
});
const bill = computed(() => {
  const site = buildings.placedBuildings.find((s) => s.id === props.siteId);
  return props.cost ?? (props.kind ? fabCosts(site?.fabPricing)[props.kind] : {});
});
const rows = computed(() =>
  Object.entries(bill.value).map(([name, n]) => ({ name, n, have: materials.count(name) }))
);
const production = useProductionStore(),
  pending = ref(false),
  error = ref('');
const plan = computed(() =>
  !spare.value && rows.value.some((r) => r.have < r.n)
    ? production.supplyPlan(bill.value)
    : undefined
);
const queueable = computed(
  () =>
    plan.value &&
    !plan.value.issues.length &&
    !plan.value.request &&
    (plan.value.planned.length || plan.value.canHaul)
);
watch(bill, () => {
  error.value = '';
});
async function queue() {
  if (!queueable.value || pending.value) return;
  pending.value = true;
  const cost = bill.value;
  error.value = '';
  try {
    const ok = await production.queueSupply(cost);
    if (!ok && bill.value === cost) error.value = production.message;
  } finally {
    pending.value = false;
  }
}
</script>
<template>
  <div class="fab" :class="{ named }" data-testid="fab-cost">
    <span v-if="spare || !rows.length" title="Removed pieces stay at this building for future use"
      ><WorldBuildIcon name="undo" />Reuse {{ spare || '' }} · no charge</span
    >
    <template v-else>
      <span
        v-for="r in rows"
        :key="r.name"
        :class="{ short: r.have < r.n }"
        :title="r.name + ' · ' + r.have + ' available · ' + r.n + ' needed'"
        :aria-label="r.name + ' · ' + r.have + ' available · ' + r.n + ' needed'"
      >
        <ResourceItemIcon :item="r.name" decorative />{{ named ? getItemDisplayName(r.name) : '' }}
        {{ r.have }} / {{ r.n }}
      </span>
      <label
        ><input type="checkbox" v-model="materials.useStorage" />Storage ·
        {{ STORAGE_ACCESS_RADIUS }} m</label
      >
      <template v-if="plan">
        <button v-if="queueable" type="button" :disabled="pending" @click="queue">
          <WorldBuildIcon name="rover" />{{
            plan.planned.length ? 'Queue missing materials' : 'Start hauling'
          }}
        </button>
        <span v-else class="status" :class="{ short: plan.issues.length }">{{
          plan.issues[0] ||
          (plan.request
            ? 'Delivery queued'
            : plan.collect.length
              ? 'Collect from machine'
              : 'Production queued')
        }}</span>
        <span v-if="error" role="alert" class="short">{{ error }}</span>
      </template>
    </template>
  </div>
</template>
<style scoped>
.fab,
.fab span,
.fab label {
  display: flex;
  gap: 5px;
  align-items: center;
  flex-wrap: wrap;
}
.fab {
  font-size: 13px;
  gap: 4px 10px;
  color: #b9f9e8;
}
.fab .resource-item-icon {
  width: 24px;
  height: 24px;
}
.fab label {
  cursor: pointer;
  min-height: 44px;
  color: #c4d8df;
}
.fab input {
  accent-color: #70eddb;
}
.fab button {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
}
.named button {
  padding: 6px 10px;
  font: inherit;
  background: #18394c;
  border-radius: 6px;
  border: 1px solid #42677a;
  color: #def3ff;
  cursor: pointer;
}
.named button:disabled {
  opacity: 0.65;
}
.fab .status {
  overflow-wrap: anywhere;
}
.short {
  color: #ffc48e;
}
</style>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useProductionStore } from '@/stores/productionStore';
import { getItemDisplayName as name } from '@/models/inventory/ItemIconRegistry';
import { useInventoryStore } from '@/stores/inventoryStore';
import { recipeInputs } from '@/models/machines/Production';
import WorldBuildIcon from './WorldBuildIcon.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import FlowGlyph from './FlowGlyph.vue';
const props = defineProps<{
  cost: Record<string, number>;
  existing?: ReturnType<ReturnType<typeof useProductionStore>['supplyPlan']>;
  missing: { id: string; missing: number }[];
  selected: string;
  siteName: (id: string) => string | undefined;
  disabled?: boolean;
}>();
defineEmits<{ queue: []; close: [] }>();
const production = useProductionStore();
// Preview a new site, including other blueprints' reservations. The transaction
// quotes the actual route again and owns all scheduling and dispatch.
const report = computed(() => props.existing ?? production.supplyPlan(props.cost, undefined, null));
const inventory = useInventoryStore();
const panel = ref<HTMLElement>();
onMounted(() => panel.value?.scrollIntoView?.({ block: 'nearest' }));
const warning = computed(() => {
  const r = report.value;
  if (r.issues.length) return r.issues[0];
  const blocked = r.steps.find((s) => /paused|power|full|level/i.test(s.status));
  if (blocked) return props.siteName(blocked.id) + ' · ' + blocked.status;
  if (!r.rover) return 'No free Terr-D within 80 m. Deliver by hand or add a rover.';
  const packPickup = inventory.items.some(
    (i) =>
      r.goal[i.id] ||
      r.steps.some((job) =>
        job.stage === 'planned' ? recipeInputs(job.recipeId)[i.id] : job.load[i.id]
      )
  );
  if (packPickup && !r.stores.length)
    return 'Pack pickup needs an enabled Storage Zone within 80 m.';
  if (packPickup && r.storageFull) return 'Storage full · no room to stage pack items.';
  return '';
});
</script>
<template>
  <section
    ref="panel"
    class="dispatch"
    aria-label="Automatic connection"
    data-testid="line-dispatch"
  >
    <header>
      <strong>Supply this connection</strong>
      <button type="button" aria-label="Close supply preview" @click="$emit('close')">
        <WorldBuildIcon name="cancel" />
      </button>
    </header>
    <div class="bill">
      Missing
      <span v-for="row in missing" :key="row.id" :class="{ chosen: row.id === selected }">
        <ResourceItemIcon :item="row.id" decorative />{{ row.missing }} {{ name(row.id) }}
      </span>
    </div>
    <template v-if="!report.issues.length">
      <div v-for="(job, i) in report.steps" :key="i" class="job">
        <WorldBuildIcon name="assembler" /><span
          >{{ siteName(job.id) }} · {{ job.stage === 'planned' ? 'Make' : 'Queued' }}
          {{ job.amount }} {{ name(job.item)
          }}<small v-if="job.surplus">{{ job.surplus }} extra</small></span
        >
      </div>
      <div v-for="(n, item) in report.gather" :key="item" class="warning">
        <ResourceItemIcon :item="String(item)" decorative />Need {{ n }} {{ item }}
      </div>
      <div v-if="!report.steps.length"><WorldBuildIcon name="cargo" />Use existing stock</div>
      <div v-if="report.rover && !warning">
        <WorldBuildIcon name="rover" />Terr-D <FlowGlyph kind="go" decorative /> Auto-connect
      </div>
    </template>
    <div v-if="warning" class="warning" role="status">
      <WorldBuildIcon name="warning" />{{ warning }}
    </div>
    <slot />
    <button
      type="button"
      v-if="!existing || !report.issues.length"
      class="primary"
      data-testid="dispatch-line"
      :disabled="disabled"
      @click="$emit('queue')"
    >
      <WorldBuildIcon name="supply" />{{
        existing && !report.planned.length
          ? 'Refresh delivery'
          : report.issues.length
            ? 'Plan connection'
            : report.rover && !warning
              ? 'Queue & deliver'
              : 'Queue connection'
      }}
    </button>
  </section>
</template>
<style scoped>
.dispatch {
  flex: 1 0 100%;
  box-sizing: border-box;
  background: #0a202f;
  border: 1px solid #406275;
  border-radius: 9px;
  padding: 0 10px 10px;
  display: grid;
  gap: 6px;
  color: #deeff9;
  font: 13px system-ui;
}
header,
div,
span,
button {
  display: flex;
  align-items: center;
  gap: 7px;
}
header {
  justify-content: space-between;
}
button {
  min-width: 44px;
  min-height: 44px;
  justify-content: center;
}
header button {
  border: none;
  background: transparent;
  color: inherit;
  padding: 0;
}
.bill {
  flex-wrap: wrap;
}
.bill span {
  border-radius: 6px;
  background: #152f41;
  padding: 4px 7px;
}
.bill .chosen {
  color: #ffc78b;
}
.dispatch :deep(img) {
  width: 24px;
  height: 24px;
}
.job span {
  display: inline;
}
.job small {
  display: inline-block;
  color: #80efd4;
  margin-left: 6px;
}
svg {
  width: 18px;
  height: 18px;
  flex: none;
}
.warning {
  color: #ffc68c;
}
.primary {
  background: #89e5f6;
  border: 1px solid #94efff;
  border-radius: 7px;
  font-weight: 700;
  color: #082132;
}
</style>

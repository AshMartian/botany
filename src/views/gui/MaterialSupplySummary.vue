<script setup lang="ts">
import WorldBuildIcon from './WorldBuildIcon.vue';
import InfoTooltip from './InfoTooltip.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import { ref, getCurrentInstance } from 'vue';
import { useMaterialQuote } from './useMaterialQuote';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { useMaterialStore } from '@/stores/materialStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
const props = defineProps<{ cost: Record<string, number>; compact?: boolean }>();
const materials = useMaterialStore(),
  buildings = useBuildingStore(),
  colony = useColonyStore();
const expanded = ref(false);
const contentId = `supply-breakdown-${getCurrentInstance()?.uid ?? 'world'}`;
const { snapshot, rows } = useMaterialQuote(() => props.cost);
function sourceName(id: string) {
  const site = buildings.placedBuildings.find((s) => s.id === id);
  return (
    colony.data.names[id] ||
    (site && BuildRegistry.getById(site.blueprintId)?.name) ||
    'Storage Zone'
  );
}
</script>
<template>
  <section
    v-if="!compact || rows.length"
    class="material-summary"
    aria-label="Construction supply"
    data-testid="material-supply-summary"
  >
    <header class="supply-heading">
      <span>Construction supply · {{ snapshot.radius }} m</span
      ><InfoTooltip
        label="Supply information"
        :text="
          materials.useStorage
            ? 'Building uses your pack first, then eligible storage within ' +
              snapshot.radius +
              ' m. Cargo in transit is unavailable. Quantities are checked again when you build.'
            : 'Only your pack counts. Collect missing supplies from storage before building.'
        "
      />
    </header>
    <div v-if="compact" class="supply-overview">
      <article
        v-for="row in rows"
        :key="row.name"
        class="supply-material"
        :data-resource="row.name"
      >
        <div class="resource-heading">
          <ResourceItemIcon :item="row.name" decorative /><strong>{{ row.name }}</strong
          ><span :class="row.missing ? 'short' : 'funded'"
            >{{ row.needed - row.missing }} / {{ row.needed }} required</span
          >
        </div>
        <div
          class="funding-meter"
          role="progressbar"
          :aria-label="row.name + ' construction funding'"
          :aria-valuenow="row.needed - row.missing"
          :aria-valuemin="0"
          :aria-valuemax="row.needed"
        >
          <span
            class="pack-funding"
            :style="{ width: (row.needed ? (row.packAllocated / row.needed) * 100 : 0) + '%' }"
          ></span
          ><span
            class="storage-funding"
            :style="{ width: (row.needed ? (row.storageAllocated / row.needed) * 100 : 0) + '%' }"
          ></span>
        </div>
        <div v-if="expanded || row.missing" class="supply-quantities">
          <span>{{ row.available }} available</span
          ><b v-if="row.missing" class="short">Missing {{ row.missing }} {{ row.name }}</b
          ><b v-else class="funded">Funded</b>
        </div>
        <div v-if="expanded" class="allocated">
          <span>Pack · {{ row.packAllocated }} allocated</span
          ><span>Storage · {{ row.storageAllocated }} allocated</span>
        </div>
      </article>
      <button
        type="button"
        class="supply-toggle"
        :aria-expanded="expanded"
        :aria-controls="contentId"
        @click="expanded = !expanded"
      >
        <WorldBuildIcon name="cargo" />{{ expanded ? 'Hide materials' : 'Materials' }}
        <span v-if="!expanded && rows.some((row) => row.storageAllocated)" class="storage-note">
          · Uses storage
        </span>
        <span v-if="!expanded && rows.length" class="mini-bill">
          <span v-for="row in rows" :key="row.name" :class="{ short: row.missing }">
            <ResourceItemIcon :item="row.name" />{{ row.needed - row.missing }}/{{ row.needed }}
          </span>
        </span>
      </button>
    </div>
    <div v-show="!compact || expanded" :id="contentId">
      <table>
        <caption>
          {{
            compact ? 'Available stock' : 'Construction supply · ' + snapshot.radius + ' m'
          }}
        </caption>
        <thead>
          <tr>
            <th scope="col">Material</th>
            <th scope="col">Pack</th>
            <th scope="col">Storage</th>
            <th scope="col">Need</th>
            <th scope="col">Missing</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.name" :class="{ short: row.missing > 0 }">
            <th scope="row"><ResourceItemIcon :item="row.name" decorative />{{ row.name }}</th>
            <td>{{ row.personal }}</td>
            <td>{{ row.storage }}</td>
            <td>{{ row.needed }}</td>
            <td>{{ row.missing }}</td>
          </tr>
        </tbody>
      </table>
      <details v-if="materials.useStorage">
        <summary>Eligible Storage Zones ({{ snapshot.sources.length }})</summary>
        <ul v-if="snapshot.sources.length">
          <li v-for="source in snapshot.sources" :key="source.id">
            {{ sourceName(source.id) }} · {{ source.distance.toFixed(0) }} m
          </li>
        </ul>
        <span v-else class="empty">No eligible zones</span>
      </details>
      <span v-else class="empty">Pack only</span>
    </div>
  </section>
</template>
<style scoped>
.mini-bill {
  display: none;
}
.material-summary {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}
.supply-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: #abc6d0;
  font-size: 12px;
}
.supply-overview {
  display: grid;
  gap: 12px;
}
.supply-material {
  display: grid;
  gap: 7px;
}
.resource-heading {
  display: flex;
  gap: 8px;
  align-items: center;
  min-width: 0;
}
.resource-heading :deep(img) {
  width: 30px;
  height: 30px;
}
.resource-heading strong {
  color: #e5f1f6;
  font-size: 13px;
}
.resource-heading > span {
  margin-left: auto;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.funding-meter {
  display: flex;
  height: 7px;
  border-radius: 5px;
  overflow: hidden;
  background: #203b49;
}
.pack-funding {
  background: #79e4fb;
}
.storage-funding {
  background: #efbf82;
}
.supply-quantities,
.allocated {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 5px 8px;
  font: 12px/1.4 system-ui;
  font-variant-numeric: tabular-nums;
}
.supply-quantities {
  color: #c1d7e0;
}
.allocated {
  color: #abc6d0;
}
.storage-note {
  color: #efbf82;
}
.funded {
  color: #91dbb8;
  font-weight: 500;
}
.short {
  color: #ffb5a4;
}
.supply-toggle {
  width: fit-content;
  max-width: 100%;
  justify-self: start;
  text-align: left;
  font-size: 12px;
}
table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: 11px;
  margin-top: 10px;
}
caption {
  text-align: left;
  color: #9cecff;
  font-weight: 500;
  margin-bottom: 5px;
}
th,
td {
  border-bottom: 1px solid #345361;
  padding: 5px 3px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
th:first-child {
  width: 32%;
  text-align: left;
}
th :deep(img) {
  width: 22px;
  height: 22px;
  display: inline-block;
  vertical-align: middle;
  margin-right: 3px;
}
summary {
  cursor: pointer;
  min-height: 44px;
  display: flex;
  align-items: center;
  font-size: 12px;
  color: #abc6d0;
}
ul {
  padding-left: 20px;
  margin: 4px 0;
  font-size: 12px;
}
.empty {
  font-size: 12px;
  color: #abc6d0;
}
</style>

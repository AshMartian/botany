<script setup lang="ts">
import WorldBuildIcon from './WorldBuildIcon.vue';
import InfoTooltip from './InfoTooltip.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import { computed, ref, getCurrentInstance } from 'vue';
import { materialId } from '@/models/machines/MaterialAccess';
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
const snapshot = computed(() => materials.accessSnapshot(props.cost));
const rows = computed(() =>
  Object.entries(props.cost).map(([name, needed]) => {
    const id = materialId(name);
    return {
      name,
      needed,
      personal: snapshot.value.personal[id] ?? 0,
      storage: snapshot.value.storage[id] ?? 0,
      missing: snapshot.value.missing[id] ?? 0,
      available: snapshot.value.available[id] ?? 0,
      packAllocated: Math.min(snapshot.value.personal[id] ?? 0, needed),
      storageAllocated: Math.min(
        snapshot.value.storage[id] ?? 0,
        Math.max(0, needed - (snapshot.value.personal[id] ?? 0))
      ),
    };
  })
);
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
            ? 'Allocate your pack first, then eligible Storage Zones within ' +
              snapshot.radius +
              ' m. Cargo in transit is unavailable. Quantities are checked again when you build.'
            : 'Nearby storage is off. Construction uses your pack only; stored and in-transit cargo cannot fund this quote.'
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
          ><span>{{ row.needed - row.missing }} / {{ row.needed }} required</span>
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
        <div class="supply-quantities">
          <span>{{ row.available }} available</span
          ><b v-if="row.missing" class="short">Missing {{ row.missing }} {{ row.name }}</b
          ><b v-else class="funded">Funded</b>
        </div>
        <div class="allocated">
          <span>Pack · {{ row.packAllocated }} allocated</span
          ><span>Storage · {{ row.storageAllocated }} allocated</span>
        </div>
      </article>
      <div
        class="supply-flow"
        role="img"
        aria-label="Construction funding sources: pack first, then eligible nearby storage."
      >
        <div><WorldBuildIcon name="pack" /><small>Pack</small></div>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M0 12h21m-5-5 5 5-5 5" /></svg>
        <div><WorldBuildIcon name="structures" /><small>Build</small></div>
        <svg class="reverse" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M0 12h21m-5-5 5 5-5 5" />
        </svg>
        <div :class="{ inactive: !materials.useStorage }">
          <WorldBuildIcon name="cargo" /><small>Storage</small>
        </div>
      </div>
      <button
        type="button"
        class="supply-toggle"
        :aria-expanded="expanded"
        :aria-controls="contentId"
        @click="expanded = !expanded"
      >
        <WorldBuildIcon name="supply" />{{ expanded ? 'Hide supply details' : 'Supply details' }} ·
        {{ snapshot.sources.length }} zones
      </button>
    </div>
    <div v-show="!compact || expanded" :id="contentId">
      <table>
        <caption>
          Construction supply ·
          {{
            snapshot.radius
          }}
          m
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
  color: #abc6d0;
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
.funded {
  color: #91dbb8;
  font-weight: 500;
}
.short {
  color: #ffb5a4;
}
.supply-flow {
  display: grid;
  grid-template-columns: 1fr 25px 1fr 25px 1fr;
  align-items: center;
  gap: 3px;
  padding: 7px 0;
  border-block: 1px solid #345361;
}
.supply-flow > div {
  display: grid;
  justify-items: center;
  gap: 4px;
  color: #abc6d0;
}
.supply-flow > svg {
  width: 100%;
  fill: none;
  stroke: #79e4fb;
  stroke-width: 1.6;
}
.supply-flow > div:last-child {
  color: #efbf82;
}
.supply-flow .reverse {
  transform: rotate(180deg);
  stroke: #efbf82;
}
.supply-flow .inactive {
  opacity: 0.4;
}
.supply-flow small {
  font-size: 11px;
}
.supply-toggle {
  width: 100%;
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

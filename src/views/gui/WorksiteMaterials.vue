<script setup lang="ts">
import { computed } from 'vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { worksiteTarget } from './hubNavigation';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import type { DeliveryRow } from '@/models/machines/WorksiteDelivery';
import { useItemTooltip } from './useItemTooltip';
import ItemTooltip from './ItemTooltip.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';

const props = defineProps<{
  rows: DeliveryRow[];
  siteId?: string;
  packOnly?: boolean;
  inline?: boolean;
}>();
const emit = defineEmits<{ preview: [item: string] }>();
const { tip, show, hide } = useItemTooltip();
const hovered = computed(() => props.rows.find((row) => row.item === tip.value?.key));
defineExpose({ openMaterial });
const storage = computed(() => props.rows.some((row) => row.send > row.pack));

function openMaterial(row: DeliveryRow) {
  if (!props.siteId || row.need <= row.send) return;
  const buildings = useBuildingStore();
  if (buildings.isBuildModeActive || buildings.isPlacing) return;
  worksiteTarget.value = { siteId: props.siteId, item: row.item, packOnly: !!props.packOnly };
  if (buildings.worldBuild) buildings.isBuildModeActive = true;
  else buildings.enterBuildMode();
}
</script>

<template>
  <div v-if="rows.length" class="delivery-preview">
    <table aria-label="Remaining materials and next deposit">
      <thead>
        <tr>
          <th scope="col">Item</th>
          <th scope="col">Need</th>
          <th scope="col">Pack</th>
          <th scope="col" v-if="storage">Depot</th>
          <th scope="col">Send</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.item" :data-material="row.item">
          <th scope="row" :aria-label="getItemDisplayName(row.item)">
            <button
              v-if="siteId && row.need > row.send"
              class="material recipe-link"
              type="button"
              :aria-haspopup="inline ? undefined : 'dialog'"
              :aria-label="
                (inline ? 'Review delivery for ' : 'How to make ') +
                getItemDisplayName(row.item) +
                ' · missing ' +
                (row.need - row.send)
              "
              @pointerdown.stop="show($event, row.item)"
              @pointerenter="show($event, row.item)"
              @pointerleave="hide"
              @focus="show($event, row.item)"
              @blur="hide"
              @click.stop="
                hide();
                inline ? emit('preview', row.item) : openMaterial(row);
              "
            >
              <ResourceItemIcon :item="row.item" decorative />
              <span class="name">{{ getItemDisplayName(row.item) }}</span>
              <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
                <path d="M4 2l4 4-4 4" stroke="currentColor" stroke-width="1.6" fill="none" />
              </svg>
            </button>
            <span v-else class="material">
              <ResourceItemIcon :item="row.item" decorative />
              <span class="name">{{ getItemDisplayName(row.item) }}</span>
            </span>
          </th>
          <td class="need">{{ row.need }}</td>
          <td>{{ row.pack }}</td>
          <td v-if="storage">{{ row.depot }}</td>
          <td class="send" :class="{ available: row.send > 0 }">{{ row.send || '–' }}</td>
        </tr>
      </tbody>
    </table>
    <ItemTooltip
      v-if="tip && hovered"
      :target-rect="tip.rect"
      show
      :entry="{
        id: hovered.item,
        name: getItemDisplayName(hovered.item),
        quantity: hovered.need,
        description:
          hovered.need -
          hovered.send +
          ' missing · ' +
          (inline ? 'Review delivery' : 'View recipe'),
      }"
    />
  </div>
</template>
<style scoped>
.delivery-preview {
  container-type: inline-size;
  min-width: 0;
  text-transform: none;
  letter-spacing: normal;
}
table {
  width: 100%;
  border-spacing: 0;
  color: #e6f4fa;
  font:
    500 13px/1.2 system-ui,
    sans-serif;
  font-variant-numeric: tabular-nums;
}
th,
td {
  padding: 2px 4px;
  font-weight: inherit;
  text-align: center;
}
th:first-child {
  text-align: left;
}
thead th {
  color: #aed0dd;
  font-size: 11px;
  font-weight: 600;
  padding-bottom: 4px;
  border-bottom: 1px solid #bcecff28;
}
.material {
  display: flex;
  align-items: center;
  gap: 6px;
}
.delivery-preview .recipe-link {
  min-width: 44px;
  min-height: 44px;
  max-width: 100%;
  padding: 3px 5px;
  gap: 4px;
  color: #a3efff;
  pointer-events: auto;
  touch-action: manipulation;
  user-select: none;
  -webkit-touch-callout: none;
  cursor: pointer;
  text-align: left;
  font: inherit;
  border-radius: 7px;
  border: 1px solid #7ee0fa50;
  background: #24506765;
}
.recipe-link:is(:hover, :focus-visible) {
  outline: 2px solid #84eaff;
  background: #25536b;
}
.recipe-link svg {
  flex-shrink: 0;
}
.material img {
  width: 22px;
  height: 22px;
  border-radius: 5px;
  object-fit: contain;
}
.name {
  overflow-wrap: anywhere;
}
.need {
  color: #ffd495;
}
.send {
  color: #a1bccb;
  background: #93fff508;
}
.send.available {
  background: #79f8cd20;
  color: #a1ffe1;
  font-weight: 700;
}
tbody tr:last-child .send {
  border-radius: 0 0 6px 6px;
}
@container (max-width: 288px) {
  .name {
    display: none;
  }
  th,
  td {
    padding: 2px;
  }
  th:first-child {
    text-align: center;
  }
  .material {
    margin: auto;
    justify-content: center;
  }
  table {
    font-size: 12px;
  }
}
@container (max-width: 182px) {
  thead th {
    font-size: 10px;
  }
  th,
  td {
    padding-inline: 1px;
  }
}
</style>

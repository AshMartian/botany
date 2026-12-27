<script setup lang="ts">
import { computed } from 'vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import { useInventoryStore } from '@/stores/inventoryStore';
import { storageGroup, STORAGE_GROUPS } from '@/models/machines/StoragePresentation';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{
  stock?: Record<string, number>;
  allowed: string[];
  selected: string;
  storage: boolean;
}>();
defineEmits<{ select: [id: string] }>();
const inventory = useInventoryStore();
const shelves = computed(() => {
  const pack: Record<string, number> = {};
  for (const item of inventory.items) pack[item.id] = (pack[item.id] ?? 0) + item.quantity;
  return [
    {
      id: 'here',
      label: props.storage ? 'In storage' : 'In buffer',
      list: props.storage ? 'Available storage inventory' : 'Available buffer inventory',
      empty: props.storage
        ? 'Storage empty. Load materials from your inventory or send a Terr-D delivery.'
        : 'Buffer empty',
      items: props.stock ?? {},
    },
    {
      id: 'pack',
      label: 'In your pack',
      list: 'Transferable inventory',
      empty: 'No compatible items in your pack.',
      items: pack,
    },
  ].map((shelf) => ({
    ...shelf,
    items: props.allowed
      .filter((id) => shelf.items[id] > 0)
      .map((id) => ({
        id,
        quantity: shelf.items[id],
        name: getItemDisplayName(id),
        tone: STORAGE_GROUPS.find((g) => g.id === storageGroup(id))?.color,
      })),
  }));
});
</script>
<template>
  <div class="racks" data-testid="stock-view">
    <section v-for="shelf in shelves" :key="shelf.id">
      <strong
        ><WorldBuildIcon :name="shelf.id === 'here' ? 'cargo' : 'pack'" />{{ shelf.label }}</strong
      >
      <ul v-if="shelf.items.length" :aria-label="shelf.list">
        <li v-for="item in shelf.items" :key="item.id">
          <button
            type="button"
            :aria-pressed="selected === item.id"
            :data-testid="'stock-' + shelf.id + '-' + item.id"
            @click="$emit('select', item.id)"
          >
            <ResourceItemIcon :item="item.id" decorative :style="{ borderColor: item.tone }" />
            <span>{{ item.name }}</span>
            <b>{{ item.quantity }}</b>
          </button>
        </li>
      </ul>
      <p v-else>{{ shelf.empty }}</p>
    </section>
  </div>
</template>
<style scoped>
.racks {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 264px), 1fr));
  gap: 10px;
  font-size: 13px;
  color: #d9eff8;
  min-width: 0;
}
.racks section {
  background: #0d2534;
  padding: 8px;
  border: 1px solid #305066;
  border-radius: 8px;
  min-width: 0;
}
.racks strong {
  display: flex;
  gap: 6px;
  align-items: center;
  color: #b3ddeb;
  margin-bottom: 6px;
}
.racks p {
  margin: 0;
  color: #a9c4d1;
}
.racks ul {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: 5px;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 154px), 1fr));
}
.racks li {
  min-width: 0;
}
.racks li button {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr) auto;
  text-align: left;
  align-items: center;
  width: 100%;
  min-height: 44px;
  border: 1px solid #416279;
  color: inherit;
  background: #173445;
  border-radius: 5px;
  font: inherit;
  padding: 5px 7px;
  gap: 6px;
  box-sizing: border-box;
  cursor: pointer;
  white-space: normal;
  overflow-wrap: anywhere;
}
.racks img {
  border-bottom: 2px solid;
  width: 28px;
  height: 28px;
  border-radius: 4px;
}
.racks b {
  font-variant-numeric: tabular-nums;
  color: #a5efff;
}
.racks button[aria-pressed='true'],
.racks button:hover {
  border-color: #80e4fa;
  background: #204b60;
}
.racks button:focus-visible {
  outline: 2px solid #ffc580;
}
</style>

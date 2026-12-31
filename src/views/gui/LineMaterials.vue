<script setup lang="ts">
import { useMaterialQuote } from './useMaterialQuote';
import { useMaterialStore } from '@/stores/materialStore';
import { STORAGE_ACCESS_RADIUS } from '@/models/machines/MaterialAccess';
import { computed } from 'vue';
import InventoryTile from './InventoryTile.vue';
import ItemTooltip from './ItemTooltip.vue';
import { useItemTooltip } from './useItemTooltip';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{
  cost: Record<string, number>;
  interactive?: boolean;
  pending?: boolean;
  selected?: string;
}>();
defineEmits<{ preview: [id: string] }>();
const { tip, show, hide } = useItemTooltip();
const materials = useMaterialStore();
const { rows } = useMaterialQuote(() => props.cost);
const missing = computed(() => rows.value.filter((row) => row.missing > 0));
const entry = computed(() => {
  const row = rows.value.find((row) => row.id === tip.value?.key);
  return (
    row && {
      id: row.id,
      name: row.name,
      quantity: row.needed,
      description:
        row.personal +
        ' in pack · ' +
        row.storage +
        ' in storage' +
        (row.missing && props.interactive ? ' · Preview automatic delivery' : ''),
    }
  );
});
</script>
<template>
  <section class="line-materials" aria-label="Connection materials" data-testid="line-materials">
    <div class="requirements" aria-live="polite">
      <component
        :is="row.missing && interactive ? 'button' : 'div'"
        v-for="row in rows"
        :key="row.id"
        :data-material="row.id"
        :class="{ short: row.missing }"
        :aria-expanded="row.missing && interactive ? selected === row.id : undefined"
        :aria-label="
          row.missing && interactive
            ? 'Queue ' + row.missing + ' ' + row.name + ' for connection'
            : undefined
        "
        @pointerdown="show($event, row.id)"
        @pointerenter="show($event, row.id)"
        @pointerleave="hide"
        @focus="show($event, row.id)"
        @blur="hide"
        @click="
          hide();
          row.missing && interactive && $emit('preview', row.id);
        "
      >
        <InventoryTile
          :id="row.id"
          :name="row.name"
          :quantity="row.missing || row.needed"
          decorative
        />
        <span
          ><b>{{ row.name }} · {{ row.needed - row.missing }}/{{ row.needed }}</b>
          <small
            ><WorldBuildIcon :name="row.missing ? (interactive ? 'add' : 'warning') : 'check'" />{{
              row.missing ? 'Missing ' + row.missing : 'Ready'
            }}</small
          ></span
        >
      </component>
      <ItemTooltip v-if="tip && entry" :entry="entry" :target-rect="tip.rect" show />
      <small v-if="!rows.length"><WorldBuildIcon name="check" />No extra materials</small>
    </div>
    <label v-if="rows.length"
      ><input type="checkbox" v-model="materials.useStorage" :disabled="pending" />Nearby storage ·
      {{ STORAGE_ACCESS_RADIUS }} m</label
    >
    <slot :missing="missing" />
  </section>
</template>
<style scoped>
.line-materials {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  min-width: 0;
  font: 13px system-ui;
}
.requirements {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(122px, 100%), 1fr));
  gap: 6px;
  flex-basis: 100%;
}
.requirements > :is(button, div) {
  text-align: left;
  font: inherit;
  justify-content: flex-start;
  display: flex;
  gap: 7px;
  align-items: center;
  border-radius: 7px;
  padding: 6px;
  background: #103338;
  border: 1px solid #2a655c;
  color: #dbf3f9;
}
.requirements .short {
  border-color: #885831;
  background: #362a22;
}
.requirements button {
  -webkit-touch-callout: none;
  user-select: none;
  cursor: pointer;
  min-height: 48px;
}
.requirements button:is(:hover, :focus-visible, [aria-expanded='true']) {
  border-color: #ffc787;
  box-shadow: inset 0 0 0 1px #ffc787;
}
.requirements .item-image-container {
  width: 38px;
  height: 38px;
  flex: none;
}
small,
label {
  display: flex;
  align-items: center;
  gap: 5px;
  color: #7beaca;
  font: 600 12px system-ui;
}
small svg {
  width: 15px;
  height: 15px;
}
.short small {
  color: #ffc58a;
}
label {
  font-weight: 400;
  color: #c3d9e6;
  cursor: pointer;
  min-height: 44px;
}
input {
  width: 18px;
  height: 18px;
  accent-color: #6cd6ed;
}
</style>

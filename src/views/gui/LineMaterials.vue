<script setup lang="ts">
import { useMaterialQuote } from './useMaterialQuote';
import { useMaterialStore } from '@/stores/materialStore';
import { STORAGE_ACCESS_RADIUS } from '@/models/machines/MaterialAccess';
import ResourceItemIcon from './ResourceItemIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{ cost: Record<string, number> }>();
const materials = useMaterialStore();
const { rows } = useMaterialQuote(() => props.cost);
</script>
<template>
  <section class="line-materials" aria-label="Connection materials" data-testid="line-materials">
    <div class="requirements" aria-live="polite">
      <div
        v-for="row in rows"
        :key="row.id"
        :data-material="row.id"
        :class="{ short: row.missing }"
        :title="row.personal + ' in pack · ' + row.storage + ' in nearby storage'"
      >
        <ResourceItemIcon :item="row.id" decorative />
        <span
          ><b>{{ row.name }} · {{ row.needed - row.missing }}/{{ row.needed }}</b>
          <small
            ><WorldBuildIcon :name="row.missing ? 'warning' : 'check'" />{{
              row.missing ? 'Missing ' + row.missing : 'Ready'
            }}</small
          ></span
        >
      </div>
      <small v-if="!rows.length"><WorldBuildIcon name="check" />No extra materials</small>
    </div>
    <label v-if="rows.length"
      ><input type="checkbox" v-model="materials.useStorage" />Nearby storage ·
      {{ STORAGE_ACCESS_RADIUS }} m</label
    >
    <slot />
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
.requirements > div {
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
.requirements img {
  width: 32px;
  height: 32px;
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

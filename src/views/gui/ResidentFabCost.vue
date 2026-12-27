<script setup lang="ts">
import {computed} from 'vue';
import {fabRecipes,fabSpare} from '@/models/building/ResidentFabs';
import type {Furnishing} from '@/models/building/InteriorLayout';
import {useBuildingStore} from '@/stores/buildingStore';
import {useMaterialStore} from '@/stores/materialStore';
import ResourceItemIcon from './ResourceItemIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
const props=defineProps<{kind?:Furnishing;siteId?:string;cost?:Record<string,number>}>();
const materials=useMaterialStore(),buildings=useBuildingStore();
const spare=computed(()=>{
  if(!props.kind||!props.siteId)return 0;
  const site=buildings.placedBuildings.find(s=>s.id===props.siteId);
  return site?fabSpare(site,props.kind):0;
});
const bill=computed(()=>props.cost??(props.kind?fabRecipes[props.kind]:{}));
const rows=computed(()=>Object.entries(bill.value).map(([name,n])=>({name,n,have:materials.count(name)})));
</script>
<template>
<div class="fab" data-testid="fab-cost">
  <span v-if="spare || !rows.length" title="Removed pieces stay at this building for future use"><WorldBuildIcon name="undo"/>Reuse {{spare||''}} · no charge</span>
  <template v-else>
    <span v-for="r in rows" :key="r.name" :class="{short:r.have<r.n}" :title="r.name+' · '+r.have+' available · '+r.n+' needed'" :aria-label="r.name+' · '+r.have+' available · '+r.n+' needed'">
      <ResourceItemIcon :item="r.name" decorative />{{r.have}} / {{r.n}}
    </span>
    <label><input type="checkbox" v-model="materials.useStorage"/>Storage · 300 m</label>
  </template>
</div>
</template>
<style scoped>
.fab,.fab span,.fab label{display:flex;gap:5px;align-items:center;flex-wrap:wrap}
.fab{font-size:13px;gap:4px 10px;color:#b9f9e8}
.fab label{cursor:pointer;min-height:44px;color:#c4d8df}
.fab input{accent-color:#70eddb}
.short{color:#ffc48e}
</style>

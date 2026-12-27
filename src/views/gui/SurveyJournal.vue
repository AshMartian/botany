<template>
 <section class="survey-journal" aria-label="Field survey equipment">
  <h3>Field surveys</h3>
  <p>Equip a scanner for a nearby sweep or directional reading. Surveys reveal deposits without collecting resources.</p>
  <button v-if="!inventory.getItemById('scanner')" @click="survey.craftScanner()">Craft Portable Scanner</button>
  <button v-else @click="survey.equipScanner()">Equip Portable Scanner</button>
  <p v-if="survey.status" role="status">{{survey.status}}</p>
  <p v-if="!signals.length">No water signals recorded. Surface collection and visible ice need no scanner.</p>
  <div v-for="[id,signal] in signals.slice(0,12)" :key="id" class="record">
   <span>Water signal · {{signal.left}} L last observed · {{signal.frame}}</span>
   <button @click="survey.markWater(id)">Mark waypoint</button>
  </div>
  <h4>Survey scouts · {{survey.slots}} mission slots</h4>
  <p v-if="!survey.scouts.length">Craft Survey Scouts and a Survey Controller at colony level 2.</p>
  <div v-for="(scout,index) in survey.scouts" :key="scout.stackId" class="record">
   <span>Scout {{index+1}} · {{scout.status}} · {{scout.charge.toFixed(0)}}% battery<small v-if="scout.mission">{{scout.mission.frame}} · returns to its launch point</small></span>
   <button v-if="scout.mission" @click="survey.recall(scout.stackId)">Recall</button>
   <button v-else-if="scout.charge<100" @click="survey.recharge(scout.stackId)">Recharge at station</button>
  </div>
  <p class="hint">Stay within 9 m of a powered Replicator or Service Depot to recharge. Charging shares station power. Away missions pause outside their loaded region.</p>
 </section>
</template>
<script setup lang="ts">
import {computed} from 'vue';
import {useSurveyToolStore} from '@/stores/surveyToolStore';
import {useInventoryStore} from '@/stores/inventoryStore';
import {useProductionStore} from '@/stores/productionStore';
const survey=useSurveyToolStore(),inventory=useInventoryStore(),production=useProductionStore();
const signals=computed(()=>Object.entries(production.data.surveyEquipment?.waterSignals??{}));
</script>
<style scoped>
.survey-journal {background:#112c3a;border:1px solid #426170;padding:14px;border-radius:10px}
h3,h4{margin:0 0 8px;color:#8ce7da}p{font-size:13px;color:#c0d5dd}.record{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 0;border-top:1px solid #355465;font-size:13px}small{display:block}button{padding:8px;background:#244b5b;border:1px solid #5c8993;border-radius:7px;color:#deeeef;cursor:pointer}.hint{font-size:12px}
</style>

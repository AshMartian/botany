<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { Vector3 } from '@babylonjs/core';
import type { Point2 } from '@/models/machines/Spatial';
import WorldManager from '@/models/terrain/WorldManager';
import { getEarthworkService } from '@/services/EarthworkService';
import type { EarthworkMode, EarthworkPreview } from '@/models/terrain/BulkEarthworksTypes';
import { useMaterialStore } from '@/stores/materialStore';
const props = defineProps<{ points: Point2[]; player: Point2 & {y:number}; drawing: boolean; outlineIssue: string; snap: boolean }>();
const emit = defineEmits<{ 'update:snap':[value:boolean]; close:[]; edit:[]; reset:[]; undo:[]; busy:[value:boolean]; applied:[] }>();
const materials = useMaterialStore();
const operation = ref<EarthworkMode>('flatten'), delta = ref(0.5), gradeOffset = ref(0);
const preview = shallowRef<EarthworkPreview>();
const pending = ref(false), checking = ref(false), message = ref(''), terrainRevision = ref(0);
const area = computed(() => Math.abs(props.points.reduce((sum,p,i,points) => { const q = points[(i+1)%points.length]; return sum + p.x*q.z-q.x*p.z; },0))/2);
let epoch = 0, timer: ReturnType<typeof setTimeout> | undefined;
let disposed = false;
function schedule() {
  if (disposed) return;
  const version = ++epoch;
  clearTimeout(timer);
  preview.value = undefined;
  checking.value = false;
  if (props.drawing || props.outlineIssue || props.points.length < 3 || pending.value) return;
  checking.value = true;
  timer = setTimeout(async () => {
    try {
      const points = props.points.map(p => { const point = WorldManager.toGlobal(new Vector3(p.x,0,p.z)); return {x:point.x,z:point.z}; });
      const player = WorldManager.toGlobal(new Vector3(props.player.x,props.player.y,props.player.z));
      const first = props.points[0];
      const firstHeight = first ? window.terrainManager?.sampleHeightAtEngine(first.x,first.z)?.y : undefined;
      const result = await getEarthworkService().preview({points,mode:operation.value,delta:delta.value,target:firstHeight === undefined ? undefined : firstHeight+gradeOffset.value,player:{x:player.x,z:player.z},useStorage:materials.useStorage});
      if (!disposed && epoch === version) preview.value = result;
    } catch (error) {
      if (!disposed && epoch === version) message.value = error instanceof Error ? error.message : 'Terrain preview unavailable. Try again on loaded ground.';
    } finally {
      if (!disposed && epoch === version) checking.value = false;
    }
  },180);
}
watch(() => [props.points,props.player.x,props.player.z,props.drawing,props.outlineIssue,materials.useStorage,operation.value,delta.value,gradeOffset.value,terrainRevision.value], schedule, {deep:true,immediate:true});
async function retryRecovery() {
  if (pending.value) return;
  ++epoch;
  clearTimeout(timer);
  preview.value = undefined;
  pending.value = true;
  emit('busy',true);
  try {
    const result = await getEarthworkService().recover();
    if (disposed) return;
    message.value = result.message;
    if (result.ok) { terrainRevision.value++; emit('applied'); }
  } catch (error) { if (!disposed) message.value = error instanceof Error ? error.message : 'Recovery is still pending. Keep this save and try again.'; }
  finally { if (!disposed) {pending.value=false;emit('busy',false);schedule();} }
}
async function apply() {
  const quote = preview.value?.quote;
  if (pending.value || checking.value || !preview.value?.ok || !quote) return;
  pending.value = true;
  emit('busy',true);
  message.value = '';
  try {
    const result = await getEarthworkService().commit(quote);
    if (disposed) return;
    message.value = result.message;
    if (result.ok) { terrainRevision.value++; emit('applied'); }
  } catch (error) { if (!disposed) message.value = error instanceof Error ? error.message : 'Work could not be saved. Keep this game open and retry.'; }
  finally { if (!disposed) { pending.value = false; emit('busy',false); schedule(); } }
}
onBeforeUnmount(() => {disposed=true;epoch++;clearTimeout(timer);});
</script>
<template>
  <section class="earthworks" aria-label="Regolith earthworks" data-testid="earthworks-panel" :aria-busy="pending || checking">
    <p class="purpose">Shape natural ground. Cuts supply soil for fills; only the balance moves between your pack and nearby storage.</p>
    <div class="outline-controls">
      <b>{{ points.length }} / 16 corners · {{ area.toFixed(1) }} m²</b>
      <label><input type="checkbox" :checked="snap" :disabled="pending" @change="emit('update:snap',($event.target as HTMLInputElement).checked)" />Snap 0.5 m</label>
      <button v-if="drawing" :disabled="!points.length || pending" @click="emit('undo')">Undo corner</button>
      <button v-if="drawing" :disabled="!!outlineIssue || pending" @click="emit('close')">Close outline</button>
      <button v-else :disabled="pending" @click="emit('edit')">Edit outline</button>
      <button :disabled="pending || !points.length" @click="emit('reset')">New area</button>
    </div>
    <p v-if="drawing" role="status">{{ outlineIssue || 'Outline ready. Close it to review terrain and materials.' }}</p>
    <template v-else>
      <div class="operations" role="group" aria-label="Terrain operation">
        <button v-for="mode in (['flatten','raise','lower'] as const)" :key="mode" :aria-pressed="operation===mode" :disabled="pending" @click="operation=mode">{{ mode==='flatten'?'Flatten':mode==='raise'?'Raise':'Lower' }}</button>
      </div>
      <label v-if="operation==='flatten'" class="grade">Grade offset from first corner <input v-model.number="gradeOffset" type="number" min="-2" max="2" step="0.25" :disabled="pending" aria-label="Flatten grade offset" />m</label>
      <label v-else class="grade">{{ operation==='raise'?'Raise':'Lower' }} by <input v-model.number="delta" type="number" min="0.25" max="2" step="0.25" :disabled="pending" aria-label="Terrain height change" />m</label>
      <label class="storage"><input type="checkbox" v-model="materials.useStorage" :disabled="pending"/>Nearby storage · 300 m</label>
      <div v-if="preview" class="quote" data-testid="earthworks-quote">
        <dl><div><dt>Cut</dt><dd>{{ preview.cutVolume.toFixed(2) }} m³</dd></div><div><dt>Fill</dt><dd>{{ preview.fillVolume.toFixed(2) }} m³</dd></div><div><dt>{{ preview.regolithNeeded?'Use':'Recover' }}</dt><dd>{{ preview.regolithNeeded || preview.regolithYield }} Regolith</dd></div></dl>
        <small>Pack space: {{ preview.packHeadroom }} · Storage space: {{ preview.storageHeadroom }} Regolith</small>
        <small>Unused soil: {{ preview.remainderAfter.toFixed(2) }} m³ saved for your next job.</small>
        <p :role="preview.ok?'status':'alert'">{{ preview.message }}</p>
      </div>
      <p v-if="checking" role="status">Surveying loaded terrain…</p>
      <button class="apply" data-testid="apply-earthworks" :disabled="pending || checking || !preview?.ok || !preview?.quote" @click="apply">{{ pending?'Saving terrain…':'Apply earthworks' }}</button>
      <button v-if="!pending && !checking" @click="schedule">Refresh survey</button>
    </template>
    <p class="reach">All affected ground must be loaded and inside Terr-A’s 14 m ring. Occupied foundations stay protected. Concrete slab drawings have a separate size limit.</p>
    <details class="recovery"><summary>Unfinished work / save recovery</summary><p>Free pack or nearby storage space if needed, then retry the saved job.</p><button :disabled="pending" @click="retryRecovery">Retry unfinished earthworks</button></details>
    <p v-if="message" role="status" data-testid="earthworks-result">{{ message }}</p>
  </section>
</template>
<style scoped>
.earthworks{display:grid;gap:12px;font:14px/1.5 system-ui;color:#ecf8fa;text-transform:none;letter-spacing:normal}.earthworks p{margin:0;overflow-wrap:anywhere}.purpose,.reach{color:#c0d5dc;font-size:13px}.outline-controls{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.outline-controls b{flex-basis:100%}.earthworks button{min-height:44px;padding:8px 12px;border:1px solid #6c9bab;border-radius:8px;background:#183847;color:#f5fbff;cursor:pointer;font:inherit}.earthworks button:disabled{opacity:.5;cursor:default}.earthworks button:focus-visible,.earthworks input:focus-visible{outline:2px solid #a6fff0;outline-offset:3px}.operations{display:flex;gap:6px}.operations button{flex:1;padding-inline:6px}.operations [aria-pressed=true],.earthworks .apply{background:#91e8d7;color:#082c30;font-weight:700}.grade,.storage{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.grade input{width:72px;min-height:44px;box-sizing:border-box;border:1px solid #78adbc;border-radius:6px;background:#0b2332;color:white;font:inherit;padding:7px}.earthworks input[type=checkbox]{width:20px;height:20px;accent-color:#8be5d8}.quote{display:grid;gap:8px;padding:12px;background:#061b2c99;border:1px solid #75b9c54d;border-radius:9px}.quote dl{display:flex;gap:12px;justify-content:space-between;flex-wrap:wrap;margin:0}.quote dt{font-size:12px;color:#bdd4dd}.quote dd{margin:0;font-weight:700}.quote small{color:#c0d5dc}.apply{width:100%}
</style>

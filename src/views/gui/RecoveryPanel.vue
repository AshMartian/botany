<template>
  <MachineJobPanel v-if="claims.length" class="recovery" data-testid="recovery-panel">
    <h3>Reclaimed materials and pending dismantling</h3>
    <p>
      Recycling returns half of recorded paid materials, rounded down. Older structures without
      payment records return no parts. Caches remain at the former site until collected.
    </p>
    <div v-for="claim in claims" :key="claim.id">
      <p>
        {{ BuildRegistry.getById(claim.blueprintId)?.name || 'Former structure' }} ·
        {{ claim.phase === 'reserved' ? 'Dismantling pending' : 'Reclaimed parts ready' }} ·
        {{
          Object.entries(claim.stock)
            .map(([id, q]) => `${q} ${productionItem(id).name}`)
            .join(' · ') || 'No whole parts recoverable'
        }}
      </p>
      <template v-if="claim.phase === 'reserved'"
        ><button :disabled="recovery.busy" @click="recovery.dismantle(claim.buildingId)">
          Complete dismantling</button
        ><button :disabled="recovery.busy" @click="recovery.cancel(claim.id)">
          Keep structure
        </button></template
      >
      <small v-if="claim.phase === 'ready'"
        >{{ Math.round(cacheDistance(claim.position)) }} m away · collection requires 8 m
        proximity.</small
      >
      <template v-if="claim.phase === 'ready'"
        ><button @click="navigation.setWaypoint(claim.position)">Mark recovery cache</button
        ><button
          :disabled="recovery.busy || cacheDistance(claim.position) > 8"
          @click="recovery.collect(claim.id)"
        >
          Collect within 8 m
        </button></template
      >
    </div>
    <p v-if="recovery.message" role="status">{{ recovery.message }}</p>
  </MachineJobPanel>
</template>
<script setup lang="ts">
import MachineJobPanel from './MachineJobPanel.vue';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { useMaterialStore } from '@/stores/materialStore';
import { computed } from 'vue';
import { useRecoveryStore } from '@/stores/recoveryStore';
import { useProductionStore } from '@/stores/productionStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { productionItem } from '@/models/machines/Production';
const recovery = useRecoveryStore(),
  production = useProductionStore(),
  navigation = useNavigationStore();
function cacheDistance(position: { x: number; z: number }) {
  const here = useMaterialStore().center();
  return Math.hypot(here.x - position.x, here.z - position.z);
}
const claims = computed(() =>
  Object.values(production.data.recovery ?? {}).filter((c) => c.phase !== 'claimed')
);
</script>
<style scoped>
.recovery {
  padding: 16px;
  border: 1px solid #876730;
  border-radius: 10px;
  background: #29291e;
  color: #e9e4d3;
}
button {
  padding: 8px;
  margin: 4px;
  max-width: 100%;
  white-space: normal;
}
p {
  overflow-wrap: anywhere;
}
</style>

<script setup lang="ts">
import { ref, watch } from 'vue';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { useRecoveryStore } from '@/stores/recoveryStore';
import MachineIdentity from './MachineIdentity.vue';
import BuildingSdkPanel from './BuildingSdkPanel.vue';
import ServicePanel from './ServicePanel.vue';
import RecoveryPanel from './RecoveryPanel.vue';
import TransitDesigner from './TransitDesigner.vue';
import { district } from '@/services/DistrictRoutes';
const props = defineProps<{ site: PlacedBuildingData }>();
const recovery = useRecoveryStore();
const confirming = ref(false),
  pending = ref(false);
watch(
  () => props.site.id,
  () => {
    confirming.value = false;
  }
);
async function dismantle() {
  if (pending.value) return;
  pending.value = true;
  try {
    await recovery.dismantle(props.site.id);
    confirming.value = false;
  } finally {
    pending.value = false;
  }
}
</script>
<template>
  <section aria-label="Building management">
    <MachineIdentity
      :key="site.id"
      :site-id="site.id"
      :fallback="BuildRegistry.getById(site.blueprintId)?.name || site.blueprintId"
    /><BuildingSdkPanel :site="site" mode="power" /><ServicePanel
      v-if="site.blueprintId !== 'hauler_01'"
      :site-id="site.id"
    />
    <TransitDesigner v-if="district(site)" :site="site" />
    <details>
      <summary>Recover and dismantle</summary>
      <p>
        Orders, cargo, paid materials and connections are checked before dismantling. Confirm only
        after reviewing this site.
      </p>
      <button v-if="!confirming" @click="confirming = true">Dismantle building…</button>
      <div v-else>
        <button :disabled="pending" @click="dismantle">Confirm dismantling</button
        ><button :disabled="pending" @click="confirming = false">Keep building</button>
      </div>
      <p role="status">{{ recovery.message }}</p>
    </details>
    <RecoveryPanel />
  </section>
</template>
<style scoped>
section {
  display: grid;
  gap: 12px;
  min-width: 0;
}
p {
  margin: 0;
  line-height: 1.4;
  color: #c0d5de;
}
summary,
button {
  min-height: 44px;
  min-width: 44px;
  padding: 10px;
  box-sizing: border-box;
}
div {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
</style>

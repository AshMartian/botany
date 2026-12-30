<script setup lang="ts">
import { computed, ref } from 'vue';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { recoveryPreview } from './recoveryPreview';
import { useProductionStore } from '@/stores/productionStore';
import { useRecoveryStore } from '@/stores/recoveryStore';
import MachineIdentity from './MachineIdentity.vue';
import BuildingSdkPanel from './BuildingSdkPanel.vue';
import ServicePanel from './ServicePanel.vue';
import RecoveryPanel from './RecoveryPanel.vue';
import TransitDesigner from './TransitDesigner.vue';
import { district } from '@/services/DistrictRoutes';
const props = defineProps<{ site: PlacedBuildingData }>();
const recovery = useRecoveryStore();
const production = useProductionStore();
const quote = computed(() => recoveryPreview(props.site, production.data));
const pending = ref(false);
async function dismantle() {
  if (!quote.value || pending.value) return;
  pending.value = true;
  try {
    await recovery.dismantle(props.site.id);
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
      <template v-if="quote">
        <p data-testid="salvage-quote">{{ quote.recover }} {{ quote.lost }}</p>
        <small v-if="quote.links"
          >Removes {{ quote.links }} {{ quote.links === 1 ? 'connection' : 'connections' }}.</small
        >
        <small>Earthworks are excluded.</small>
        <button
          class="danger"
          :disabled="pending || recovery.busy || !production.ready"
          @click="dismantle"
        >
          Confirm dismantling
        </button>
      </template>
      <p v-else role="alert">Check the payment record before dismantling.</p>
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
summary {
  cursor: pointer;
}
small {
  display: block;
  color: #c0d5de;
}
details button.danger {
  margin-top: 6px;
  color: #ffd2b8;
  background: #452a27;
  border: 1px solid #a96859;
  border-radius: 7px;
}
</style>

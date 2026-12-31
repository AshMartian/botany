<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { RecoveryMode } from '@/models/machines/Recovery';
import { useRecoveryStore } from '@/stores/recoveryStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{ buildingId: string; packOnly?: boolean }>();
const recovery = useRecoveryStore(),
  production = useProductionStore();
const choice = ref<RecoveryMode>();
const error = ref('');
const tray = computed(() => production.data.soy?.[props.buildingId]);
const water = computed(() => useColonyStore().data.stored[props.buildingId] ?? 0);
const parts = computed(() => recovery.quote(props.buildingId));
const packIssue = computed(() => recovery.blocked(props.buildingId, 'pack'));
const salvageIssue = computed(() => recovery.blocked(props.buildingId, 'salvage'));
const disabled = computed(() => !production.ready || recovery.busy);

function reset() {
  choice.value = undefined;
  error.value = '';
}
watch(() => props.buildingId, reset);
async function confirm() {
  if (!choice.value || disabled.value) return;
  const id = props.buildingId;
  const ok = await recovery.recover(id, choice.value).catch(() => false);
  if (props.buildingId === id) {
    reset();
    if (!ok) error.value = recovery.message;
  }
}
</script>
<template>
  <section class="recovery-actions" aria-label="Move or dismantle">
    <div v-if="!choice" class="controls">
      <button
        type="button"
        :disabled="disabled || !!packIssue"
        data-testid="machine-action-pack"
        @click="choice = 'pack'"
      >
        <WorldBuildIcon name="cargo" /> Pack to move
      </button>
      <button
        type="button"
        v-if="!packOnly"
        class="scrap"
        :disabled="disabled || !!salvageIssue"
        data-testid="machine-action-dismantle"
        @click="choice = 'salvage'"
      >
        <WorldBuildIcon name="remove" /> Dismantle
      </button>
    </div>
    <p v-if="choice === 'pack' && tray?.soil">Collect kit within 8 m. Only new earthworks cost materials.</p>
    <p v-else-if="choice === 'pack'">
      Leave one kit here. Collect it within 8 m, then choose Build / Place in Inventory. Only new
      earthworks cost materials.
    </p>
    <template v-else-if="!packOnly">
      <slot name="salvage-quote">
        <p data-testid="salvage-quote"><strong>Parts</strong> · {{ parts }}</p>
      </slot>
    </template>
    <p v-if="choice === 'salvage' && tray?.soil">Permanent. Collect within 8 m.</p>
    <p v-else-if="choice === 'salvage'">
      Permanently dismantle this structure? Half of each paid material, rounded down, stays here for
      pickup within 8 m. Earthworks are excluded.
    </p>
    <p v-if="choice && tray?.soil" class="issue">
      {{ tray.planted ? 'Growth resets · ' : '' }}Supplies stay here.
    </p>
    <p v-if="choice && production.data.units[buildingId]?.residue" class="issue">
      {{ choice === 'pack' ? 'Kit keeps partial metals.' : 'Dismantling loses partial metals.' }}
    </p>
    <p v-if="choice && production.data.units[buildingId]?.powerpackModules" class="issue">
      {{ choice === 'pack' ? 'Kit keeps all modules and charge.' : 'Dismantling removes all modules and stored charge.' }}
    </p>
    <p v-else-if="choice && production.data.units[buildingId]?.reserveKwh !== undefined" class="issue">
      {{ choice === 'pack' ? 'Kit keeps the battery and its charge.' : 'Dismantling destroys the battery and its charge.' }}
    </p>
    <p v-if="choice && water > 0 && water < 1" class="issue">
      Confirming drains {{ water.toFixed(2) }} L. There is less than one full bottle left.
    </p>
    <div v-if="choice" class="controls">
      <button type="button" :disabled="recovery.busy" @click="reset">Cancel</button>
      <button
        type="button"
        :class="{ scrap: choice === 'salvage' }"
        :data-testid="'confirm-' + choice"
        :disabled="disabled || !!(choice === 'pack' ? packIssue : salvageIssue)"
        @click="confirm"
      >
        {{ recovery.busy ? 'Saving…' : choice === 'pack' ? 'Pack kit' : 'Confirm dismantle' }}
      </button>
    </div>
    <p v-if="error" class="issue" role="alert">{{ error }}</p>
    <p v-else-if="packIssue || (!packOnly && salvageIssue)" class="issue">{{ packIssue || salvageIssue }}</p>
  </section>
</template>
<style scoped>
.recovery-actions {
  display: grid;
  gap: 8px;
  min-width: 0;
  border-top: 1px solid #39596a;
  padding-top: 12px;
  color: #c0d5df;
  font-size: 13px;
  line-height: 1.45;
}
.recovery-actions p {
  margin: 0;
  overflow-wrap: anywhere;
}
.controls {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.controls button {
  display: inline-flex;
  flex: 1 1 120px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 44px;
  padding: 8px;
  border-radius: 7px;
  border: 1px solid #487a90;
  background: #153a4c;
  color: #d9f5ff;
  white-space: normal;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.controls button.scrap {
  background: #44272b;
  border-color: #914c50;
  color: #ffd5ca;
}
.controls button:disabled {
  cursor: default;
  opacity: 0.56;
}
.controls button:hover:not(:disabled) {
  filter: brightness(1.22);
}
.controls button:focus-visible {
  outline: 2px solid #89d4ef;
  outline-offset: 2px;
}
.issue {
  color: #ffd18b;
}
</style>

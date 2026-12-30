<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useColonyStore } from '@/stores/colonyStore';

const props = defineProps<{ siteId: string; fallback: string }>();
const colony = useColonyStore();
const label = computed(() => colony.data.names[props.siteId] || props.fallback);
// Keep following the canonical label until the first actual edit. The auto-assigned
// name can arrive after the inspector has mounted.
const draft = ref<string>();
const error = ref('');
function discard() {
  draft.value = undefined;
  error.value = '';
}
watch(() => props.siteId, discard);
function save() {
  if (draft.value === undefined) return;
  const name = draft.value.trim();
  if (name === label.value) return discard();
  if (!name) {
    error.value = 'Enter a name or press Escape to restore it.';
    return;
  }
  if (colony.savePatch({ names: { ...colony.data.names, [props.siteId]: name } })) discard();
  else error.value = 'Could not save. Check device storage and press Enter to retry.';
}
</script>
<template>
  <form @submit.prevent="save">
    <label
      >Building name
      <input
        :value="draft ?? label"
        data-edit-building-name
        maxlength="36"
        autocomplete="off"
        :aria-invalid="!!error"
        @input="
          draft = ($event.target as HTMLInputElement).value;
          error = '';
        "
        @blur="!error && save()"
        @keydown.esc.stop.prevent="discard"
      />
    </label>
    <span v-if="error" role="alert">{{ error }}</span>
  </form>
</template>
<style scoped>
label {
  display: grid;
  gap: 5px;
  font-size: 13px;
  color: #b2d3df;
  min-width: 0;
}
input {
  min-width: 0;
  min-height: 44px;
  border: 1px solid #456279;
  border-radius: 7px;
  background: #0a1a29;
  padding: 0 12px;
  color: #e8f6ff;
  font: 16px system-ui;
}
span {
  color: #ffb38e;
}
</style>

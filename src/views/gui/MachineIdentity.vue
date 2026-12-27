<script setup lang="ts">
import { computed, ref } from 'vue';
import { useColonyStore } from '@/stores/colonyStore';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{ siteId: string; fallback: string }>();
const colony = useColonyStore();
const label = computed(() => colony.data.names[props.siteId] || props.fallback);
const draft = ref(label.value);
const error = ref(false);
function save() {
  const name = draft.value.trim();
  if (!name || name === label.value) return;
  error.value = !colony.savePatch({ names: { ...colony.data.names, [props.siteId]: name } });
  if (!error.value) draft.value = name;
}
</script>
<template>
  <form @submit.prevent="save">
    <label
      >Building name
      <input v-model="draft" maxlength="36" autocomplete="off" required @input="error = false" />
    </label>
    <button :disabled="!draft.trim() || draft.trim() === label" aria-label="Save building name">
      <WorldBuildIcon name="save" />Save
    </button>
    <span v-if="error" role="alert">Couldn't save this name. Check device storage.</span>
  </form>
</template>
<style scoped>
form {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  align-items: end;
}
label {
  display: grid;
  gap: 5px;
  font-size: 13px;
  color: #b2d3df;
  min-width: 0;
}
input,
button {
  min-width: 0;
  min-height: 44px;
  border: 1px solid #456279;
  border-radius: 7px;
  background: #0a1a29;
  padding: 0 12px;
  color: #e8f6ff;
  font: 16px system-ui;
}
button {
  display: flex;
  align-items: center;
  gap: 6px;
  background: #1e536a;
  font-size: 14px;
  cursor: pointer;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
span {
  grid-column: 1/-1;
  color: #ffb38e;
}
</style>

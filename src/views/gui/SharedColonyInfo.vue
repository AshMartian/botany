<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  callsignUpdating,
  callsignContext,
  callsignDraft,
  callsignError,
  renameExplorer,
  sharedStatus,
} from '@/services/shared/SharedClient';
defineEmits<{ (event: 'chat'): void }>();
const copyState = ref('Copy code');
const draft = callsignDraft,
  nameError = callsignError;
const callsign = computed(() => draft.value ?? sharedStatus.name);

function discardName() {
  draft.value = undefined;
  nameError.value = '';
}
async function rename() {
  if (callsignUpdating.value || draft.value === undefined) return;
  nameError.value = '';
  const context = callsignContext.value;
  try {
    await renameExplorer(draft.value);
    if (context === callsignContext.value) discardName();
  } catch (error) {
    if (context === callsignContext.value) nameError.value = (error as Error).message;
  }
}
function cancelName(event: KeyboardEvent) {
  if (!callsignUpdating.value) discardName();
  (event.target as HTMLInputElement).blur();
}
async function copy() {
  try {
    await navigator.clipboard.writeText(sharedStatus.code);
    copyState.value = 'Copied';
  } catch {
    copyState.value = 'Copy failed';
  }
}
</script>
<template>
  <section class="colony-info" aria-label="Shared colony" data-testid="shared-colony-info">
    <div>
      <strong
        >Colony <code>{{ sharedStatus.code }}</code></strong
      ><button @click="copy">{{ copyState }}</button>
    </div>
    <form @submit.prevent="rename">
      <label class="callsign"
        >Your callsign
        <input
          :value="callsign"
          maxlength="24"
          autocomplete="off"
          :readonly="callsignUpdating"
          :aria-busy="callsignUpdating"
          :aria-invalid="!!nameError"
          :aria-describedby="nameError ? 'shared-callsign-error' : undefined"
          @input="
            draft = ($event.target as HTMLInputElement).value;
            nameError = '';
          "
          @blur="!nameError && rename()"
          @keydown.stop
          @keydown.esc.prevent="cancelName"
        />
      </label>
      <small v-if="callsignUpdating" role="status">Updating callsign…</small>
      <small v-if="nameError" id="shared-callsign-error" role="alert">{{ nameError }}</small>
    </form>
    <div class="crew-tools">
      <span class="state" role="status">
        {{
          sharedStatus.connection === 'saving'
            ? 'Saving…'
            : sharedStatus.connection === 'connected'
              ? 'Connected'
              : 'Reconnecting…'
        }}
      </span>
      <button @click="$emit('chat')" aria-label="Crew chat &amp; emotes">Chat &amp; emotes</button>
    </div>
    <details v-if="sharedStatus.peers.length">
      <summary>
        {{
          sharedStatus.peers.length === 1
            ? '1 explorer nearby'
            : `${sharedStatus.peers.length} explorers nearby`
        }}
      </summary>
      <ul>
        <li v-for="peer in sharedStatus.peers" :key="peer.id">{{ peer.name }}</li>
      </ul>
    </details>
  </section>
</template>
<style scoped>
.colony-info {
  border-block: 1px solid #496877;
  padding-block: 10px;
  margin-block: 8px;
  font-size: 14px;
}
.colony-info > div:first-child {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
}
code {
  user-select: text;
  font-size: 16px;
  letter-spacing: 0.08em;
}
button {
  min-height: 44px;
  padding: 8px 12px;
  border-radius: 7px;
  border: 1px solid #496877;
  background: #18394c;
  color: #e3f0f7;
  font: inherit;
  cursor: pointer;
}
.callsign {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-block: 8px;
}
.callsign input {
  flex: 1;
  min-width: 0;
  min-height: 44px;
  box-sizing: border-box;
  border: 1px solid #496877;
  border-radius: 7px;
  padding: 8px;
  background: #18394c;
  color: inherit;
  font: inherit;
  font-size: 16px;
}
.callsign input:focus-visible {
  outline: 2px solid #89e3e7;
  outline-offset: 2px;
}
small[role='alert'] {
  color: #ffd09d;
  display: block;
}
.crew-tools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.state {
  color: #bcd3dc;
  margin-block: 4px;
}
summary {
  min-height: 44px;
  display: list-item;
  align-content: center;
  cursor: pointer;
}
ul {
  max-height: 112px;
  overflow-y: auto;
  padding-left: 20px;
  margin: 4px 0;
  overflow-wrap: anywhere;
}
</style>

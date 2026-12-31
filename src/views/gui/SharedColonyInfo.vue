<script setup lang="ts">
import { ref } from 'vue';
import { sharedStatus } from '@/services/shared/SharedClient';
const copyState = ref('Copy code');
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
    <div class="state" role="status">
      {{
        sharedStatus.connection === 'saving'
          ? 'Saving…'
          : sharedStatus.connection === 'connected'
            ? 'Connected'
            : 'Reconnecting…'
      }}
    </div>
    <details v-if="sharedStatus.peers.length">
      <summary>{{ sharedStatus.peers.length + 1 }} explorers nearby</summary>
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
}
</style>

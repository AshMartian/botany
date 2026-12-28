<script setup lang="ts">
import { ref, watch } from 'vue';
import {
  quoteSiteEarthworks,
  replanSiteEarthworks,
  type SiteEarthworksQuote,
} from '@/services/BuildingPlacementService';
const props = defineProps<{ id: string; title: string }>();
const quote = ref<SiteEarthworksQuote | null>(null),
  pending = ref(false),
  error = ref('');
watch(
  () => props.id,
  () => {
    quote.value = null;
    error.value = '';
  }
);
async function review() {
  if (pending.value) return;
  pending.value = true;
  error.value = '';
  try {
    const result = await quoteSiteEarthworks(props.id);
    error.value = result.issue;
    quote.value = result.issue ? null : result;
  } catch {
    error.value = 'Ground quote unavailable. Existing deliveries are retained.';
  } finally {
    pending.value = false;
  }
}
async function confirm() {
  if (!quote.value || pending.value) return;
  pending.value = true;
  error.value = '';
  try {
    error.value = await replanSiteEarthworks(props.id, quote.value.fill);
    if (!error.value || error.value.includes('Requote')) quote.value = null;
  } catch {
    error.value = 'Earthworks could not be saved. Existing deliveries are retained.';
  } finally {
    pending.value = false;
  }
}
</script>
<template>
  <div class="earthworks-replan" data-testid="worksite-replan">
    <button :disabled="pending" :aria-label="'Requote earthworks for ' + title" @click="review">
      Requote earthworks
    </button>
    <template v-if="quote">
      <p role="status">
        Fill reservation: {{ quote.maxFill }} Regolith · Additional requirement:
        {{ quote.additional }} Regolith. Existing deliveries stay credited.
      </p>
      <button :disabled="pending" @click="confirm">
        {{
          quote.additional
            ? `Request ${quote.additional} additional Regolith`
            : 'Refresh supplies without additional fill'
        }}
      </button>
      <button :disabled="pending" @click="quote = null">Cancel requote</button>
    </template>
    <p v-if="error" role="alert">{{ error }}</p>
  </div>
</template>
<style scoped>
.earthworks-replan {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 6px;
}
p {
  flex: 1 1 100%;
  margin: 2px 0;
  color: #d7eaf2;
  font:
    12px/1.4 system-ui,
    sans-serif;
}
button {
  min-height: 44px;
  min-width: 44px;
  padding: 8px 10px;
  border: 1px solid #527b8d;
  border-radius: 6px;
  background: #163947;
  color: #effaff;
  font:
    12px system-ui,
    sans-serif;
  cursor: pointer;
}
button:focus-visible {
  outline: 2px solid #9cecff;
  outline-offset: 2px;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>

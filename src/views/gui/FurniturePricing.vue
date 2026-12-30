<script setup lang="ts">
import { computed, ref } from 'vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { fabCosts, type FabPricing } from '@/models/building/ResidentFabs';

const props = defineProps<{ siteId?: string; modelValue?: FabPricing; disabled?: boolean }>();
const emit = defineEmits<{ busy: [value: boolean]; 'update:modelValue': [value: FabPricing] }>();
const buildings = useBuildingStore();
const site = computed(() => buildings.placedBuildings.find((item) => item.id === props.siteId));
const mode = computed(() => props.siteId ? site.value?.fabPricing ?? 'basic' : props.modelValue ?? 'basic');
const pending = ref(false), error = ref('');
const disclosure = ref<HTMLDetailsElement>();
const example = (value: FabPricing) => Object.entries(fabCosts(value).sofa).map(([name, count]) => `${count} ${name}`).join(' · ');
async function choose(next: FabPricing) {
  if (props.disabled || pending.value || (props.siteId && !site.value)) return;
  if (next === mode.value) { if (disclosure.value) disclosure.value.open = false; return; }
  if (!props.siteId) { emit('update:modelValue', next); if (disclosure.value) disclosure.value.open = false; return; }
  pending.value = true;
  emit('busy', true);
  error.value = '';
  try {
    if (await buildings.setFurniturePricing(props.siteId, next)) {
      if (disclosure.value) disclosure.value.open = false;
    } else error.value = buildings.placementError || 'Could not save the furniture materials choice.';
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Could not save the furniture materials choice.';
  } finally {
    pending.value = false;
    emit('busy', false);
  }
}
</script>
<template>
  <details ref="disclosure" class="furniture-pricing" data-testid="furniture-pricing">
    <summary>Furniture materials · {{ mode === 'basic' ? 'Basic materials' : 'Components' }}</summary>
    <p>New pieces only. Switching is free; removed pieces stay reusable.</p>
    <div role="group" aria-label="Furniture materials">
      <button type="button" :aria-pressed="mode === 'basic'" :disabled="disabled || pending || (!!siteId && !site)" @click="choose('basic')">
        <strong>Basic materials</strong><small>Sofa: {{ example('basic') }}</small>
      </button>
      <button type="button" :aria-pressed="mode === 'components'" :disabled="disabled || pending || (!!siteId && !site)" @click="choose('components')">
        <strong>Components</strong><small>Sofa: {{ example('components') }}</small>
      </button>
    </div>
    <small v-if="pending" role="status">Saving choice…</small>
    <small v-if="error" role="alert">{{ error }}</small>
  </details>
</template>
<style scoped>
.furniture-pricing { min-width: 0; color: #d9eff4; font: 13px/1.4 system-ui; }
summary { cursor: pointer; min-height: 44px; display: flex; align-items: center; padding: 8px 10px; border: 1px solid #42677a; border-radius: 7px; background: #153441; box-sizing: border-box; }
summary::before { content: '▸'; margin-right: 7px; }
details[open] > summary::before { content: '▾'; }
p { margin: 8px 0; color: #b9d1da; }
[role='group'] { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(190px, 100%), 1fr)); gap: 6px; }
button { min-height: 44px; padding: 8px; color: inherit; background: #173541; border: 1px solid #42677a; border-radius: 7px; text-align: left; font: inherit; cursor: pointer; }
button[aria-pressed='true'] { border-color: #8ce9d5; background: #245347; }
button:disabled { opacity: .55; cursor: default; }
button:focus-visible, summary:focus-visible { outline: 2px solid #a6f4e7; outline-offset: 2px; }
button small { display: block; color: #b9d1da; margin-top: 3px; }
[role='alert'] { display: block; color: #ffc18e; margin-top: 6px; }
</style>

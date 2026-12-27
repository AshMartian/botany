<script setup lang="ts">
import { assetSettings, type AssetSettings, type AssetSpec } from '@/models/building/AssetSettings';
import WorldBuildIcon from './WorldBuildIcon.vue';
const props = defineProps<{ spec: AssetSpec; modelValue?: AssetSettings; disabled?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value?: AssetSettings] }>();
function update(id: string, value: string) {
  if (props.disabled) return;
  emit('update:modelValue', assetSettings(props.spec, { ...props.modelValue, [id]: value }));
}
</script>
<template>
  <div class="asset-options" data-testid="asset-options">
    <div v-for="field in spec" :key="field.id" role="group" :aria-label="field.label">
      <div class="caption">
        <strong>{{ field.label }}</strong>
        <span v-if="field.choices[0].swatch">{{
          (field.choices.find((c) => c.id === modelValue?.[field.id]) ?? field.choices[0]).label
        }}</span>
      </div>
      <div class="choices">
        <button
          v-for="choice in field.choices"
          :key="choice.id"
          type="button"
          :aria-pressed="(modelValue?.[field.id] ?? field.choices[0].id) === choice.id"
          :aria-label="field.label + ' · ' + choice.label"
          :title="choice.label"
          :disabled="disabled"
          :class="{ chip: choice.swatch }"
          @click="update(field.id, choice.id)"
        >
          <span v-if="choice.swatch" :style="{ backgroundColor: choice.swatch }"
            ><WorldBuildIcon
              v-if="(modelValue?.[field.id] ?? field.choices[0].id) === choice.id"
              name="check"
          /></span>
          <template v-else>{{ choice.label }}</template>
        </button>
      </div>
    </div>
  </div>
</template>
<style scoped>
.asset-options {
  container-type: inline-size;
  display: grid;
  gap: 5px;
  min-width: 0;
  font-size: 13px;
}
.caption {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #c9e4f3;
}
.caption span {
  font-size: 12px;
  color: #8ce8da;
}
.choices {
  display: flex;
  flex-wrap: wrap;
  gap: 2px;
  margin-top: 3px;
}
.choices button {
  flex: 1 1 0;
  min-width: 44px;
  min-height: 44px;
  padding: 3px 6px;
  display: grid;
  place-items: center;
  background: #102e42;
  border-radius: 8px;
  border: 1px solid #345970;
  color: #daebfa;
  font: inherit;
}
.choices button.chip {
  flex: 0 0 44px;
  background: transparent;
  padding: 2px;
  border-color: transparent;
}
@container (width < 320px) {
  .choices:has(.chip) {
    display: grid;
    grid-template-columns: repeat(4, minmax(44px, 1fr));
  }
}
.chip span {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  box-shadow: inset 0 0 0 1px #fff5;
}
.chip svg {
  background: #071e30;
  border-radius: 50%;
  color: #fff;
  width: 18px;
  height: 18px;
}
.choices button[aria-pressed='true'],
.choices button:focus-visible,
.choices button:hover:not(:disabled) {
  border-color: #8eebf2;
  background: #17465b;
}
</style>

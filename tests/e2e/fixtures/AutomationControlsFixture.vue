<script setup lang="ts">
import { ref } from 'vue';
import IconSelect from '@/views/gui/IconSelect.vue';
import QuantityControl from '@/views/gui/QuantityControl.vue';
const options = Array.from({ length: 28 }, (_, i) => ({
  value: String(i),
  label: i === 0 ? 'Iron Ore' : i === 1 ? 'Silica Ore' : `Precision component ${i}`,
  item: i === 0 ? 'iron_ore' : i === 1 ? 'silica_ore' : 'wire',
  description:
    i === 2 ? 'Unlocks at level 4' : `${i + 2} available in base storage · ${i + 1} in pack`,
  disabled: i === 2,
}));
const resource = ref('0'),
  quantity = ref(1),
  saved = ref('');
</script>
<template>
  <main style="max-width: 430px; margin: auto; display: grid; gap: 16px">
    <h2>Terr-B · Production order</h2>
    <p>Choose a resource, set the amount, then save.</p>
    <form @submit.prevent="saved = resource + ':' + quantity" style="display: grid; gap: 14px">
      <IconSelect v-model="resource" label="Resource" :options="options" /><QuantityControl
        v-model="quantity"
        label="Quantity"
        :min="1"
        :max="240"
      /><button type="submit" style="min-height: 44px">Save order</button>
    </form>
    <output aria-label="Saved order">{{ saved }}</output>
    <div style="height: 280px"></div>
    <IconSelect v-model="resource" label="Low picker" :options="options" />
  </main>
</template>

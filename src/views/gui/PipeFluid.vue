<script setup lang="ts">
import { gases, isGas } from '@/models/machines/PipeMedia';
import type { LineDraft } from '@/models/building/SitePlan';
import IconSelect from './IconSelect.vue';
const props = defineProps<{ draft: LineDraft }>();
const options = [
  {
    value: 'water',
    item: 'water',
    label: 'Water · H₂O',
    description: 'Pumps, tanks, Replicators, gardens and seeders',
  },
  ...Object.entries(gases).map(([item, g]) => ({
    value: item,
    item,
    label: g.name + ' · ' + g.symbol,
    description: item === 'hydrogen' ? 'Supply methane production' : 'Supply factory drone fuel',
  })),
];
function chooseFluid(value: string | number | boolean) {
  const d = props.draft,
    item = String(value);
  if (isGas(item) !== isGas(d.item)) {
    d.from = '';
    d.to = '';
    d.bends = [];
  }
  d.item = item;
}
</script>
<template>
  <IconSelect
    label="Pipe fluid"
    :options="options"
    :model-value="isGas(draft.item) ? draft.item : 'water'"
    @change="chooseFluid"
  />
</template>

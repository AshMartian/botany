<script setup lang="ts">
import { computed } from 'vue';
import { conveyorPorts } from '@/models/building/ConveyorGeometry';
import type { ProductionSite } from '@/models/machines/Production';
import IconSelect from './IconSelect.vue';
const props = defineProps<{
  site?: ProductionSite;
  source: boolean;
  port?: string;
  disabled?: boolean;
}>();
defineEmits<{ change: [id: string] }>();
const options = computed(() =>
  props.site
    ? conveyorPorts(props.site, props.source).map((p) => ({
        value: p.id,
        label: p.label,
        description: p.offset.y.toFixed(1) + ' m above base',
        icon: 'belt' as const,
      }))
    : []
);
</script>

<template>
  <IconSelect
    v-if="options.length > 1"
    :model-value="port ?? options[0].value"
    :label="source ? 'Source port' : 'Destination port'"
    :options="options"
    :disabled="disabled"
    @change="(value) => $emit('change', String(value))"
  />
</template>

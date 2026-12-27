<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { homePlanters } from '@/models/biology/HomePlanters';
import { originKinds } from '@/models/biology/FlowerGenes';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import SeedPicker from './SeedPicker.vue';

const props = defineProps<{ id: string }>();
const buildings = useBuildingStore(),
  production = useProductionStore(),
  machines = useMachineStore();
const site = computed(() => buildings.placedBuildings.find((s) => s.id === props.id));
const slots = computed(() => (site.value ? homePlanters(site.value) : []));
const pots = computed(() => production.data.biology?.planters?.[props.id]);
const key = ref(''),
  packet = ref(''),
  pending = ref(false),
  message = ref('');
const plot = computed(() => pots.value?.[key.value]);
const paused = computed(() => !machines.isMachineEnabled(props.id));
watch(
  slots,
  (list) => {
    if (!list.some((item) => item.id === key.value)) key.value = list[0]?.id ?? '';
  },
  { immediate: true }
);
watch(
  () => props.id,
  () => {
    message.value = packet.value = '';
  }
);
watch(key, () => (message.value = ''));
async function act(plant: boolean) {
  if (paused.value || pending.value) return;
  const id = props.id,
    slot = key.value;
  pending.value = true;
  try {
    const ok = await production.managePlants(
      id,
      plant ? { kind: 'pot', slot, stackId: packet.value } : { kind: 'pickPot', slot }
    );
    if (id === props.id && slot === key.value) {
      if (ok && plant) packet.value = '';
      message.value = production.message;
    }
  } finally {
    pending.value = false;
  }
}
</script>
<template>
  <section v-if="slots.length" class="pots" aria-label="Indoor planters">
    <strong>Indoor planters</strong>
    <small
      >Each planter keeps one compact plant. It grows under power and stays in its pot. Harvest
      before replacing to save seeds.</small
    >
    <select v-model="key" aria-label="Choose planter" :disabled="pending">
      <option v-for="s in slots" :key="s.id" :value="s.id">
        {{ s.label }} · {{ pots?.[s.id]?.genes.name ?? 'Original foliage' }}
      </option>
    </select>
    <template v-if="plot">
      <span
        >{{ originKinds(plot.genes).join(' × ') }} · Gen {{ plot.genes.generation }} ·
        {{ Math.floor(plot.growth * 100) }}%</span
      >
      <button :disabled="paused || pending || plot.growth < 1" @click="act(false)">
        Harvest 2 seeds
      </button>
    </template>
    <SeedPicker v-model="packet" />
    <button :disabled="!packet || pending || paused" @click="act(true)">
      Replace plant · 1 seed
    </button>
    <small v-if="paused || machines.powerGridStats.efficiency < 1"
      >Restore full power and enable this building for growth.</small
    >
    <small v-if="message" role="status">{{ message }}</small>
  </section>
</template>
<style scoped>
.pots {
  display: grid;
  gap: 8px;
  min-width: 0;
  padding: 14px;
  background: linear-gradient(125deg, #153337, #0d242f);
  color: #daf3eb;
  border-radius: 10px;
  border: 1px solid #395959;
  font: 14px/1.45 system-ui;
}
select,
button {
  width: 100%;
  min-width: 0;
  cursor: pointer;
  min-height: 36px;
  padding: 8px;
  color: #c7f5de;
  background: #123132;
  border: 1px solid #47726b;
  border-radius: 6px;
  font: 13px system-ui;
  text-overflow: ellipsis;
}
button:disabled {
  opacity: 0.55;
  cursor: default;
}
small {
  font-size: 12px;
  color: #b1cbc4;
}
</style>

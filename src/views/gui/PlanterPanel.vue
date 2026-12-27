<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { homePlanters, fitsSocket } from '@/models/biology/HomePlanters';
import { originKinds } from '@/models/biology/FlowerGenes';
import { indoorClimate } from '@/models/biology/PlantClimate';
import { ripe } from '@/models/biology/Garden';
import PlantVitals from './PlantVitals.vue';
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
const fixture = computed(() => slots.value.find((s) => s.id === key.value));
const plot = computed(() => pots.value?.[key.value]);
const paused = computed(() => !machines.isMachineEnabled(props.id));
const climate = computed(() =>
  indoorClimate(undefined, false, !paused.value && machines.powerGridStats.efficiency >= 1)
);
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
async function act(kind: 'pot' | 'pickPot' | 'fruitPot') {
  if (paused.value || pending.value) return;
  const id = props.id,
    slot = key.value;
  pending.value = true;
  try {
    const ok = await production.managePlants(
      id,
      kind === 'pot' ? { kind, slot, stackId: packet.value } : { kind, slot }
    );
    if (id === props.id && slot === key.value) {
      if (ok && kind === 'pot') packet.value = '';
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
    <small>Power keeps plants alive. Pick ripe fruit before harvesting seeds to keep both.</small>
    <select v-model="key" aria-label="Choose planter" :disabled="pending">
      <option v-for="s in slots" :key="s.id" :value="s.id">
        {{ s.socket }} · {{ s.label }} · {{ pots?.[s.id]?.genes.name ?? 'Original foliage'
        }}{{ pots?.[s.id] && ripe(pots[s.id]) ? ' · Ripe' : '' }}
      </option>
    </select>
    <div v-if="fixture" class="capacity">
      <b>{{ fixture.socket }} socket</b>
      <span v-if="fixture.socket === 'Small'">Small seeds only</span>
      <span v-else-if="fixture.socket === 'Medium'">Small or medium seeds</span>
      <span v-else>All seed sizes</span>
    </div>
    <template v-if="plot">
      <small v-if="fixture && !fitsSocket(plot.genes, fixture.socket)"
        >Established plant · keeps growing here</small
      >
      <span
        >{{ plot.genes.pioneer ?? originKinds(plot.genes).join(' × ') }} · Gen
        {{ plot.genes.generation }} · {{ Math.floor(plot.growth * 100) }}%</span
      >
      <PlantVitals
        :plot="plot"
        :climate="climate"
        :disabled="paused || pending"
        @pick="act('fruitPot')"
      />
      <button
        :disabled="paused || pending || plot.growth < 1 || plot.health === 0"
        @click="act('pickPot')"
      >
        Harvest 2 seeds
      </button>
    </template>
    <SeedPicker v-model="packet" :socket="fixture?.socket" />
    <button :disabled="!packet || pending || paused" @click="act('pot')">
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
.capacity {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px;
  font-size: 12px;
  color: #c2d7d9;
}
.capacity b {
  border-left: 3px solid #7cdebb;
  padding-left: 7px;
  color: #9ce6c7;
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

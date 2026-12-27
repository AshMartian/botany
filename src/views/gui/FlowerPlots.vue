<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { flowerBeds, validFlower } from '@/models/biology/FlowerGenes';
import { sowCost } from '@/models/biology/Garden';
import { indoorClimate } from '@/models/biology/PlantClimate';
import PlantVitals from './PlantVitals.vue';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';

const props = defineProps<{ id: string }>();
const production = useProductionStore(),
  pack = useInventoryStore(),
  machines = useMachineStore();
const dome = computed(() => production.data.biology?.beds[props.id]);
const pending = ref(false),
  message = ref(''),
  packet = ref('');
const busy = computed(() => pending.value || !machines.isMachineEnabled(props.id));
const climate = computed(() =>
  indoorClimate(
    dome.value,
    false,
    machines.isMachineEnabled(props.id) && machines.powerGridStats.efficiency >= 1
  )
);
const seeds = computed(() =>
  pack.items.flatMap((s) =>
    s.id === 'flower_seed' && s.quantity > 0 && validFlower(s.flower)
      ? [{ id: s.stackId, genes: s.flower }]
      : []
  )
);
watch(
  () => props.id,
  () => {
    message.value = packet.value = '';
  }
);
watch(seeds, (list) => {
  if (!list.some((s) => s.id === packet.value)) packet.value = '';
});
async function act(index: number, action: 'seed' | 'replace' | 'fruit' = 'seed') {
  if (busy.value) return;
  pending.value = true;
  const id = props.id;
  try {
    if (action === 'replace') await production.plantFlower(id, index, packet.value);
    else if (action === 'fruit') await production.managePlants(id, { kind: 'fruitBed', index });
    else await production.harvestFlower(id, index);
    if (id === props.id) message.value = production.message;
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <section v-if="dome && dome.health !== 0" class="flowers" aria-label="Flower beds">
    <h4>Flower beds</h4>
    <small v-if="!dome.flowers"
      >Wildflowers appear at 25% forest growth after Forest succession research.</small
    >
    <template v-else>
      <small
        >Pick ripe fruit first. Harvest two seeds per mature plant to cross at the Biological
        Research Center.</small
      >
      <small v-if="dome.nutrients <= 0">Feed the dome to resume flower growth.</small>
      <select v-if="seeds.length" v-model="packet" aria-label="Seed to plant">
        <option value="">Choose a seed to plant…</option>
        <option v-for="(s, i) in seeds" :key="s.id" :value="s.id">
          {{ i + 1 }} · {{ s.genes.name }} · G{{ s.genes.generation }}
        </option>
      </select>
      <small v-if="packet"
        >Replacing a flower uses one seed and {{ sowCost }} nutrients. Harvest it first to keep its
        seeds.</small
      >
      <div v-for="(plot, i) in dome.flowers" :key="i" class="flower">
        <div>
          <strong
            ><i :style="{ background: 'hsl(' + plot.genes.hue + ' 68% 68%)' }"></i
            >{{ plot.genes.name }}</strong
          >
          <small
            >{{ flowerBeds[i].label }} · G{{ plot.genes.generation }} ·
            {{
              plot.health === 0
                ? 'Lost'
                : plot.growth === 1
                  ? 'Seed ready'
                  : Math.floor(plot.growth * 100) + '%'
            }}</small
          >
          <PlantVitals
            :plot="plot"
            :climate="climate"
            :starved="dome.nutrients <= 0"
            :disabled="busy"
            @pick="act(i, 'fruit')"
          />
        </div>
        <button
          :disabled="busy || plot.growth < 1 || plot.health === 0"
          :aria-label="'Harvest ' + flowerBeds[i].label + ' seeds'"
          @click="act(i)"
        >
          Harvest ×2
        </button>
        <button
          v-if="packet"
          :disabled="busy || dome.nutrients < sowCost"
          :aria-label="'Replace ' + flowerBeds[i].label + ' flower'"
          @click="act(i, 'replace')"
        >
          Replace
        </button>
      </div>
      <small role="status">{{ message }}</small>
    </template>
  </section>
</template>
<style scoped>
.flowers {
  display: grid;
  gap: 8px;
  border-top: 1px solid #304d50;
  margin-top: 8px;
  padding-top: 12px;
  color: #d6e9df;
  font-size: 13px;
  min-width: 0;
}
h4 {
  margin: 0;
  font-size: 14px;
}
small {
  font-size: 12px;
  line-height: 1.4;
  color: #adcac4;
}
select,
button {
  background: #17383a;
  color: #c6f5dd;
  font: inherit;
  border: 1px solid #41645c;
  border-radius: 6px;
  padding: 7px;
}
select {
  width: 100%;
  min-width: 0;
}
button {
  cursor: pointer;
  min-height: 36px;
}
button:disabled {
  cursor: default;
  opacity: 0.5;
}
button:hover:enabled {
  border-color: #80d5bf;
}
.flower {
  display: flex;
  gap: 5px;
  align-items: center;
  flex-wrap: wrap;
  border-top: 1px solid #284246;
  padding-top: 7px;
}
.flower div {
  flex: 1 0 135px;
  display: grid;
  gap: 3px;
}
i {
  display: inline-block;
  border-radius: 50%;
  width: 8px;
  height: 8px;
  margin-right: 6px;
}
</style>

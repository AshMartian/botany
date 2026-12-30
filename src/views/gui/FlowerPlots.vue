<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import InfoTooltip from './InfoTooltip.vue';
import BiologyIcon from './BiologyIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import { flowerBeds } from '@/models/biology/FlowerGenes';
import { sowCost } from '@/models/biology/Garden';
import SeedPicker from './SeedPicker.vue';
import { indoorClimate } from '@/models/biology/PlantClimate';
import PlantVitals from './PlantVitals.vue';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';

const props = defineProps<{ id: string }>();
const production = useProductionStore(),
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
watch(
  () => props.id,
  () => {
    message.value = packet.value = '';
  }
);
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
    <header>
      <b>Seed beds</b
      ><InfoTooltip
        label="Flower bed help"
        :text="
          'Mature flowers yield two seeds and regrow. Take two seed packets to the Biological Research Center to create a new species. Replacing a flower spends one seed and ' +
          sowCost +
          ' nutrients. Harvest first to keep its seeds.'
        "
      />
    </header>
    <div v-if="!dome.flowers" class="locked">
      <BiologyIcon name="flower" /><span>Wildflowers at 25% forest</span
      ><InfoTooltip
        label="Flower beds unlock help"
        text="Complete Forest succession research and reach 25% forest growth to establish wildflower beds."
      />
    </div>
    <template v-else>
      <small>Pick ripe fruit first to keep both fruit and seeds.</small>
      <small v-if="dome.nutrients <= 0" class="bed-warning">Needs nutrients</small>
      <SeedPicker v-model="packet" :disabled="busy" />
      <div v-for="(plot, i) in dome.flowers" :key="i" class="flower">
        <BiologyIcon name="flower" :style="{ color: 'hsl(' + plot.genes.hue + ' 60% 72%)' }" />
        <div>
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
          <strong>{{ plot.genes.name }}</strong>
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
          <WorldBuildIcon name="collect" />×2
        </button>
        <button
          v-if="packet"
          :disabled="busy || dome.nutrients < sowCost"
          :aria-label="'Replace ' + flowerBeds[i].label + ' flower'"
          @click="act(i, 'replace')"
        >
          <WorldBuildIcon name="reset" />{{ sowCost }}<BiologyIcon name="nutrients" />
        </button>
      </div>
      <small v-if="message" role="status">{{ message }}</small>
    </template>
  </section>
</template>
<style scoped>
.flowers {
  display: grid;
  gap: 8px;
  color: #d8e7d1;
  font: 12px/1.4 system-ui;
  min-width: 0;
}
header,
.locked {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
header b,
.locked > span {
  flex: 1;
}
small {
  font-size: 10px;
  color: #a4bc9d;
}
button {
  background: #19362b;
  color: #cce7c3;
  font: inherit;
  border: 1px solid #416043;
  border-radius: 6px;
  min-height: 44px;
  padding: 6px;
  min-width: 0;
}
button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  cursor: pointer;
}
button:disabled {
  opacity: 0.45;
  cursor: default;
}
button:enabled:hover {
  border-color: #a1c48c;
}
button:focus-visible {
  outline: 2px solid #b4eac0;
  outline-offset: 2px;
}
.flower {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
  border: 1px solid #31513c;
  border-radius: 8px;
  padding: 8px;
  background: #162f24;
}
.flower > div {
  flex: 1 1 130px;
  display: grid;
  gap: 4px;
  min-width: 0;
}
.flower strong {
  overflow-wrap: anywhere;
  font-size: 12px;
  font-weight: 500;
}
.flower button > .biology-icon {
  width: 14px;
  height: 14px;
}
.flower button .build-icon {
  width: 17px;
  height: 17px;
}
progress {
  height: 3px;
  width: 100%;
  border: 0;
  accent-color: #a8c98a;
}
.bed-warning {
  color: #e1b988;
}
</style>

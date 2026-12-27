<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  crops,
  gardenBeds,
  gardenThreshold,
  sowCost,
  tendCost,
  type Crop,
  type GardenAction,
} from '@/models/biology/Garden';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
const props = defineProps<{ id: string }>();
const production = useProductionStore(),
  colony = useColonyStore(),
  machines = useMachineStore();
const bio = computed(() => production.data.biology);
const bed = computed(() => bio.value?.beds[props.id]);
const garden = computed(() => bed.value?.garden);
const stored = computed(
  () => (garden.value?.produce ?? 0) - (colony.data.gardenReceipts[props.id] ?? 0)
);
const beds = computed(() => gardenBeds.map((b, i) => ({ ...b, plant: garden.value?.plots[i] })));
const crop = ref<Crop>('cap');
const pending = ref(false),
  message = ref('');
const disabled = computed(() => pending.value || !machines.isMachineEnabled(props.id));
async function act(action: GardenAction) {
  if (disabled.value) return;
  pending.value = true;
  try {
    await production.manageGarden(props.id, action);
    message.value = production.message;
  } finally {
    pending.value = false;
  }
}
</script>
<template>
  <section v-if="bed && bed.health !== 0" class="garden" aria-label="Interior garden">
    <h4>
      Interior garden <span v-if="garden?.produce">{{ garden.produce }} food harvested</span>
    </h4>
    <small v-if="bed.growth < gardenThreshold || (bio?.research ?? 0) < 70"
      >Research forest succession and reach 72% membrane growth to plant crops.</small
    >
    <template v-else>
      <template v-if="beds.some((b) => !b.plant)">
        <select v-model="crop" aria-label="Choose crop">
          <option v-for="(c, key) in crops" :key="key" :value="key">
            {{ c.name }} · {{ c.seconds }} s · {{ c.food }} food
          </option>
        </select>
      </template>
      <small v-if="beds.some((b) => !b.plant || (b.plant.growth < 1 && !b.plant.tended))"
        >Plant for {{ sowCost }} nutrients. Tend once for {{ tendCost }} more to add 25%
        growth.</small
      >
      <div v-for="(b, i) in beds" :key="b.label" class="plot">
        <span>{{ b.label }} bed</span>
        <template v-if="b.plant">
          <strong>{{ crops[b.plant.crop].name }} · {{ Math.floor(b.plant.growth * 100) }}%</strong>
          <button
            v-if="b.plant.growth >= 1"
            :disabled="disabled"
            :aria-label="'Pick ' + b.label + ' bed'"
            @click="act({ kind: 'pick', index: i })"
          >
            Pick +{{ crops[b.plant.crop].food }}
          </button>
          <button
            v-else-if="!b.plant.tended"
            :disabled="disabled || bed.nutrients < tendCost"
            :aria-label="'Tend ' + b.label + ' bed'"
            @click="act({ kind: 'tend', index: i })"
          >
            Tend
          </button>
        </template>
        <button
          v-else
          :disabled="disabled || bed.nutrients < sowCost"
          :aria-label="'Plant ' + b.label + ' bed'"
          @click="act({ kind: 'sow', index: i, crop })"
        >
          Plant
        </button>
      </div>
      <label
        ><input
          type="checkbox"
          :checked="!garden?.manual"
          :disabled="disabled"
          @change="act({ kind: 'crew', enabled: !!garden?.manual })"
        />
        Let colonists plant, harvest and replant</label
      >
      <small v-if="!garden?.manual && beds.every((b) => !b.plant)">
        A visiting grower can start a garden with 20 nutrients. Low food reserves favor quick honey
        caps.
      </small>
      <small v-if="bed.nutrients < sowCost"
        >Feed the dome to keep crops growing and replenish planting nutrients.</small
      >
      <small v-if="stored >= 0.01">{{ stored.toFixed(2) }} food waiting for pantry space.</small>
      <small v-if="message" role="status">{{ message }}</small>
    </template>
  </section>
</template>
<style scoped>
.garden {
  display: grid;
  gap: 7px;
  font-size: 13px;
  padding-top: 10px;
  border-top: 1px solid #38545a;
  min-width: 0;
}
h4,
.plot,
label {
  margin: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
h4,
.plot {
  justify-content: space-between;
}
h4 {
  color: #9de4c8;
  font-size: 14px;
}
h4 span,
small {
  font-weight: 400;
  font-size: 13px;
  color: #c4d9d9;
}
select,
button {
  font: inherit;
  color: #effff9;
  background: #164745;
  border: 1px solid #498878;
  border-radius: 7px;
  min-height: 36px;
  padding: 5px 10px;
  cursor: pointer;
  min-width: 0;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
button:hover:enabled {
  border-color: #a5ffe1;
}
input {
  accent-color: #6beab4;
}
</style>

<script setup lang="ts">
import { computed, ref } from 'vue';
import BiologyIcon from './BiologyIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import InfoTooltip from './InfoTooltip.vue';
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
    <header>
      <b>Food beds</b><span>{{ garden?.produce ?? 0 }} harvested</span
      ><InfoTooltip
        label="Food bed help"
        :text="
          'Plant a crop for ' +
          sowCost +
          ' nutrients. Tend once for ' +
          tendCost +
          ' to add 25% growth. Mature crops can be picked by hand or a visiting colonist. The colony collects harvested food when pantry space is available.'
        "
      />
    </header>
    <div v-if="bed.growth < gardenThreshold || (bio?.research ?? 0) < 70" class="locked">
      <BiologyIcon name="garden" /><b>Forest succession required</b
      ><InfoTooltip
        label="Food beds unlock help"
        text="Complete Forest succession research and reach 72% membrane growth to plant crops."
      />
    </div>
    <template v-else>
      <select v-if="beds.some((b) => !b.plant)" v-model="crop" aria-label="Choose crop">
        <option v-for="(c, key) in crops" :key="key" :value="key">
          {{ c.name }} · {{ c.seconds }} s · {{ c.food }} food
        </option>
      </select>
      <div v-for="(b, i) in beds" :key="b.label" class="plot">
        <BiologyIcon :name="b.plant?.crop === 'cap' ? 'mushroom' : 'garden'" />
        <div class="crop-state">
          <span
            >{{ b.label
            }}<small>{{ b.plant ? Math.floor(b.plant.growth * 100) + '%' : 'Empty' }}</small></span
          ><strong>{{ b.plant ? crops[b.plant.crop].name : 'Open bed' }}</strong
          ><progress
            v-if="b.plant"
            :value="b.plant.growth"
            max="1"
            :aria-label="b.label + ' crop growth'"
          />
        </div>
        <template v-if="b.plant">
          <button
            v-if="b.plant.growth >= 1"
            :disabled="disabled"
            :aria-label="'Pick ' + b.label + ' bed'"
            @click="act({ kind: 'pick', index: i })"
          >
            <WorldBuildIcon name="collect" /><span>Pick +{{ crops[b.plant.crop].food }}</span>
          </button>
          <button
            v-else-if="!b.plant.tended"
            :disabled="disabled || bed.nutrients < tendCost"
            :aria-label="'Tend ' + b.label + ' bed'"
            @click="act({ kind: 'tend', index: i })"
          >
            <BiologyIcon name="garden" /><span
              >Tend <small><BiologyIcon name="nutrients" />{{ tendCost }}</small></span
            >
          </button>
          <span v-else class="tended"><WorldBuildIcon name="check" />Tended</span>
        </template>
        <button
          v-else
          :disabled="disabled || bed.nutrients < sowCost"
          :aria-label="'Plant ' + b.label + ' bed'"
          @click="act({ kind: 'sow', index: i, crop })"
        >
          <BiologyIcon name="seed" /><span
            >Plant <small><BiologyIcon name="nutrients" />{{ sowCost }}</small></span
          >
        </button>
      </div>
      <div class="crew-row">
        <label
          ><input
            type="checkbox"
            :aria-label="'Let colonists plant, harvest and replant'"
            :checked="!garden?.manual"
            :disabled="disabled"
            @change="act({ kind: 'crew', enabled: !!garden?.manual })"
          /><BiologyIcon name="crew" />Colonist gardeners</label
        ><InfoTooltip
          label="Colonist gardening help"
          text="Visiting colonists plant, tend, harvest and replant these food beds. They can start an empty garden with 20 nutrients. Low food reserves favour quick honey caps. Turn this off to reserve crops for hand picking."
        />
      </div>
      <div v-if="bed.nutrients < sowCost" class="bed-warning">
        <WorldBuildIcon name="warning" />Needs nutrients
      </div>
      <small v-if="stored >= 0.01">{{ stored.toFixed(2) }} food awaiting pantry space</small>
      <small v-if="message" role="status">{{ message }}</small>
    </template>
  </section>
</template>
<style scoped>
.garden {
  display: grid;
  gap: 8px;
  min-width: 0;
  font: 12px/1.4 system-ui;
  color: #dcead7;
}
header,
.locked,
.crew-row,
.crew-row label,
.plot,
.tended,
.bed-warning {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
header > b {
  flex: 1;
  font-size: 13px;
}
header > span,
small {
  font-size: 11px;
  color: #adc3ad;
}
.locked b {
  flex: 1;
  font-weight: 400;
}
select,
button {
  font: inherit;
  color: #d6ead2;
  border: 1px solid #466546;
  border-radius: 6px;
  background: #1b3a2d;
  min-height: 44px;
  min-width: 0;
}
select {
  width: 100%;
  padding: 8px;
}
button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  cursor: pointer;
  padding: 5px 9px;
}
button > span {
  display: grid;
  gap: 2px;
}
button small {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 3px;
}
button small > .biology-icon {
  width: 13px;
  height: 13px;
}
button:disabled {
  opacity: 0.45;
  cursor: default;
}
button:enabled:hover {
  border-color: #a2c98e;
}
button:focus-visible,
select:focus-visible {
  outline: 2px solid #b4eac0;
  outline-offset: 2px;
}
.plot {
  border: 1px solid #35533d;
  border-radius: 8px;
  padding: 9px;
  background: #173122;
}
.plot > .biology-icon {
  color: #a8cb93;
  width: 25px;
  height: 25px;
}
.crop-state {
  display: grid;
  gap: 3px;
  min-width: 0;
  flex: 1;
}
.crop-state > span {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 10px;
  color: #a8c09f;
}
.crop-state strong {
  font-size: 12px;
  font-weight: 500;
}
progress {
  width: 100%;
  height: 4px;
  border: 0;
  accent-color: #a2cf91;
}
.crew-row > label {
  flex: 1;
  min-height: 44px;
  cursor: pointer;
  font-size: 12px;
}
.crew-row input {
  accent-color: #a2cf91;
  width: 16px;
  height: 16px;
}
.tended {
  font-size: 11px;
  color: #aec99c;
}
.tended .build-icon {
  width: 16px;
  height: 16px;
}
.bed-warning {
  color: #e1b988;
  font-size: 12px;
}
</style>

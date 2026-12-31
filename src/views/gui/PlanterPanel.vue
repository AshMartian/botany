<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import IconSelect from './IconSelect.vue';
import { FARM } from '@/models/machines/Irrigation';
import { soySlots } from '@/models/biology/Soy';
import { soyCups } from '@/models/biology/SoyView';
import { homePlanters, fitsSocket } from '@/models/biology/HomePlanters';
import { originKinds } from '@/models/biology/FlowerGenes';
import { indoorClimate } from '@/models/biology/PlantClimate';
import PlantVitals from './PlantVitals.vue';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { lightingReading } from '@/stores/growLights';
import { useMachineStore } from '@/stores/machineStore';
import SeedPicker from './SeedPicker.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';

const props = defineProps<{ id: string }>();
const buildings = useBuildingStore(),
  production = useProductionStore(),
  machines = useMachineStore();
const site = computed(() => buildings.placedBuildings.find((s) => s.id === props.id));
const slots = computed(() => (site.value ? homePlanters(site.value) : []));
const pots = computed(() => production.data.biology?.planters?.[props.id]);
const farm = computed(() => site.value?.blueprintId === FARM);
const soy = computed(() => soyCups(production.data.soy?.[props.id]?.planted ?? 0, pots.value));
const options = computed(() =>
  slots.value.map((slot, index) => ({
    label: slot.label,
    value: slot.id,
    icon: 'leaf' as const,
    description: pots.value?.[slot.id]?.genes.name ?? (soy.value.includes(index * 3) ? 'Soy' : 'Empty'),
  }))
);
const key = ref(''),
  packet = ref(''),
  pending = ref(false),
  message = ref('');
const fixture = computed(() => slots.value.find((s) => s.id === key.value));
const plot = computed(() => pots.value?.[key.value]);
const paused = computed(
  () =>
    !machines.isMachineEnabled(props.id) ||
    production.data.recovery?.['building:' + props.id]?.phase === 'reserved'
);
const powered = computed(() => !paused.value && (machines.powerDispatch.siteEfficiency?.get(props.id) ?? machines.powerGridStats.efficiency) >= 1);
const climate = computed(() => indoorClimate(undefined, false, powered.value));
const percent = computed(() => Math.floor((plot.value?.growth ?? 0) * 100));
const sizes = computed(() =>
  fixture.value?.socket === 'Small'
    ? 'Small plants'
    : fixture.value?.socket === 'Medium'
      ? 'Small and medium plants'
      : 'All plant sizes'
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
async function act(kind: 'pot' | 'pickPot' | 'fruitPot' | 'liftPot') {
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
  <section v-if="slots.length" class="pots" aria-label="Indoor planters" :aria-busy="pending">
    <header v-if="!farm">
      <WorldBuildIcon name="leaf" /><strong>Indoor planters</strong
      ><span>{{ slots.length }} locations</span>
    </header>
    <IconSelect
      v-if="farm"
      label="Small planter"
      :model-value="key"
      :options="options"
      :disabled="pending"
      @update:model-value="key = String($event)"
    />
    <fieldset v-else class="locations" :disabled="pending">
      <legend>Planter location</legend>
      <label v-for="s in slots" :key="s.id" :class="{ selected: key === s.id }">
        <input v-model="key" type="radio" :name="'planter-' + id" :value="s.id" />
        <span
          >{{ s.label }}<small>{{ s.socket }} planter</small></span
        >
        <WorldBuildIcon v-if="key === s.id" name="check" />
      </label>
    </fieldset>
    <div v-if="fixture && !farm" class="capacity">
      <WorldBuildIcon name="grid" /><b>{{ fixture.socket }} capacity</b><span>{{ sizes }}</span>
    </div>
    <article v-if="!farm || plot" class="current" aria-label="Current plant">
      <div class="plant-name">
        <ResourceItemIcon item="flower_seed" decorative />
        <div>
          <small>Growing here</small><b>{{ plot?.genes.name ?? 'Original foliage' }}</b>
        </div>
      </div>
      <template v-if="plot">
        <span class="ancestry"
          >{{ originKinds(plot.genes).join(' × ') }} · Generation {{ plot.genes.generation }}</span
        >
        <small v-if="fixture && !fitsSocket(plot.genes, fixture.socket)"
          >Established plant · keeps growing here</small
        >
        <div class="growth">
          <progress :value="percent" max="100" aria-label="Plant maturity" /><span>{{
            percent === 100 ? 'Mature' : percent + '%'
          }}</span>
        </div>
        <PlantVitals :plot="plot" :climate="climate" :disabled="paused || pending" @pick="act('fruitPot')" />
        <button type="button" :disabled="paused || pending || plot.growth < 1 || plot.health === 0" @click="act('pickPot')">
          <WorldBuildIcon name="collect" />Harvest 2 seeds to backpack
        </button>
        <button v-if="farm" type="button" :disabled="paused || pending" @click="act('liftPot')">
          <WorldBuildIcon name="collect" />Remove plant · keep 1 seed
        </button>
        <small v-else-if="plot.growth < 1">Seeds become available at full maturity.</small>
      </template>
      <small v-else>Plant a seed from your backpack to grow a variety you can harvest.</small>
    </article>
    <div v-if="!farm || (plot && !powered)" class="lighting" :class="{ paused: !powered }">
      <WorldBuildIcon name="power" />
      <div>
        <b>{{ powered ? lightingReading(id).label : 'Growth paused' }}</b
        ><small>{{
          paused
            ? 'Enable this building to resume growth.'
            : !powered
              ? 'Restore full building power to resume growth.'
              : 'Lamps dim in sunlight.'
        }}</small>
      </div>
    </div>
    <div class="planting">
      <SeedPicker v-model="packet" :specialty="farm" :socket="fixture?.socket" :disabled="pending" />
      <p v-if="packet && plot" class="replacement">
        Replaces {{ plot.genes.name }}. Harvest first if you want to keep its seeds.
      </p>
      <p v-else-if="farm && packet && soy.length === soySlots(production.data, id)" class="replacement">
        Returns 1 soy seed.
      </p>
      <button
        v-if="!farm || packet"
        type="button"
        class="primary"
        :disabled="!packet || pending || paused"
        @click="act('pot')"
      >
        <WorldBuildIcon name="leaf" />{{
          pending ? 'Saving…' : plot ? 'Replace plant · use 1 seed' : 'Plant here · use 1 seed'
        }}
      </button>
    </div>
    <small v-if="message" role="status">{{ message }}</small>
  </section>
</template>
<style scoped>
.pots {
  display: grid;
  gap: 14px;
  min-width: 0;
  padding: 16px;
  background: linear-gradient(125deg, #153337, #0d242f);
  color: #daf3eb;
  border-radius: 12px;
  border: 1px solid #395959;
  font: 14px/1.45 system-ui;
}
header,
.capacity,
.lighting,
.plant-name,
.growth {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
header strong {
  font-size: 15px;
}
header > span {
  margin-left: auto;
  font-size: 11px;
  color: #aac9bf;
}
.locations {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  padding: 0;
  border: 0;
  max-height: 180px;
  overflow: auto;
  margin: 0;
}
legend {
  font-size: 12px;
  font-weight: 600;
  padding: 0 0 7px;
  color: #aec9c2;
}
.locations label {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 9px;
  border: 1px solid #355653;
  border-radius: 7px;
  background: #0e282e;
  cursor: pointer;
  font-size: 12px;
  min-width: 0;
}
.locations label.selected {
  background: #21473e;
  border-color: #82cfac;
}
.locations label > span {
  min-width: 0;
  overflow-wrap: anywhere;
}
.locations input {
  margin: 0;
  accent-color: #93dbb7;
  flex: none;
}
.locations .build-icon {
  margin-left: auto;
  width: 15px;
  height: 15px;
}
.capacity {
  font-size: 11px;
  color: #bad4cb;
  flex-wrap: wrap;
  gap: 6px;
}
.capacity .build-icon {
  width: 15px;
  height: 15px;
}
.capacity span {
  margin-left: auto;
}
.current {
  display: grid;
  gap: 8px;
  background: #0b2429;
  border: 1px solid #31524d;
  border-radius: 9px;
  padding: 12px;
}
.plant-name > div {
  display: grid;
  min-width: 0;
  gap: 1px;
}
.plant-name b {
  font-size: 14px;
  overflow-wrap: anywhere;
}
.plant-name :deep(.resource-item-icon) {
  width: 34px;
  height: 34px;
}
.ancestry {
  font-size: 12px;
  color: #bcd9cc;
}
.growth span {
  font-size: 11px;
  min-width: 44px;
  text-align: right;
}
progress {
  flex: 1;
  min-width: 0;
  appearance: none;
  height: 6px;
  border: 0;
  border-radius: 5px;
  overflow: hidden;
  background: #284740;
}
progress::-webkit-progress-bar {
  background: #284740;
}
progress::-webkit-progress-value {
  background: #8bd3af;
}
progress::-moz-progress-bar {
  background: #8bd3af;
}
.lighting {
  align-items: flex-start;
  color: #9eddb6;
  font-size: 12px;
}
.lighting > div {
  display: grid;
  gap: 2px;
}
.lighting.paused {
  color: #e4c391;
}
.planting {
  display: grid;
  gap: 9px;
  padding-top: 12px;
  border-top: 1px solid #34534f;
}
button {
  width: 100%;
  min-width: 0;
  cursor: pointer;
  min-height: 44px;
  padding: 9px;
  color: #d3f5e2;
  background: #173a37;
  border: 1px solid #577e6e;
  border-radius: 7px;
  font: 12px system-ui;
}
button.primary {
  background: #315d47;
  border-color: #7db894;
  font-weight: 650;
}
button:disabled {
  opacity: 0.48;
  cursor: default;
}
button:not(:disabled):hover {
  background: #35654f;
}
button:focus-visible,
.locations label:has(input:focus-visible) {
  outline: 2px solid #bcf5cd;
  outline-offset: 3px;
}
small {
  display: block;
  font-size: 11px;
  line-height: 1.5;
  color: #a9c7bc;
}
.replacement {
  margin: 0;
  color: #e1c996;
  font-size: 11px;
  line-height: 1.5;
}
@media (max-width: 340px) {
  .locations {
    grid-template-columns: 1fr;
  }
  .pots {
    padding: 12px;
  }
}
</style>

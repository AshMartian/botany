<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { ripe, fruitFood } from '@/models/biology/Garden';
import { forestStats } from '@/models/biology/ForestGrid';
import { progress } from '@/models/biology/Botany';
import {
  fieldClimate,
  fieldIssue,
  tankLimit,
  standLimit,
  waterSeconds,
} from '@/models/biology/Outdoor';
import { plantLabel, validFlower } from '@/models/biology/FlowerGenes';
import { canFruit, habitatFit, limits, witherSeconds } from '@/models/biology/PlantClimate';

const props = defineProps<{ id: string; powered: boolean }>();
const production = useProductionStore(),
  pack = useInventoryStore(),
  buildings = useBuildingStore(),
  colony = useColonyStore();
const bio = computed(() => production.data.biology);
const wild = computed(() => forestStats(bio.value));
const level = computed(() => progress(bio.value).level);
const stand = computed(() => bio.value?.stands?.[props.id]);
const plants = computed(() => stand.value?.plants ?? []);
const water = computed(() =>
  pack.items.reduce((n, item) => (item.id === 'water' ? n + item.quantity : n), 0)
);
const supplySeconds = computed(() =>
  Math.max(0, (stand.value?.water ?? 0) * waterSeconds - (stand.value?.elapsed ?? 0))
);
const climate = computed(() => {
  const site = buildings.placedBuildings.find((b) => b.id === props.id);
  return site && bio.value
    ? fieldClimate(
        bio.value,
        site,
        colony.waterContext().engineOrigin,
        colony.data.atmosphere,
        colony.data
      )
    : undefined;
});
const seeds = computed(() =>
  pack.items.flatMap((item) =>
    item.id === 'flower_seed' &&
    item.stackId &&
    item.quantity === 1 &&
    !item.stackable &&
    item.maxStackSize === 1 &&
    validFlower(item.flower)
      ? [{ id: item.stackId, genes: item.flower }]
      : []
  )
);
const selected = ref(''),
  focused = ref(0),
  pending = ref(false),
  confirm = ref(false),
  notice = ref('');
watch(
  seeds,
  (items) => {
    if (!items.some((item) => item.id === selected.value)) selected.value = items[0]?.id ?? '';
  },
  { immediate: true }
);
watch(
  plants,
  (items) => {
    if (!items.some((item) => item.id === focused.value)) focused.value = items[0]?.id ?? 0;
  },
  { immediate: true }
);
watch(focused, () => {
  confirm.value = false;
});
const seed = computed(() => seeds.value.find((item) => item.id === selected.value)?.genes);
const specimen = computed(() => plants.value.find((item) => item.id === focused.value));
const need = computed(() => seed.value && limits(seed.value));
const powerIssue = computed(() => {
  if ((bio.value?.research ?? 0) < 18) return 'Complete Surface mycelium research at the lab.';
  if (!props.powered) return 'Enable the seeder and supply 4 kW.';
  return '';
});
const blocker = computed(() => {
  if (powerIssue.value) return powerIssue.value;
  if (plants.value.length >= standLimit) return 'All ' + standLimit + ' spaces are occupied.';
  if (!seed.value) return 'Choose a packet from the lab or harvest a mature plant.';
  if (!bio.value || !climate.value) return 'Surveying this site…';
  return (
    fieldIssue(bio.value, seed.value, climate.value) ||
    (!water.value ? 'Bring 1 water in your pack.' : '')
  );
});
const condition = computed(() => {
  const plant = specimen.value;
  if (!plant || !climate.value) return '';
  if (plant.health === 0)
    return 'Withered · clears in ' + (witherSeconds - (plant.wither ?? 0)) + ' s';
  const issues = habitatFit(plant.genes, climate.value);
  return (
    issues.join(' · ') ||
    ((plant.health ?? 1) < 1 ? 'Recovering' : plant.growth >= 1 ? 'Mature' : 'Growing')
  );
});
async function run(action: () => Promise<boolean>) {
  if (pending.value) return;
  pending.value = true;
  notice.value = '';
  confirm.value = false;
  try {
    await action();
    notice.value = production.message;
  } finally {
    pending.value = false;
  }
}
const pct = (value: number) => Math.floor(100 * value + 1e-8) + '%';
</script>

<template>
  <section class="field" aria-label="Outdoor planting" data-testid="outdoor-stand">
    <header>
      <svg
        width="23"
        height="23"
        viewBox="0 0 24 24"
        stroke="currentColor"
        stroke-width="1.5"
        fill="none"
        aria-hidden="true"
      >
        <path d="M2 21h20M12 21v-7Q12 3 22 3q0 10-10 11m0 3Q2 17 2 8q10 0 10 9" />
      </svg>
      <h3>Outdoor planting</h3>
      <small>Bio level {{ level }}</small>
    </header>
    <div class="bed">
      <div>
        <label v-if="seeds.length"
          >Seed packet
          <select v-model="selected" aria-label="Seed packet" :disabled="pending">
            <option v-for="(item, i) in seeds" :key="item.id" :value="item.id">
              #{{ i + 1 }} · {{ item.genes.name }} ·
              {{
                item.genes.pioneer === 'mycelium'
                  ? 'Spores'
                  : item.genes.pioneer === 'moss'
                    ? 'Ground cover'
                    : plantLabel(item.genes)
              }}
              · G{{ item.genes.generation }}
            </option>
          </select>
        </label>
        <span v-else>{{
          climate?.rooted
            ? 'The underground network is established.'
            : 'Dawnthread spores can take root in bare regolith.'
        }}</span>
        <p :class="{ warning: blocker }">
          {{
            blocker ||
            (climate && need && climate.moisture < need.moisture
              ? 'The spray supplies the first watering.'
              : 'Suitable for this site')
          }}
        </p>
        <button
          type="button"
          class="plant"
          :disabled="pending || !!blocker"
          @click="run(() => production.spraySeeds(id, selected))"
        >
          Spray {{ seed?.pioneer === 'mycelium' ? 'spores' : 'seed' }} · 1 water
        </button>
      </div>
      <div v-if="climate" class="climate">
        <span>Conditions</span><span>Here</span><span>{{ need ? 'Seed needs' : '' }}</span>
        <span>Soil</span
        ><b :class="{ warning: need && climate.soil < need.soil }">{{ pct(climate.soil) }}</b
        ><span>{{ need ? '≥ ' + pct(need.soil) : '' }}</span>
        <span>Moisture</span>
        <b :class="{ warning: need && climate.moisture < need.moisture }">{{
          pct(climate.moisture)
        }}</b>
        <span>{{ need ? '≥ ' + pct(need.moisture) : '' }}</span>
        <span>Mycelium</span>
        <b>{{ climate.rooted ? 'Rooted' : 'Absent' }}</b>
        <span>{{ seed?.pioneer === 'moss' ? 'Required' : '' }}</span>
        <span>Daily low</span
        ><b
          :class="{
            warning: need && (climate.temperature < need.minC || climate.temperature > need.maxC),
          }"
          >{{ climate.temperature.toFixed(1) }} °C</b
        >
        <span>{{ need ? need.minC + ' to ' + need.maxC + ' °C' : '' }}</span>
        <span>Pressure</span
        ><b
          :class="{
            warning: need && (climate.pressure < need.minKPa || climate.pressure > need.maxKPa),
          }"
          >{{ climate.pressure.toFixed(2) }} kPa</b
        >
        <span>{{ need ? need.minKPa + '–' + need.maxKPa + ' kPa' : '' }}</span>
      </div>
    </div>
    <div class="supply">
      <div>
        <strong>{{ plants.length }} / {{ standLimit }} plants</strong>
        <span>{{ plants.length && stand?.spray ? 'Spraying' : stand?.status }}</span>
      </div>
      <div class="reserve">
        <span
          >Reserve {{ stand?.water ?? 0 }} / {{ tankLimit }}
          <template v-if="supplySeconds">· {{ supplySeconds }} s</template></span
        >
        <progress
          aria-label="Water reserve"
          :value="supplySeconds / waterSeconds"
          :max="tankLimit"
        />
      </div>
      <button
        type="button"
        :disabled="pending || !!powerIssue || !water || (stand?.water ?? 0) >= tankLimit"
        @click="run(() => production.waterStand(id))"
      >
        Water plants · 1 water
      </button>
    </div>
    <span
      >{{ water }} water in pack · Each unit waters the whole patch for {{ waterSeconds }} seconds.
      Keep spores watered to build soil. Priming the bed with 2 L extends the spray’s reach from 24
      to 32 m.</span
    >
    <div class="wild" v-if="wild.count">
      <strong>Wild growth across the colony</strong>
      <span
        >Est. {{ wild.count.toLocaleString() }} plants · {{ wild.trees.toLocaleString() }} trees ·
        Gen {{ wild.generation }}</span
      >
      <span
        >{{ Object.keys(bio?.forest?.chunks ?? {}).length.toLocaleString() }} terrain chunks · Wild
        plants keep growing while you travel.</span
      >
    </div>
    <template v-if="specimen">
      <div class="monitor">
        <label
          >Inspect plant
          <select v-model="focused" aria-label="Inspect plant" :disabled="pending">
            <option v-for="p in plants" :key="p.id" :value="p.id">
              #{{ p.id }} · {{ p.genes.name }} ·
              {{
                p.health === 0
                  ? 'Withering'
                  : p.fruit === 1
                    ? 'Fruit ready'
                    : p.growth === 1
                      ? p.genes.pioneer === 'mycelium'
                        ? 'Spores ready'
                        : 'Seeds ready'
                      : pct(p.growth)
              }}
            </option>
          </select>
        </label>
        <div>
          <strong :class="{ warning: (specimen.health ?? 1) < 1 }">{{ condition }}</strong>
          <span
            >Health {{ pct(specimen.health ?? 1) }} · Growth {{ pct(specimen.growth)
            }}<template v-if="canFruit(specimen.genes)">
              · Fruit {{ pct(specimen.fruit ?? 0) }}</template
            ></span
          >
        </div>
      </div>
      <div class="actions">
        <button
          type="button"
          :disabled="pending || !!powerIssue || specimen.health === 0 || specimen.growth !== 1"
          @click="run(() => production.harvestStand(id, focused))"
        >
          Harvest {{ specimen.genes.pioneer === 'mycelium' ? 'spores' : 'seeds' }}
        </button>
        <button
          v-if="canFruit(specimen.genes)"
          type="button"
          :disabled="pending || !!powerIssue || !ripe(specimen)"
          @click="run(() => production.pickOutdoorFruit(id, focused))"
        >
          Pick fruit · {{ fruitFood(specimen) }} food
        </button>
        <button
          type="button"
          class="remove"
          :disabled="pending || !!powerIssue"
          @click="confirm ? run(() => production.clearStand(id, focused)) : (confirm = true)"
        >
          {{ confirm ? 'Confirm removal' : 'Remove' }}
        </button>
        <button v-if="confirm" type="button" @click="confirm = false">Cancel</button>
      </div>
    </template>
    <p v-if="notice" role="status">{{ notice }}</p>
  </section>
</template>

<style scoped>
.wild {
  display: grid;
  gap: 3px;
  border-left: 2px solid #79d5aa;
  padding: 2px 10px;
  color: #b9ddd0;
}
.wild strong {
  color: #a7efc5;
}

.field {
  display: grid;
  gap: 13px;
  padding: 16px;
  border-radius: 11px;
  border: 1px solid #345d59;
  background: linear-gradient(120deg, #142e30, #101f29);
  color: #b1ceca;
  font:
    13px/1.4 system-ui,
    sans-serif;
  font-variant-numeric: tabular-nums;
}
header,
.actions,
.supply {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
header {
  color: #94ebbf;
}
h3 {
  font-size: 16px;
  color: #eefcf6;
  margin: 0;
}
small {
  margin-left: auto;
  font-size: 12px;
  border: 1px solid #336957;
  border-radius: 15px;
  padding: 3px 9px;
}
.bed,
.monitor {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 270px), 1fr));
  align-items: center;
  gap: 12px;
}
.bed > div,
.supply > div,
.monitor > div,
label {
  display: grid;
  gap: 6px;
  min-width: 0;
}
select,
button {
  font: inherit;
  border-radius: 6px;
  border: 1px solid #436863;
  color: #cef4e2;
  background: #1f403f;
  padding: 8px;
  min-height: 36px;
}
select {
  width: 100%;
  min-width: 0;
  background: #0c1d22;
  text-overflow: ellipsis;
}
button {
  cursor: pointer;
  font-weight: 600;
}
button:hover:enabled {
  filter: brightness(1.22);
}
button:disabled {
  opacity: 0.53;
  cursor: default;
}
button:focus-visible,
select:focus-visible {
  outline: 2px solid #adf3d4;
  outline-offset: 2px;
}
.plant {
  background: #86dfba;
  color: #0c312c;
}
.remove {
  margin-left: auto;
  background: transparent;
  color: #ffb499;
  border-color: #815249;
}
p {
  margin: 0;
  color: #94efbd;
}
.climate {
  padding: 10px 12px;
  border: 1px solid #334e51;
  background: #11242b;
  border-radius: 8px;
  grid-template-columns: auto auto auto;
}
.climate span:nth-child(-n + 3) {
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #8da9ac;
  padding-bottom: 5px;
  border-bottom: 1px solid #2e464c;
}
strong,
b {
  color: #e4faf2;
}
.warning {
  color: #ffc38b;
}
.supply,
.monitor {
  border-top: 1px solid #2c4850;
  padding-top: 12px;
}
.reserve {
  flex: 1 0 110px;
}
progress {
  width: 100%;
  height: 8px;
  accent-color: #58cfe5;
}
@media (max-width: 470px) {
  .field {
    padding: 10px;
  }
  .climate {
    font-size: 12px;
    padding: 8px;
  }
  .actions button {
    flex: 1 0 auto;
  }
}
</style>

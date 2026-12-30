<script setup lang="ts">
import { computed, defineAsyncComponent, ref, watch } from 'vue';
import { progress, discoveryXP } from '@/models/biology/Botany';
import type { PlantArt } from '@/models/biology/PlantArt';
import PigmentEditor from './PigmentEditor.vue';
import { seedSize } from '@/models/biology/HomePlanters';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
import {
  crossFlower,
  validFlower,
  kindOf,
  originKinds,
  type Dials,
} from '@/models/biology/FlowerGenes';

const SeedPreview = defineAsyncComponent(() => import('./SeedPreview.vue'));
const props = defineProps<{ id: string }>();
const production = useProductionStore(),
  pack = useInventoryStore(),
  machines = useMachineStore();
const unlocked = computed(() => (production.data.biology?.research ?? 0) >= 18);
const fullLab = computed(() => (production.data.biology?.research ?? 0) >= 96);
const stats = computed(() => progress(production.data.biology));
const level = computed(() => stats.value.controls);
const customName = ref('');
function edit(art?: PlantArt) {
  const next = { ...dials.value };
  if (art) next.art = art;
  else delete next.art;
  dials.value = next;
  message.value = '';
}
const soil = computed(() => production.data.units[props.id]?.stock.soil ?? 0);
const pending = ref(false),
  message = ref('');
const paused = computed(() => !machines.isMachineEnabled(props.id));
const expanded = ref(true);
const seeds = computed(() =>
  pack.items.flatMap((item) =>
    item.id === 'flower_seed' &&
    item.stackId &&
    item.quantity === 1 &&
    !item.stackable &&
    item.maxStackSize === 1 &&
    validFlower(item.flower) &&
    (fullLab.value || item.flower.pioneer)
      ? [{ id: item.stackId, genes: item.flower }]
      : []
  )
);
const a = ref(''),
  b = ref('');
const dials = ref<Dials>({});
const controls = [
  { key: 'size', label: 'Size', min: 0.65, max: 1.45, step: 0.01 },
  { key: 'petals', label: 'Petals', min: 4, max: 14, step: 1 },
  { key: 'curl', label: 'Curl', min: 0, max: 1, step: 0.01 },
] as const;
type Trait = (typeof controls)[number]['key'];
const parents = computed(() =>
  [a.value, b.value].map((id) => seeds.value.find((s) => s.id === id))
);
const hybrid = computed(() => {
  const [left, right] = parents.value;
  if (!left || !right || left.id === right.id) return;
  const result = crossFlower(left.genes, right.genes, dials.value);
  return production.data.biology?.botany?.species[result.key]?.genes ?? result;
});
const known = computed(
  () => hybrid.value && production.data.biology?.botany?.species[hybrid.value.key]
);
watch(
  seeds,
  (items) => {
    const has = (key: string) => items.some((s) => s.id === key);
    // Harvesting yields twins. Prefer a different variety for a missing parent,
    // while allowing the player to select both packets from one harvest.
    function partner(id: string) {
      const other = items.find((s) => s.id === id);
      return (
        (items.find((s) => s.genes.key !== other?.genes.key) ?? items.find((s) => s.id !== id))
          ?.id ?? ''
      );
    }
    if (!has(a.value)) a.value = partner(b.value) || items[0]?.id || '';
    if (!has(b.value) || b.value === a.value) b.value = partner(a.value);
  },
  { immediate: true }
);
watch([a, b, () => props.id], () => {
  customName.value = '';
  dials.value = {};
});
watch(
  () => stats.value.level,
  (lvl, oldLevel) => {
    if (lvl < oldLevel) dials.value = {};
  }
);
watch(
  () => props.id,
  () => {
    expanded.value = true;
    message.value = '';
  }
);
function choose(index: number, value: string) {
  const [current, other] = index ? [b, a] : [a, b];
  if (value === other.value) other.value = current.value;
  current.value = value;
  message.value = '';
}
function tune(index: number, value: number) {
  const c = controls[index];
  if (!c || index >= level.value || !Number.isFinite(value) || value < c.min || value > c.max)
    return;
  dials.value = { ...dials.value, [c.key]: value };
  message.value = '';
}
function traitLabel(control: (typeof controls)[number]) {
  if (control.key !== 'petals' || !hybrid.value) return control.label;
  return { tree: 'Foliage', vine: 'Leaves', mushroom: 'Lobes', flower: 'Petals' }[
    kindOf(hybrid.value)
  ];
}
function display(key: Trait, value: number) {
  if (key === 'size') return value.toFixed(2) + '×';
  if (key === 'curl') return Math.round(value * 100) + '%';
  return String(value);
}
async function submit(study = false) {
  if (!unlocked.value || pending.value || paused.value) return;
  if (study ? !soil.value || level.value >= controls.length : !hybrid.value) return;
  pending.value = true;
  message.value = '';
  try {
    if (study) await production.studyFlowers(props.id);
    else if (customName.value.trim() && !known.value)
      await production.spliceSeeds(
        props.id,
        a.value,
        b.value,
        { ...dials.value },
        customName.value
      );
    else await production.spliceSeeds(props.id, a.value, b.value, { ...dials.value });
    message.value = production.message;
  } finally {
    pending.value = false;
  }
}
</script>
<template>
  <div v-if="!unlocked" class="bench-locked">
    Seed workbench · Complete Surface mycelium to unlock.
  </div>
  <section
    v-else
    class="seed-bench"
    aria-label="Seed workbench"
    data-testid="seed-workbench"
    @keydown="$event.key !== 'Escape' && $event.stopPropagation()"
  >
    <button
      class="bench-toggle"
      type="button"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.7"
        aria-hidden="true"
      >
        <path d="M12 22v-8C4 14 2 9 2 5c6 0 10 3 10 9m0-3c0-6 4-9 10-9 0 5-3 9-10 9" />
      </svg>
      Seed workbench <span>{{ seeds.length }} in pack</span>
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.7"
        aria-hidden="true"
        :class="{ active: expanded }"
      >
        <path d="m3 6 5 5 5-5" />
      </svg>
    </button>
    <div v-if="expanded" class="work">
      <div class="parents" v-if="seeds.length >= 2">
        <label v-for="(s, i) in parents" :key="i">
          <span
            ><i :style="{ background: 'hsl(' + (s?.genes.hue ?? 0) + ' 75% 68%)' }"></i>Parent
            {{ i ? 'B' : 'A' }}</span
          >
          <select
            :aria-label="i ? 'Parent B' : 'Parent A'"
            :disabled="pending"
            :value="s?.id"
            @change="choose(i, ($event.target as HTMLSelectElement).value)"
          >
            <option v-for="(seed, k) in seeds" :key="seed.id" :value="seed.id">
              {{ seed.genes.name }} ·
              {{ seed.genes.pioneer ?? originKinds(seed.genes).join(' × ') }} · {{ k + 1 }}
            </option>
          </select>
        </label>
      </div>
      <div v-else class="prompt">
        <b>{{ seeds.length ? 'Find one more plant seed' : 'Collect two plant seeds' }}</b>
        <span v-if="!fullLab"
          >Use starter seeds from the lab. Complete Lantern moths to splice other species.</span
        >
        <span v-else
          >Harvest trees, vines, mushrooms or flowers in a living dome or Glasshouse Forest. Bring
          both to a staffed, powered lab.</span
        >
      </div>
      <template v-if="hybrid">
        <SeedPreview :genes="hybrid" />
        <PigmentEditor
          v-if="stats.level >= 5"
          :level="stats.level"
          :genes="hybrid"
          :changes="dials.art"
          :disabled="pending"
          @change="edit"
        />

        <div class="traits">
          <small class="ancestry"
            >{{ hybrid.pioneer ?? originKinds(hybrid).join(' × ') }} · Gen {{ hybrid.generation }} ·
            {{ seedSize(hybrid) }} socket</small
          >
          <small class="hint"
            >A sets the shape. For a hardier strain, pair it with moss or mycelium and repeat with
            the offspring.</small
          >
          <div class="bar">
            <b>Traits · {{ level }} / 3</b>
            <button
              type="button"
              class="reset"
              :disabled="pending || !Object.keys(dials).length"
              @click="dials = {}"
            >
              Reset traits
            </button>
          </div>
          <label
            v-for="(control, i) in controls"
            :key="control.key"
            :class="{ locked: i >= level }"
          >
            <span>{{ traitLabel(control) }}</span>
            <input
              type="range"
              :aria-label="traitLabel(control)"
              :min="control.min"
              :max="control.max"
              :step="control.step"
              :disabled="pending || i >= level"
              :value="hybrid[control.key]"
              :aria-valuetext="display(control.key, hybrid[control.key])"
              @input="tune(i, ($event.target as HTMLInputElement).valueAsNumber)"
            />
            <span class="value">
              <svg
                v-if="i >= level"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                role="img"
                aria-label="Locked"
              >
                <rect x="3" y="7" width="10" height="8" rx="1.5" />
                <path d="M5 7V5a3 3 0 0 1 6 0v2" />
              </svg>
              {{ display(control.key, hybrid[control.key]) }}
            </span>
          </label>
        </div>
      </template>
      <button
        v-if="fullLab && level < controls.length"
        type="button"
        class="study"
        :disabled="paused || pending || !soil"
        @click="submit(true)"
      >
        Study {{ traitLabel(controls[level]).toLowerCase() }} · 1 soil
        <span>{{ soil }} in lab</span>
      </button>
      <div v-if="paused" class="hint">Enable the lab to continue.</div>
      <div v-else-if="fullLab && level < controls.length && !soil" class="hint">
        Earn Bio XP or load soil to unlock the next trait.
      </div>
      <template v-if="hybrid">
        <label v-if="!known" class="nickname">
          <span>Species name <small>Optional</small></span>
          <input
            v-model="customName"
            maxlength="48"
            :placeholder="hybrid.name"
            :disabled="pending"
            aria-label="Species name"
          />
        </label>
        <div class="bonus">
          {{
            known
              ? 'Already catalogued · No new discovery XP'
              : 'New discovery · +' + discoveryXP + ' Bio XP'
          }}
        </div>
        <button class="splice" type="button" :disabled="paused || pending" @click="submit()">
          Splice seeds
        </button>
        <div class="hint">
          A staffed, powered lab uses both parents to make one seed for your pack.
        </div>
      </template>
      <div v-if="message" class="receipt" role="status">{{ message }}</div>
    </div>
  </section>
</template>
<style scoped>
.nickname {
  display: grid;
  gap: 5px;
}
.nickname span {
  display: flex;
  justify-content: space-between;
}
.nickname small {
  color: #9fc3b6;
}
.nickname input {
  min-width: 0;
  box-sizing: border-box;
  width: 100%;
  font: inherit;
  color: #e0fff0;
  background: #0f2226;
  border: 1px solid #497971;
  border-radius: 7px;
  padding: 9px;
}
.nickname input::placeholder {
  color: #9cbdb5;
}
.bonus {
  color: #b7ed9a;
  font-size: 12px;
  font-weight: 600;
}

.seed-bench,
.bench-locked {
  font:
    13px/1.4 system-ui,
    sans-serif;
  min-width: 0;
  color: #ebfcf5;
  border-top: 1px solid #446765;
  padding-top: 8px;
}
.bench-locked,
.hint,
.prompt span {
  color: #b7cece;
}
.seed-bench button {
  display: flex;
  align-items: center;
  border-radius: 7px;
  padding: 7px 10px;
  gap: 7px;
  background: none;
  color: inherit;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  border: 1px solid #477872;
  min-height: 36px;
}
.seed-bench button:disabled {
  opacity: 0.59;
  cursor: default;
}
.seed-bench :focus-visible {
  outline: 2px solid #fff0ae;
  outline-offset: 2px;
}
.seed-bench .bench-toggle,
.seed-bench .reset {
  padding: 2px 0;
  min-height: 28px;
  color: #93efd4;
  border: 0;
}
.seed-bench .bench-toggle {
  width: 100%;
  font-size: 14px;
}
.bench-toggle svg:first-child {
  width: 19px;
}
.bench-toggle svg:last-child {
  width: 16px;
}
.bench-toggle .active {
  transform: rotate(180deg);
}
.bench-toggle span,
.study span {
  margin-left: auto;
  font-size: 12px;
  font-weight: 400;
  color: #c6dcdb;
}
.work,
.traits,
.prompt {
  display: grid;
  min-width: 0;
  gap: 8px;
}
.work {
  margin-top: 8px;
  grid-template-columns: minmax(0, 1fr);
}
.prompt {
  gap: 2px;
  padding: 10px;
  background: #0b2228;
  border-radius: 7px;
}
.parents {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}
.parents label,
.traits {
  min-width: 0;
}
.parents span,
.value,
.bar {
  display: flex;
  gap: 5px;
  align-items: center;
}
.parents span {
  font-size: 12px;
  color: #c4d9d9;
  margin-bottom: 3px;
}
.parents i {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.parents select {
  width: 100%;
  min-width: 0;
  padding: 7px 3px;
  background: #0d2128;
  border: 1px solid #466664;
  color: #effff9;
  border-radius: 5px;
  font: inherit;
  text-overflow: ellipsis;
  cursor: pointer;
}
.ancestry {
  color: #a8e5c3;
  font-size: 13px;
  text-transform: capitalize;
}
.traits {
  gap: 0;
}
.traits label {
  display: grid;
  align-items: center;
  grid-template-columns: 44px minmax(0, 1fr) 61px;
  gap: 6px;
  min-height: 30px;
}
.traits input {
  width: 100%;
  accent-color: #83dcb5;
  cursor: pointer;
  margin: 0;
  height: 23px;
}
.traits .locked {
  color: #adc1c3;
}
.traits input:disabled {
  cursor: default;
  opacity: 0.48;
}
.bar {
  justify-content: space-between;
}
.value {
  font-variant-numeric: tabular-nums;
  justify-content: flex-end;
}
.value svg {
  width: 13px;
  color: #e3be8d;
}
.seed-bench .study {
  color: #f5d6aa;
  border-color: #74563b;
  background: #3c3026;
}
.seed-bench .splice {
  justify-content: center;
  background: #8ee2c1;
  color: #102d27;
  font-size: 14px;
}
.seed-bench .splice:not(:disabled):hover {
  background: #c2ffe2;
}
.hint,
.receipt {
  font-size: 12px;
}
.receipt {
  color: #ffe2b2;
}
/* Fit the stage and controls together in the wide machine console. The
   construction sidebar can stay narrow even on a large display. */
.seed-bench {
  container-type: inline-size;
}
@container (min-width: 600px) {
  .work:has(> .specimen) {
    grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
    column-gap: 18px;
    align-items: start;
  }
  .work > .specimen {
    grid-column: 1;
    grid-row: 1 / span 7;
  }
  .work:has(> .specimen) > :not(.specimen) {
    grid-column: 2;
  }
}
</style>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { foodStage } from '@/models/machines/Freshness';
import { SOY_BUFFER, SOY_POTS, SOY_SECONDS, newSoyTray, soySlots } from '@/models/biology/Soy';
import { soyCups, soyStage } from '@/models/biology/SoyView';
import { ringSlots } from '@/models/biology/HomePlanters';
import { useColonyStore } from '@/stores/colonyStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { lightingReading } from '@/stores/growLights';
import { useMachineStore } from '@/stores/machineStore';
import { canRecoverSoy, recoverSoy } from '@/stores/soySetup';
import WorldBuildIcon from './WorldBuildIcon.vue';
import PlanterPanel from './PlanterPanel.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';

const props = defineProps<{ id: string }>();
const colony = useColonyStore();
const production = useProductionStore(),
  machines = useMachineStore(),
  pack = useInventoryStore();
const tray = computed(() => production.data.soy?.[props.id] ?? newSoyTray());
const slots = computed(() => soySlots(production.data, props.id));
const plots = computed(() => production.data.biology?.planters?.[props.id]);
const planted = computed(() => soyCups(tray.value.planted, plots.value));
const stage = computed(() => soyStage(tray.value.soil, tray.value.progress));
const cups = computed(() =>
  Array.from({ length: SOY_POTS }, (_, i) => {
    if (planted.value.includes(i)) return 'soy';
    const slot = ringSlots[i / 3];
    return slot && plots.value?.[slot.id] ? 'specialty' : 'empty';
  })
);
const rate = computed(() => machines.irrigation.get(props.id)?.litresPerMinute ?? 0);
const lights = computed(() => lightingReading(props.id));
const demand = computed(() => (tray.value.planted || slots.value) / SOY_POTS);
const seconds = computed(() =>
  Math.ceil((SOY_SECONDS - tray.value.progress) / Math.min(1, rate.value / demand.value))
);
const count = (key: string) => pack.items.reduce((n, i) => n + (i.id === key ? i.quantity : 0), 0);
const seeds = computed(() => count('soy_seed') + tray.value.savedSeeds);
const unit = computed(() => production.data.units[props.id]);
const output = computed(() => unit.value?.stock);
const food = computed(() => output.value?.food ?? 0);
const spoiled = computed(() => output.value?.spoiled_food ?? 0);
const reserved = computed(() => {
  if (tray.value.packed) return 0;
  const paid = colony.data.gardenReceipts['soy:' + props.id] ?? 0;
  return Number(paid.toFixed(1));
});
const queued = computed(() => !!output.value?.enriched_soil);
const enriched = computed(() => queued.value || (!count('soil') && count('enriched_soil') > 0));
const needSoil = computed(() => !tray.value.soil && !count('soil') && !enriched.value);
const ripe = computed(() => tray.value.progress === SOY_SECONDS);
const short = computed(() => needSoil.value || seeds.value < slots.value);
const pending = ref(false),
  error = ref('');
const locked = computed(
  () =>
    pending.value ||
    !production.ready ||
    production.data.recovery?.['building:' + props.id]?.phase === 'reserved'
);
const biomass = computed(() => tray.value.biomass + (output.value?.biomass ?? 0));
const collect = computed(() =>
  [
    biomass.value && biomass.value + ' biomass',
    tray.value.savedSeeds && tray.value.savedSeeds + ' seeds',
  ]
    .filter(Boolean)
    .join(' + ')
);
async function act(command: (id: string) => Promise<boolean>) {
  if (locked.value) return;
  pending.value = true;
  error.value = '';
  try {
    if (!(await command(props.id))) error.value = production.message || 'Could not save. Retry.';
  } finally {
    pending.value = false;
  }
}
async function toggle(e: Event) {
  const input = e.target as HTMLInputElement;
  const enabled = input.checked;
  if (enabled !== tray.value.auto) await act((id) => production.setSoyAuto(id, enabled));
  input.checked = tray.value.auto;
}
</script>
<template>
  <section class="soy" aria-label="Soy tray" data-testid="soy-tray" :aria-busy="pending">
    <header>
      <strong>{{ tray.planted ? tray.planted + ' soy plants' : slots + ' empty pots' }}</strong>
      <span>{{
        !tray.planted
          ? SOY_SECONDS + ' s / crop'
          : ripe
            ? 'Ripe · Buffer full'
            : !rate
              ? Math.floor((100 * tray.progress) / SOY_SECONDS) + '%'
              : seconds + ' s left'
      }}</span>
    </header>
    <div class="controls">
      <span data-testid="garden-light"
        >{{ lights.label }} · {{ lights.power }} {{ lights.limited ? 'supplied' : 'total' }}</span
      >
      <span>{{ +(tray.planted ? rate : demand).toFixed(2) }} L/min</span>
    </div>
    <div class="tray" aria-hidden="true">
      <svg v-for="(cup, i) in cups" :key="i" :data-cup="cup" viewBox="0 0 44 44">
        <circle cx="22" cy="22" r="19" fill="#243c47" stroke="#75a2ab" stroke-width="2" />
        <circle
          cx="22"
          cy="22"
          r="15"
          :fill="tray.soil || cup === 'specialty' ? '#684532' : '#081922'"
          stroke="#adc1b9"
        />
        <path
          v-if="cup === 'specialty'"
          d="M22 17Q27 4 29 16Q43 15 29 24Q38 37 22 28Q6 37 15 24Q1 15 15 16Q17 4 22 17"
          fill="#efacdf"
        />
        <g
          v-else-if="cup === 'soy' && stage > 1"
          :transform="
            'translate(22 22) rotate(' + ((i * 53) % 180) + ') scale(' + (0.25 + stage * 0.15) + ')'
          "
        >
          <path d="M0 0Q-14 5 -18 -10Q-2 -15 0 0" fill="#80cf76" />
          <path d="M0 0Q-4 -14 16 -16Q20 0 0 0" fill="#bfea83" />
          <path
            v-if="stage >= 4"
            d="M0 0Q15 -2 11 17Q-5 14 0 0M0 0Q-14 -1 -14 14Q0 16 0 0"
            fill="#55b785"
          />
          <path d="M-12 -7 L0 0 11 -11" fill="none" stroke="#316c46" stroke-width="1.5" />
        </g>
        <ellipse v-else-if="cup === 'soy'" cx="22" cy="22" rx="5" ry="4" fill="#ffda82" />
      </svg>
    </div>
    <progress
      v-if="tray.planted"
      aria-label="Soy growth"
      :max="SOY_SECONDS"
      :value="tray.progress"
    />
    <template v-else>
      <div class="cost">
        <span :class="{ issue: needSoil }"
          ><ResourceItemIcon
            :item="enriched && !tray.soil ? 'enriched_soil' : 'soil'"
            decorative
          />{{
            tray.soil
              ? 'Soil loaded'
              : needSoil
                ? 'Need 1 soil'
                : enriched
                  ? '1 enriched soil'
                  : '1 soil'
          }}</span
        >
        <span :class="{ issue: seeds < slots }"
          ><ResourceItemIcon item="soy_seed" decorative />{{
            seeds < slots ? 'Need ' + (slots - seeds) + ' more' : slots + ' of ' + seeds
          }}
          soy seeds</span
        >
      </div>
      <small v-if="seeds < slots && !canRecoverSoy(id)">Craft 14 soy seeds from 1 biomass.</small>
      <button
        v-if="short && canRecoverSoy(id)"
        class="sow"
        type="button"
        :disabled="locked"
        @click="act(recoverSoy)"
      >
        Restore starter kit
      </button>
      <button
        v-else
        type="button"
        class="sow"
        data-quest="sow-soy"
        :disabled="short || locked || !machines.isMachineEnabled(id)"
        @click="act(production.sowSoy)"
      >
        <WorldBuildIcon name="leaf" />{{ tray.soil ? 'Sow' : 'Load soil & sow' }} {{ slots }}
      </button>
    </template>
    <div class="controls">
      <label>
        <input
          type="checkbox"
          aria-label="Auto-sow saved seeds"
          :checked="tray.auto"
          :disabled="locked"
          @change="toggle"
        />
        Auto-sow
      </label>
      <span v-if="tray.enrichedPots || (tray.soil && queued)">Enriched · +25%</span>
      <button
        v-else-if="tray.soil && count('enriched_soil')"
        type="button"
        :disabled="locked"
        @click="act((site) => production.transfer(site, 'enriched_soil', 1, 'deposit'))"
      >
        <ResourceItemIcon item="enriched_soil" decorative />Enrich · +25%
      </button>
    </div>
    <div role="status" class="receipt">
      <span v-if="error" class="issue">{{ error }}</span>
      <span v-else-if="tray.harvests || food || spoiled">
        Food {{ food }}/{{ SOY_BUFFER
        }}<template v-if="food"> · {{ foodStage(unit) || 'Fresh' }}</template
        ><template v-else-if="reserved"> · {{ reserved }} to pantry</template
        ><span v-if="spoiled" class="issue"> · {{ spoiled }} spoiled</span>
      </span>
      <span v-else
        >{{ Number(demand.toFixed(2)) }} food ·
        {{ demand === 1 ? '1 biomass' : 'partial biomass' }} · O₂</span
      >
    </div>
    <div v-if="collect || food || spoiled" class="controls actions">
      <button
        v-if="spoiled"
        type="button"
        :disabled="locked"
        @click="act((site) => production.transfer(site, 'spoiled_food', 1, 'withdraw'))"
      >
        <ResourceItemIcon item="spoiled_food" decorative />Take spoiled
      </button>
      <button v-if="food" type="button" :disabled="locked" @click="act(production.packSoyFood)">
        <ResourceItemIcon item="food" decorative />Take 1 food
      </button>
      <button
        v-if="collect"
        type="button"
        :aria-label="'Collect ' + collect"
        :disabled="locked"
        @click="act(production.collectSoy)"
      >
        <ResourceItemIcon v-if="biomass" item="biomass" decorative />
        <ResourceItemIcon v-else item="soy_seed" decorative />
        Collect {{ collect }}
      </button>
    </div>
  </section>
  <details class="specialty">
    <summary>Specialty plants · {{ SOY_POTS - slots }} / {{ ringSlots.length }}</summary>
    <PlanterPanel :id="id" />
  </details>
</template>
<style scoped>
.soy {
  display: grid;
  gap: 8px;
  padding: 12px;
  border-radius: 12px;
  border: 1px solid #406368;
  background: linear-gradient(135deg, #14363a, #0d2430);
  color: #e0f2ed;
  font-size: 14px;
}
header,
.controls,
.cost,
.cost span,
label,
.soy button {
  display: flex;
  align-items: center;
  gap: 6px;
}
header,
.controls,
.cost {
  gap: 4px 12px;
  flex-wrap: wrap;
}
header,
.controls {
  justify-content: space-between;
}
header strong {
  font-size: 16px;
}
header span,
.controls span {
  color: #bcd3dc;
  font-variant-numeric: tabular-nums;
}
.controls span {
  font-size: 13px;
}
.tray {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  justify-items: center;
  padding: 6px;
  gap: 3px;
  background: #081c26;
  border-radius: 8px;
}
.tray svg {
  width: 100%;
  max-width: 40px;
}
.soy button img,
.cost img {
  width: 24px;
  height: 24px;
}
.receipt {
  color: #a3eccb;
}
.issue {
  color: #ffcb8a;
}
progress,
input {
  accent-color: #85e9c1;
}
progress {
  width: 100%;
  height: 8px;
}
.soy button {
  justify-self: start;
  min-height: 44px;
  font-weight: 600;
}
.soy .actions {
  gap: 4px;
  justify-content: flex-start;
}
.soy .actions button {
  padding: 5px 9px;
  font-size: 14px;
}
.soy .sow {
  color: #0b3029;
  background: #93edc3;
  border: none;
  padding: 8px 16px;
}
.soy .sow:hover:enabled {
  background: #bcffdf;
}
label,
summary {
  min-height: 44px;
  cursor: pointer;
}
input {
  margin: 0;
  width: 18px;
  height: 18px;
}
summary {
  padding: 12px;
  color: #d7e8ec;
  background: #102532;
  border-radius: 8px;
}
summary:focus-visible,
label:focus-within {
  outline: 2px solid #89e3e7;
  outline-offset: 2px;
}
</style>

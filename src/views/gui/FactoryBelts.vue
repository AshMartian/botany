<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  bayCatalog,
  beltItems,
  beltError,
  BELT_COST,
  BELT_SECONDS,
  type FactoryBay,
  type FactoryBelt,
} from '@/models/machines/FactoryBays';
import { getItemDisplayName as name, getItemIconById } from '@/models/inventory/ItemIconRegistry';
import { useMaterialStore } from '@/stores/materialStore';
import { BELT_KW, beltKey } from '@/models/machines/FactoryEnergy';
import WorldBuildIcon from './WorldBuildIcon.vue';
const props = defineProps<{
  bays: (FactoryBay | null)[];
  belts: FactoryBelt[];
  pending: boolean;
  running: string[];
}>();
defineEmits<{
  power: [belt: FactoryBelt];
  connect: [from: number, to: number, item: string];
  disconnect: [belt: FactoryBelt];
}>();
const materials = useMaterialStore();
const ports = computed(() => [-1, ...props.bays.flatMap((bay, i) => (bay ? [i] : []))]);
const from = ref(-1),
  to = ref(0),
  item = ref('');
watch(
  ports,
  (p) => {
    if (!p.includes(from.value)) from.value = -1;
    if (!p.includes(to.value)) to.value = p[1] ?? -1;
  },
  { immediate: true }
);
const items = computed(() => beltItems(props.bays, from.value, to.value));
watch(
  items,
  (ids) => {
    if (!ids.includes(item.value)) item.value = ids[0] ?? '';
  },
  { immediate: true }
);
const error = computed(() => beltError(props.bays, props.belts, from.value, to.value, item.value));
function port(i: number) {
  const bay = props.bays[i];
  return bay ? i + 1 + ' · ' + bayCatalog[bay.kind].name : 'Shared buffer';
}
</script>
<template>
  <section class="lines" data-testid="factory-belts">
    <strong
      ><WorldBuildIcon name="belt" /> Internal belts · {{ BELT_SECONDS }} powered seconds per
      delivery · {{ BELT_KW }} kW each</strong
    >
    <div class="example">
      <span><img :src="getItemIconById('regolith')" alt="" />6 Regolith</span> → Mill × 2 →
      <span><img :src="getItemIconById('iron')" alt="" />2 Iron</span> → Press × 1 →
      <span><img :src="getItemIconById('wire')" alt="" />3 Wire</span>
    </div>
    <small
      >Queue both machines. A connected input uses only its belt. Unconnected ports use shared
      stock.</small
    >
    <div v-for="b in belts" :key="b.from + '-' + b.to + '-' + b.item" class="line">
      <div>
        <b>{{ port(b.from) }} → {{ port(b.to) }}</b>
        <span
          ><img :src="getItemIconById(b.item)" alt="" />{{ name(b.item) }} ·
          {{
            b.cargo
              ? b.cargo.quantity + (b.cargo.progress === 1 ? ' waiting at inlet' : ' in transit')
              : 'Standby'
          }}{{ b.off ? ' · Off' : '' }}
          {{ b.to >= 0 ? ' · ' + (bays[b.to]?.received?.[b.item] ?? 0) + ' received' : '' }}</span
        >
        <progress v-if="b.cargo" :value="b.cargo.progress" max="1" aria-label="Belt delivery" />
      </div>
      <button
        type="button"
        :data-testid="'factory-belt-power-' + b.from + '-' + b.to + '-' + b.item"
        :disabled="pending"
        @click="$emit('power', b)"
      >
        <WorldBuildIcon name="power" />{{
          b.off ? 'Turn on' : running.includes(beltKey(b)) ? 'Running · Turn off' : 'Turn off'
        }}
      </button>
      <button
        type="button"
        :data-testid="'factory-disconnect-' + b.from + '-' + b.to + '-' + b.item"
        :disabled="pending"
        @click="$emit('disconnect', b)"
      >
        Disconnect
      </button>
    </div>
    <small v-if="belts.length"
      >Disconnect to return cargo to shared stock and belt materials to your pack.</small
    >
    <template v-if="ports.length > 1">
      <div class="setup">
        <label
          >From<select v-model.number="from" data-testid="factory-belt-from">
            <option v-for="i in ports" :key="i" :value="i">{{ port(i) }}</option>
          </select></label
        >
        <label
          >To<select v-model.number="to" data-testid="factory-belt-to">
            <option v-for="i in ports" :key="i" :value="i">{{ port(i) }}</option>
          </select></label
        >
        <label
          >Cargo<select v-model="item" data-testid="factory-belt-item" :disabled="!items.length">
            <option v-if="!items.length" value="">No match</option>
            <option v-for="id in items" :key="id" :value="id">{{ name(id) }}</option>
          </select></label
        >
        <button
          type="button"
          :disabled="pending || !!error || !materials.canFund(BELT_COST)"
          data-testid="factory-connect"
          @click="$emit('connect', from, to, item)"
        >
          <WorldBuildIcon name="connect" />Connect
        </button>
      </div>
      <small
        >Each belt costs {{ BELT_COST.Iron }} Iron + {{ BELT_COST.Wire }} Wire.
        {{ error || (!materials.canFund(BELT_COST) ? 'More materials needed.' : '') }}</small
      >
    </template>
    <small v-else>Install a machine to link its ports to the shared buffer.</small>
  </section>
</template>
<style scoped>
.lines {
  flex-basis: 100%;
  display: grid;
  gap: 7px;
  min-width: 0;
  border-top: 1px solid #375566;
  padding-top: 10px;
}
.lines strong,
.line,
.setup,
.lines span,
.example {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
}
.lines strong {
  color: #83e5f3;
}
.lines small {
  color: #bad2df;
  font-size: 12px;
}
.line,
.example {
  padding: 6px 10px;
  background: #102b3b;
  border-radius: 6px;
}
.line {
  justify-content: space-between;
}
.line progress {
  height: 6px;
  accent-color: #ffc688;
  width: 100%;
}
.lines img {
  width: 24px;
  height: 24px;
  border-radius: 4px;
}
.lines .setup label {
  display: grid;
  gap: 3px;
  flex: 1 1 170px;
  min-width: 0;
}
.setup {
  align-items: end;
}
.lines button,
.lines select {
  cursor: pointer;
  max-width: 100%;
  min-width: 0;
  min-height: 40px;
  font: inherit;
  border-radius: 6px;
  border: 1px solid #486c80;
  color: inherit;
  background: #173446;
  padding: 6px;
}
.lines select {
  width: 100%;
}
.lines button:disabled {
  cursor: default;
  opacity: 0.58;
}
.lines button:hover:not(:disabled) {
  border-color: #82e5f5;
}
</style>

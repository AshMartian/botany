<script setup lang="ts">
import FlowGlyph from './FlowGlyph.vue';
import FactoryShares from './FactoryShares.vue';
import type { JunctionSide } from '@/models/machines/FactoryJunctions';
import type { Split } from '@/models/machines/BranchFlow';
import { factoryPort } from '@/models/machines/ConnectionReadout';
import { computed, ref, watch, onMounted } from 'vue';
import {
  beltItems,
  beltError,
  BELT_COST,
  BELT_SECONDS,
  type FactoryBay,
  type FactoryBelt,
} from '@/models/machines/FactoryBays';
import { getItemDisplayName as name } from '@/models/inventory/ItemIconRegistry';
import { useMaterialStore } from '@/stores/materialStore';
import { BELT_KW, beltKey } from '@/models/machines/FactoryEnergy';
import WorldBuildIcon from './WorldBuildIcon.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import IconSelect, { type IconSelectOption } from './IconSelect.vue';
const props = defineProps<{
  bays: (FactoryBay | null)[];
  belts: FactoryBelt[];
  pending: boolean;
  running: string[];
  focusBelt?: string;
}>();
defineEmits<{
  tune: [key: string, side: JunctionSide, value: Split | null];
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
const port = (i: number) => factoryPort(props.bays, i);
const portOptions = computed<IconSelectOption[]>(() =>
  ports.value.map((i) => ({
    value: i,
    label: port(i),
    icon: i < 0 ? 'cargo' : (props.bays[i]?.kind ?? 'cargo'),
  }))
);
const itemOptions = computed<IconSelectOption[]>(() =>
  items.value.map((id) => ({ value: id, label: name(id), item: id }))
);

const selected = ref(props.focusBelt);
const root = ref<HTMLElement>();
onMounted(() => {
  if (props.focusBelt)
    (root.value?.querySelector('.focused') ?? root.value)?.scrollIntoView({ block: 'nearest' });
});
const suggestions = computed(() => {
  const matches = [];
  for (const a of ports.value)
    for (const b of ports.value) {
      if (a < 0 || b < 0) continue;
      for (const id of beltItems(props.bays, a, b))
        if (!beltError(props.bays, props.belts, a, b, id))
          matches.push({ from: a, to: b, item: id });
    }
  return matches;
});
function suggest(a: number, b: number, id: string) {
  from.value = a;
  to.value = b;
  item.value = id;
}
</script>
<template>
  <section ref="root" class="lines" data-testid="factory-belts">
    <strong
      ><WorldBuildIcon name="belt" /> Internal belts · {{ BELT_SECONDS }} powered seconds per
      delivery · {{ BELT_KW }} kW each</strong
    >
    <div class="example">
      <span><ResourceItemIcon item="regolith" decorative />6 Regolith</span> → Mill × 2 →
      <span><ResourceItemIcon item="iron" decorative />2 Iron</span> → Press × 1 →
      <span><ResourceItemIcon item="wire" decorative />3 Wire</span>
    </div>
    <small
      >Queue both machines. Connect another matching port to split or merge. Linked inputs use belts
      only. Unconnected ports use shared stock.</small
    >
    <div
      v-for="b in belts"
      :key="b.from + '-' + b.to + '-' + b.item"
      class="line"
      :class="{ focused: focusBelt === beltKey(b) }"
    >
      <div>
        <b>{{ port(b.from) }} → {{ port(b.to) }}</b>
        <span
          ><ResourceItemIcon :item="b.item" decorative />{{ name(b.item) }} ·
          <template v-if="b.cargo"
            >×{{ b.cargo.quantity }}
            <FlowGlyph :kind="b.off ? 'idle' : b.cargo.progress === 1 ? 'blocked' : 'go'"
          /></template>
          <template v-else>Standby</template>{{ b.off ? ' · Off' : '' }}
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
        <WorldBuildIcon name="cancel" />Disconnect
      </button>
      <button
        type="button"
        v-if="
          belts.some(
            (x) =>
              x !== b && x.item === b.item && (x.from === b.from || (x.to === b.to && b.to !== -1))
          )
        "
        :aria-expanded="selected === beltKey(b)"
        @click="selected = selected === beltKey(b) ? undefined : beltKey(b)"
      >
        Shares
      </button>
      <FactoryShares
        v-if="selected === beltKey(b)"
        :key="beltKey(b)"
        :belt="b"
        :belts="belts"
        :pending="pending"
        @tune="(key, side, value) => $emit('tune', key, side, value)"
      />
    </div>
    <small v-if="belts.length"
      >Disconnect to return cargo to shared stock and belt materials to your pack.</small
    >
    <template v-if="ports.length > 1">
      <div v-if="suggestions.length" class="matches">
        <small>Choose a matching pair, then press Connect.</small>
        <button
          type="button"
          v-for="b in suggestions.slice(0, 4)"
          :key="beltKey(b)"
          @click="suggest(b.from, b.to, b.item)"
          :aria-pressed="b.from === from && b.to === to && b.item === item"
        >
          <ResourceItemIcon :item="b.item" decorative />Bay {{ b.from + 1 }} → {{ b.to + 1 }} ·
          {{ name(b.item) }}
        </button>
      </div>
      <div class="setup">
        <IconSelect
          v-model="from"
          label="From"
          :options="portOptions"
          :disabled="pending"
          data-testid="factory-belt-from"
        />
        <IconSelect
          v-model="to"
          label="To"
          :options="portOptions"
          :disabled="pending"
          data-testid="factory-belt-to"
        />
        <IconSelect
          v-model="item"
          label="Cargo"
          :options="itemOptions"
          placeholder="No matching resource"
          :disabled="pending || !items.length"
          data-testid="factory-belt-item"
        />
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
.focused {
  outline: 2px solid #82efdc;
}
.matches {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.matches small {
  flex-basis: 100%;
}
.matches button[aria-pressed='true'] {
  background: #225968;
  border-color: #82efdc;
}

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
  min-height: 44px;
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

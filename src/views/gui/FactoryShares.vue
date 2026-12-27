<script setup lang="ts">
import FlowGlyph from './FlowGlyph.vue';
import { computed, ref, watch } from 'vue';
import { beltKey } from '@/models/machines/FactoryEnergy';
import { junction, shares, type JunctionSide } from '@/models/machines/FactoryJunctions';
import type { FactoryBelt } from '@/models/machines/FactoryBays';
import type { Split } from '@/models/machines/BranchFlow';
import { getItemDisplayName as name } from '@/models/inventory/ItemIconRegistry';
import InfoTooltip from './InfoTooltip.vue';
const props = defineProps<{
  belt: FactoryBelt;
  belts: FactoryBelt[];
  pending: boolean;
  portName?: (n: number) => string;
  highlighted?: string;
}>();
const emit = defineEmits<{
  highlight: [id?: string];
  preview: [values: Record<string, number>];
  tune: [key: string, side: JunctionSide, value: Split | null];
}>();
const preview = ref<{ id: string; value: number; side: JunctionSide }>();
const bayNumber = (n: number) => (n === -1 ? 'Buffer' : 'Bay ' + (n + 1));
const port = (n: number) => props.portName?.(n) ?? bayNumber(n);
const groups = computed(() =>
  (['split', 'merge'] as const).flatMap((side) => {
    const group = junction(props.belts, props.belt, side);
    if (group.length < 2) return [];
    const split = side === 'split';
    const policy = shares(group, side, preview.value?.side === side ? preview.value : undefined);
    return [
      {
        side,
        title: split ? 'Split from ' + port(props.belt.from) : 'Merge into ' + port(props.belt.to),
        rows: group.map((b, i) => ({
          b,
          id: beltKey(b),
          bay: bayNumber(split ? b.to : b.from),
          label: port(split ? b.to : b.from),
          ...policy[i],
        })),
      },
    ];
  })
);
watch(preview, (v) => {
  const group = groups.value.find((g) => g.side === v?.side);
  emit('preview', Object.fromEntries(group?.rows.map((r) => [r.id, r.weight]) ?? []));
});
function set(id: string, side: JunctionSide, value: Split | null) {
  preview.value = undefined;
  emit('tune', id, side, value);
}
</script>
<template>
  <section v-for="g in groups" :key="g.side" :data-testid="'floor-' + g.side" class="shares">
    <header>
      <b>{{ g.title }} · {{ name(belt.item) }}</b>
      <InfoTooltip
        :label="g.title + ' help'"
        text="First gets available items before Normal, then Last. Shares divide competing loads at the same priority. Zero closes a branch. Delivered counts items since installation or tracking began."
      />
      <button type="button" :disabled="pending" @click="set(beltKey(belt), g.side, null)">
        Equal
      </button>
    </header>
    <div
      v-for="r in g.rows"
      :key="r.id"
      class="leg"
      :class="{ lit: highlighted === r.id }"
      @mouseenter="emit('highlight', r.id)"
      @mouseleave="emit('highlight')"
      @focusin="emit('highlight', r.id)"
      @focusout="emit('highlight')"
    >
      <div>
        <b>{{ r.label }}</b> · <template v-if="r.b.off">Off</template>
        <template v-else-if="r.b.cargo"
          >×{{ r.b.cargo.quantity }} <FlowGlyph :kind="r.b.cargo.progress === 1 ? 'blocked' : 'go'"
        /></template>
        <FlowGlyph v-else kind="idle" />
        · {{ r.b.delivered ?? 0 }} delivered
      </div>
      <input
        type="range"
        :aria-label="g.side + ' share ' + r.bay + (portName ? ' · ' + r.label : '')"
        min="0"
        max="100"
        step="1"
        :disabled="pending"
        :value="r.weight"
        @input="
          preview = {
            side: g.side,
            id: r.id,
            value: Number(($event.target as HTMLInputElement).value),
          }
        "
        @pointercancel="preview = undefined"
        @change="
          set(r.id, g.side, {
            weight: Number(($event.target as HTMLInputElement).value),
            priority: r.priority,
          })
        "
      />
      <output>{{ r.weight }}%</output>
      <select
        :aria-label="g.side + ' priority ' + r.bay + (portName ? ' · ' + r.label : '')"
        :value="r.priority"
        :disabled="pending"
        @change="
          set(r.id, g.side, {
            weight: r.weight,
            priority: Number(($event.target as HTMLSelectElement).value),
          })
        "
      >
        <option value="2">First</option>
        <option value="1">Normal</option>
        <option value="0">Last</option>
      </select>
    </div>
  </section>
</template>
<style scoped>
.shares {
  width: 100%;
  display: grid;
  gap: 6px;
  padding: 6px 9px;
  border: 1px solid #37606a;
  border-radius: 8px;
  background: #0a202c;
  box-sizing: border-box;
  font-size: 13px;
  color: #e5f7ff;
}
header {
  display: flex;
  align-items: center;
  gap: 6px;
}
header b {
  margin-right: auto;
}
.leg.lit {
  background: #135469;
  outline: 2px solid #72ffda;
  border-radius: 5px;
}
.leg {
  display: grid;
  grid-template-columns: minmax(60px, 1fr) 42px 104px;
  align-items: center;
  gap: 4px;
}
.leg div {
  grid-column: 1/-1;
  color: #b6d4dd;
}
.leg b,
output {
  color: #81efd1;
}
input {
  width: 100%;
  accent-color: #81efd1;
  min-height: 40px;
  margin: 0;
}
select,
button {
  color: #daf5ff;
  background: #163849;
  border: 1px solid #457784;
  border-radius: 6px;
  padding: 4px;
  min-height: 40px;
}
@media (pointer: coarse) {
  input,
  select,
  button {
    min-height: 44px;
  }
}
</style>

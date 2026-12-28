<script setup lang="ts">
import { computed, ref } from 'vue';
import WorksiteReplan from './WorksiteReplan.vue';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { deliveryView } from '@/models/machines/BuildFreight';
import {
  orderId,
  outstanding,
  progressOf,
  type ConstructionOrder,
} from '@/models/machines/Worksite';
import { lineTools } from '@/models/building/SitePlan';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import WorldBuildIcon from './WorldBuildIcon.vue';
import FlowGlyph from './FlowGlyph.vue';
const props = defineProps<{
  orders: ConstructionOrder[];
  name: (id: string) => string | undefined;
  active: string;
  lit?: string;
}>();
defineEmits<{ choose: [id: string]; light: [id?: string] }>();
const buildings = useBuildingStore(),
  production = useProductionStore(),
  pending = ref(false),
  error = ref('');
function portName(id: string) {
  const i = props.orders.findIndex((o) => orderId(o) === id);
  return (i >= 0 ? '#' + (i + 1) + ' ' : '') + props.name(id);
}
const rows = computed(() =>
  props.orders.map((order) => {
    const id = orderId(order),
      state = production.data;
    const line = 'line' in order ? order.line : undefined;
    const title = line
      ? lineTools[line.kind].name + ' · ' + portName(line.from) + ' → ' + portName(line.to)
      : props.name(id);
    const stats = progressOf(order);
    const { routes } = deliveryView(state, buildings.placedBuildings, order.required, id);
    const route =
      routes.find((r) => r.to === id && r.amount) ??
      routes.find((r) => r.active) ??
      routes.find((r) => r.blocked) ??
      routes[0];
    const waiting = line && [line.from, line.to].find((s) => state.worksites?.[s]);
    const issue = 'line' in order ? order.issue : production.siteMessages[id];
    const needs = Object.entries(outstanding(order, state));
    const missing = needs
      .slice(0, 2)
      .map(([item, q]) => getItemDisplayName(item) + ' ×' + q)
      .join(' · ');
    function status() {
      if (issue) return issue;
      if (waiting) return 'Needs ' + portName(waiting);
      if (stats.complete) return 'Finishing…';
      if (route?.blocked) return route.status;
      if (route) {
        const via = route.kind === 'rover' ? 'Terr-D' : 'Belt';
        return (
          via +
          ' · ' +
          (route.amount || route.kind === 'belt'
            ? getItemDisplayName(route.item) + (route.amount ? ' ×' + route.amount : '')
            : route.status)
        );
      }
      return missing ? 'Needs ' + missing + (needs.length > 2 ? ' …' : '') : '';
    }
    const text = status();
    return {
      id,
      title,
      kind: line?.kind ?? ('build' as const),
      text,
      blocked: !!(route?.blocked || issue),
      replan: !line && issue === 'Ground changed · replan site',
      moving: !!route?.active && !waiting,
      percent: Math.floor(stats.fraction * 100),
    };
  })
);
const panel = ref<HTMLDetailsElement>();
function reveal(id: string) {
  if (!panel.value?.open) return;
  const i = rows.value.findIndex((r) => r.id === id);
  const entries = panel.value.querySelectorAll<HTMLElement>('[data-order]');
  entries[i]?.scrollIntoView({ block: 'nearest' });
}
defineExpose({ reveal });
async function move(i: number, by: number) {
  if (pending.value) return;
  pending.value = true;
  try {
    const neighbour = rows.value[i + by]?.id;
    // Keep distant colonies in place when the last two local orders trade places.
    const ok = await production.prioritize(rows.value[i].id, neighbour, by > 0);
    error.value = ok ? '' : production.message;
  } finally {
    pending.value = false;
  }
}
</script>
<template>
  <details ref="panel" class="queue" :open="!active" data-testid="construction-queue">
    <summary>
      <WorldBuildIcon name="supply" />Build queue <b>{{ rows.length }}</b
      ><span v-if="active">#{{ rows.findIndex((r) => r.id === active) + 1 }}</span>
    </summary>
    <small>Terr-D takes the first ready job.</small>
    <div
      v-for="(r, i) in rows"
      :key="r.id"
      class="job"
      :class="{ hot: lit === r.id, active: r.id === active }"
      :data-order="r.id"
      @mouseenter="$emit('light', r.id)"
      @mouseleave="$emit('light')"
    >
      <button
        class="select"
        @click="$emit('choose', r.id)"
        @focus="$emit('light', r.id)"
        @blur="$emit('light')"
        :title="r.title"
      >
        <b>{{ i + 1 }}</b
        ><WorldBuildIcon :name="r.kind" /><span
          >{{ r.title
          }}<small v-if="r.text" :class="{ blocked: r.blocked }"
            ><FlowGlyph :kind="r.blocked ? 'blocked' : r.moving ? 'go' : 'idle'" />{{
              r.text
            }}</small
          ></span
        ><strong>{{ r.percent }}%</strong>
      </button>
      <WorksiteReplan v-if="r.replan" class="replan" :id="r.id" :title="r.title || r.id" />
      <template v-if="rows.length > 1">
        <button
          :aria-label="'Move up ' + r.title"
          title="Move up"
          :disabled="pending || !i"
          @click="move(i, -1)"
        >
          <WorldBuildIcon class="up" name="back" />
        </button>
        <button
          :aria-label="'Move down ' + r.title"
          title="Move down"
          :disabled="pending || i === rows.length - 1"
          @click="move(i, 1)"
        >
          <WorldBuildIcon class="down" name="back" />
        </button>
      </template>
    </div>
    <small v-if="error" role="alert">{{ error }}</small>
  </details>
</template>
<style scoped>
.queue {
  min-width: 0;
  width: 100%;
  box-sizing: border-box;
  padding: 0 10px;
  color: #e1f4ff;
}
summary,
.job,
.select,
button,
small {
  display: flex;
  align-items: center;
  gap: 6px;
}
summary {
  cursor: pointer;
  min-height: 44px;
  font-weight: 600;
}
summary::after {
  content: '⌄';
  margin-left: auto;
}
details[open] summary::after {
  transform: rotate(180deg);
}
b,
strong {
  font-size: 12px;
  color: #87edff;
  font-variant-numeric: tabular-nums;
}
small {
  font-size: 12px;
  line-height: 1.4;
  color: #add0df;
  overflow-wrap: anywhere;
}
.job {
  border: 1px solid #315364;
  border-radius: 8px;
  margin: 6px 0;
  gap: 2px;
  background: #102a3a;
  overflow: hidden;
}
.job {
  flex-wrap: wrap;
}
.replan {
  flex: 1 1 100%;
  border-top: 1px solid #315364;
  font-size: 12px;
}
.job.active,
.job.hot {
  background: #133e4c;
  border-color: #61eaff;
}
button {
  box-sizing: border-box;
  min-width: 44px;
  min-height: 44px;
  justify-content: center;
  background: none;
  color: inherit;
  border: none;
  cursor: pointer;
  border-radius: 6px;
}
button:disabled {
  opacity: 0.3;
}
button:enabled:hover {
  background: #205066;
}
.select {
  padding: 7px;
  flex: 1;
  text-align: left;
  font-size: 13px;
  line-height: 1.35;
}
.select span {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.up {
  transform: rotate(90deg);
}
.down {
  transform: rotate(-90deg);
}
.blocked,
[role='alert'] {
  color: #ffc07e;
}
</style>

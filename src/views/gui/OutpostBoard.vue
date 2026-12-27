<script setup lang="ts">
import { computed } from 'vue';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { useSupplyStore } from '@/stores/supplyStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { stockSize, bufferCapacity } from '@/models/machines/Production';
import { useQuestStore } from '@/stores/questStore';
import WorldBuildIcon from './WorldBuildIcon.vue';
const production = useProductionStore(),
  colony = useColonyStore(),
  supply = useSupplyStore(),
  machines = useMachineStore(),
  quests = useQuestStore(),
  materials = useMaterialStore();
function distance(x: number, z: number) {
  const from = materials.center();
  const d = Math.hypot(x - from.x, z - from.z);
  return d >= 1000 ? (d / 1000).toFixed(1) + ' km' : Math.round(d) + ' m';
}
const navigation = useNavigationStore();
function marked(p: { x: number; z: number }) {
  return navigation.waypoint?.x === p.x && navigation.waypoint.z === p.z;
}
const rows = computed(() => {
  const p = production.data;
  return (p.quarries?.orders ?? []).flatMap((o) => {
    const s = supply.sources.find((s) => s.id === o.sourceId);
    if (!s) return [];
    const next = p.quarryFreight?.some((h) => h.replacementId === s.id && h.phase !== 'delivered');
    const offline = !machines.isMachineEnabled(s.id) || machines.powerGridStats.efficiency <= 0;
    const rig = p.units[s.id];
    const blocked =
      rig?.condition === 0
        ? 'Repair rig'
        : rig && stockSize(rig.stock) >= bufferCapacity(s.blueprintId)
          ? 'Buffer full'
          : rig?.status?.startsWith('Workface unavailable')
            ? 'Workface blocked'
            : '';
    const title = offline
      ? 'Paused'
      : blocked
        ? blocked
        : o.hold
          ? 'Needs attention'
          : next
            ? 'Switching pickup'
            : o.candidate
              ? o.budget
                ? 'Site reserved'
                : 'Review site'
              : s.critical
                ? 'Scouting'
                : 'Extracting';
    const routes = o.routes.map((r) => {
      const driver = p.units[r.truckId];
      return {
        truckId: r.truckId,
        truck: colony.data.names[r.truckId] || 'Terr-D',
        to: colony.data.names[r.destinationId] || 'Receiver ' + r.destinationId.slice(-4),
        stock: p.units[r.destinationId]?.stock[o.itemId] ?? 0,
        status: driver?.status,
        load: driver?.cargo?.quantity ?? 0,
      };
    });
    return [
      {
        s,
        title,
        hold: o.hold,
        routes,
        budget: o.budget,
        range: distance(s.position.x, s.position.z),
        warning: !!blocked || offline || !!o.hold || (!o.budget && !!o.candidate),
        name: colony.data.names[s.id] || routes[0]?.to || 'Terr-C',
      },
    ];
  });
});
</script>
<template>
  <details class="outposts" v-if="rows.length" data-testid="outposts">
    <summary>
      <WorldBuildIcon name="manage" /> Quarry network
      <span>{{ rows.length }} {{ rows.length === 1 ? 'plan' : 'plans' }}</span>
      <b v-if="rows.some((r) => r.warning)">Review</b>
    </summary>
    <section v-for="r in rows" :key="r.s.id" :data-outpost="r.s.id">
      <header>
        <strong>{{ r.name }}</strong
        ><span>{{ r.range }} away</span>
      </header>
      <div>
        <b :class="{ warn: r.warning }">{{ r.title }}</b> ·
        {{ r.budget ? 'Auto · ' + r.budget + ' left' : 'Ask before spending' }}
      </div>
      <div class="reserve">
        <span>{{ r.s.kind }}</span
        ><meter min="0" :max="r.s.capacity" :value="r.s.left" /><strong
          >{{ r.s.left }} / {{ r.s.capacity }}</strong
        >
      </div>
      <p v-if="r.hold" class="warn">{{ r.hold }}</p>
      <div class="route" v-for="d in r.routes" :key="d.truckId">
        <span>{{ d.truck }} → {{ d.to }} · {{ d.stock }} in stock</span>
        <small
          >{{ d.status || 'Awaiting dispatch'
          }}{{ d.load ? ' · ' + d.load + ' aboard' : '' }}</small
        >
      </div>
      <div class="actions">
        <button type="button" @click="quests.openTarget({ inspectId: r.s.id })">
          {{ r.title === 'Review site' ? 'Review site' : 'Manage Terr-C' }}
          <WorldBuildIcon name="console" />
        </button>
        <button
          type="button"
          :aria-pressed="marked(r.s.position)"
          @click="navigation.setWaypoint(marked(r.s.position) ? null : r.s.position)"
        >
          <WorldBuildIcon name="pin" />{{ marked(r.s.position) ? 'Marked' : 'Mark rig' }}
        </button>
      </div>
    </section>
  </details>
</template>
<style scoped>
.outposts {
  border: 1px solid #426875;
  border-radius: 11px;
  background: #0e212c;
  color: #c0d5de;
  padding: 0 16px;
  margin-bottom: 12px;
  font:
    500 13px/1.45 system-ui,
    sans-serif;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
summary,
header,
.reserve,
button {
  display: flex;
  align-items: center;
  gap: 9px;
  flex-wrap: wrap;
}
summary {
  cursor: pointer;
  font-size: 15px;
  font-weight: 650;
  min-height: 51px;
  color: white;
}
summary::after {
  content: '+';
  margin-left: auto;
  font-size: 21px;
}
details[open] summary::after {
  content: '−';
}
summary span,
header span {
  color: #adc8d3;
  font-size: 13px;
  font-weight: 500;
}
header {
  justify-content: space-between;
}
section {
  display: grid;
  gap: 6px;
  padding: 13px 0;
  border-top: 1px solid #324956;
}
strong {
  color: #eff8fa;
}
header strong {
  font-size: 15px;
}
b {
  color: #80edda;
}
.warn,
summary b {
  color: #ffbb7b;
}
p {
  margin: 0;
}
.route {
  display: grid;
  gap: 2px;
  padding: 6px 0;
}
small {
  color: #9ec4d4;
  font-size: 12px;
}
meter {
  flex: 1;
  min-width: 42px;
  height: 11px;
}
meter::-webkit-meter-bar {
  background: #293f4a;
  border: 0;
}
meter::-webkit-meter-optimum-value {
  background: #78e2ca;
}
button {
  cursor: pointer;
  justify-content: center;
  padding: 8px;
  background: #1b4251;
  border: 1px solid #54869a;
  color: white;
  border-radius: 7px;
  font: inherit;
  min-height: 42px;
}
.actions {
  display: grid;
  gap: 8px;
  grid-template-columns: 2fr minmax(98px, 1fr);
}
button[aria-pressed='true'] {
  background: #23574f;
  color: #a5ffe9;
  border-color: #8affda;
}
button:hover {
  background: #285566;
}
</style>

<script setup lang="ts">
import { computed, ref, watch, onMounted } from 'vue';
import { getItemDisplayName as name } from '@/models/inventory/ItemIconRegistry';
import { goalBelt } from '@/models/machines/GoalFreight';
import {
  checkTarget,
  depotDistance,
  storageBalance,
  STOCK_CAPACITY,
  STOCK_RANGE,
} from '@/models/machines/StorageGoals';
import { useBuildingInspectorStore } from '@/stores/buildingInspectorStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useColonyStore } from '@/stores/colonyStore';
import IconSelect from './IconSelect.vue';
import QuantityControl from './QuantityControl.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import { revealInspectorSection } from './revealInspectorSection';

const props = defineProps<{
  owner: string;
  recipe: string;
  item: string;
  repeat?: string;
  locked?: boolean;
}>();
defineEmits<{ stop: [] }>();
const production = useProductionStore(),
  buildings = useBuildingStore(),
  colony = useColonyStore();
const goal = computed(() => production.data.units[props.owner]?.goal);
const saved = computed(() => goal.value?.storage);
const session = useBuildingInspectorStore().session(props.owner);
const editing = ref(session.stockDraft?.editing ?? false),
  busy = ref(false),
  error = ref('');
const destination = ref(''),
  count = ref(10);
const bench = computed(() => buildings.placedBuildings.find((s) => s.id === props.owner));
const zones = computed(() => {
  const source = bench.value;
  if (!source) return [];
  return buildings.placedBuildings
    .flatMap((site) => {
      if (
        site.blueprintId !== 'storage_depot_01' ||
        production.data.recovery?.['building:' + site.id]?.phase === 'reserved'
      )
        return [];
      const distance = depotDistance(source, site);
      if (distance > STOCK_RANGE) return [];
      const belt = goalBelt(production.data, props.owner, site.id, props.item);
      const stored = production.data.units[site.id]?.stock[props.item] ?? 0;
      return [
        {
          value: site.id,
          site,
          distance,
          belt,
          label: colony.data.names[site.id] || 'Storage ' + site.id.slice(-5),
          icon: 'cargo' as const,
          description: Math.round(distance) + ' m · ' + stored + ' here' + (belt ? ' · Belt' : ''),
        },
      ];
    })
    .sort((a, b) => Number(b.belt) - Number(a.belt) || a.distance - b.distance);
});
function reset() {
  editing.value = false;
  destination.value = saved.value?.id || zones.value[0]?.value || '';
  count.value = saved.value?.target ?? 10;
  error.value = '';
}
if (session.stockDraft) {
  count.value = session.stockDraft.count;
  destination.value = session.stockDraft.destination;
} else reset();
watch(
  [destination, count, editing],
  () => {
    session.stockDraft = {
      destination: destination.value,
      count: count.value,
      editing: editing.value,
    };
    error.value = '';
  },
  { flush: 'sync' }
);
function discard() {
  reset();
  delete session.stockDraft;
}
// A command can replace a tall form while its inspector is scrolled. Reveal
// the new controls once, without pulling the view back on production ticks.
const card = ref<HTMLElement>();
function reveal() {
  revealInspectorSection(card.value);
}
onMounted(reveal);
watch(editing, reveal, { flush: 'post' });
const otherOutlets = computed(() =>
  production.data.lines?.some(
    (l) =>
      l.kind === 'belt' &&
      l.from === props.owner &&
      l.to !== destination.value &&
      (l.auto || l.item === props.item) &&
      !l.paused
  )
);
const zone = computed(() => zones.value.find((z) => z.value === destination.value));
const balance = computed(() =>
  storageBalance(production.data, { id: destination.value, target: count.value }, props.item)
);
const savedIncoming = computed(
  () => saved.value && storageBalance(production.data, saved.value, props.item).incoming
);
const problem = computed(() => {
  if (!bench.value || !zone.value) return 'Choose a nearby Storage Zone.';
  try {
    checkTarget(production.data, bench.value, zone.value.site, props.item, count.value);
  } catch (e) {
    return (e as Error).message;
  }
  return '';
});
async function save() {
  if (busy.value || props.locked) return;
  busy.value = true;
  try {
    const ok = await production.setStorageGoal(
      props.owner,
      props.recipe,
      destination.value,
      count.value
    );
    if (ok) discard();
    else error.value = production.message || 'Try again.';
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section ref="card" class="restock" data-testid="storage-goal" aria-label="Keep stocked">
    <template v-if="saved && !editing">
      <div class="summary">
        <ResourceItemIcon :item="item" decorative />
        <div>
          <strong>{{ name(item) }} · {{ balance.stored }} / {{ saved.target }}</strong>
          <small
            >{{ zone?.label || 'Storage unavailable'
            }}<template v-if="balance.incoming">
              · {{ balance.incoming }} on the way</template
            ></small
          >
        </div>
      </div>
      <small role="status">{{ goal?.status }}</small>
      <small v-if="repeat">{{ repeat }} resumes on stop.</small>
      <small v-if="otherOutlets">Other {{ name(item) }} belts resume on stop.</small>

      <div class="actions">
        <button :disabled="busy || locked" @click="editing = true">
          <WorldBuildIcon name="settings" />Edit target
        </button>
        <button :disabled="busy || locked" @click="$emit('stop')">Stop restocking</button>
      </div>
    </template>
    <template v-else>
      <small v-if="saved && savedIncoming">Cargo already in transit will arrive.</small>
      <template v-if="zones.length">
        <IconSelect
          v-model="destination"
          label="Storage Zone"
          :options="zones"
          :disabled="busy || locked"
        />
        <QuantityControl
          v-model="count"
          compact
          :label="'Keep in storage · ' + name(item)"
          :min="1"
          :max="STOCK_CAPACITY"
          :disabled="busy || locked"
        />
        <small v-if="problem" class="warning">{{ problem }}</small>
        <small v-else>{{ balance.free }} free · Refills by belt or Terr-D</small>
        <small v-if="repeat && !saved" class="warning">Pauses repeat · {{ repeat }}</small>
        <small v-if="otherOutlets" class="warning"
          >Pauses other {{ name(item) }} belt deliveries.</small
        >
      </template>
      <small v-else>Build a Storage Zone within {{ STOCK_RANGE }} m of this Replicator.</small>
      <div class="actions">
        <button v-if="saved" :disabled="busy || locked" @click="discard">Cancel</button>
        <button
          v-if="zones.length"
          class="primary"
          :disabled="
            busy || locked || !!problem || (saved?.target === count && saved?.id === destination)
          "
          @click="save()"
        >
          <WorldBuildIcon name="cargo" />{{ saved ? 'Update target' : 'Start restocking' }}
        </button>
      </div>
    </template>
    <small v-if="error" role="alert" class="warning">{{ error }}</small>
  </section>
</template>
<style scoped>
.restock {
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  border-radius: 8px;
  border: 1px solid #478e93;
  background: #102735;
  padding: 7px;
  color: #92f3e0;
  overflow-wrap: anywhere;
}
.summary,
.actions {
  display: flex;
  gap: 6px;
  align-items: center;
}
.actions {
  flex-wrap: wrap;
}
button {
  flex: 1 1 auto;
  display: inline-flex;
  gap: 5px;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  cursor: pointer;
  font: inherit;
  color: #def3ff;
  background: #18394c;
  border: 1px solid #42677a;
  border-radius: 7px;
  padding: 5px;
}
.actions:has(.primary) {
  justify-content: space-between;
}
.actions:has(.primary) button {
  flex: 0 1 auto;
  padding-inline: 14px;
}
.primary {
  margin-left: auto;
  background: #8feaf4;
  color: #0e2634;
  font-weight: bold;
}
button:disabled {
  opacity: 0.55;
  cursor: default;
}
small {
  display: block;
  color: #b4d4df;
}
.warning {
  color: #ffbc89;
}
</style>

<script setup lang="ts">
import { cycleSeconds } from '@/models/machines/ProcessorQueue';
import { computed, ref } from 'vue';
import type { ICraftingRecipe } from '@/models/building/CraftingRecipe';
import { FabricationCatalog } from '@/models/building/FabricationCatalog';
import {
  bufferCapacity,
  usedCapacity,
} from '@/models/machines/Production';
import { worldPosition } from '@/models/machines/Spatial';
import { storageDistance } from '@/models/machines/MaterialAccess';
import { recipeSlots, missingLoad, loadOrder } from '@/models/machines/RecipeOrders';
import { useProductionStore, payConstruction } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useColonyStore } from '@/stores/colonyStore';
import BlueprintTurntable from './BlueprintTurntable.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
const props = defineProps<{
  recipe: ICraftingRecipe;
  batches: number;
  catalog: FabricationCatalog;
  locked: boolean;
}>();
const emit = defineEmits<{
  inspect: [id: string];
  openStation: [id: string];
  busy: [value: boolean];
  report: [message: string, ok: boolean];
}>();
const production = useProductionStore(),
  buildings = useBuildingStore(),
  machines = useMachineStore(),
  materials = useMaterialStore(),
  colony = useColonyStore();
const pending = ref(false);
const routes = computed(() => {
  const center = materials.center(),
    origin = materials.spatialOrigin();
  return props.catalog.stations(props.recipe).map(({ bp, bay }) => {
    const local = buildings.placedBuildings
      .filter((s) => s.blueprintId === bp.id)
      .map((site) => ({
        site,
        distance: storageDistance(worldPosition(site, origin), center, origin),
      }))
      .filter(({ distance }) => distance <= 80)
      .sort((a, b) => a.distance - b.distance);
    const slots = local.flatMap(({ site, distance }) => {
      const unit = production.data.units[site.id];
      return recipeSlots(props.recipe, site, unit).map(({ index, order }) => {
        const active = !!order?.batches && order.recipeId === props.recipe.id;
        const enabled =
          machines.isMachineEnabled(site.id) && !(index >= 0 && unit?.bays?.[index]?.off);
        const idle = !order?.batches && !order?.progress;
        const count = order?.batches ?? 0;
        const next = unit && active ? missingLoad(unit, props.recipe.id, index, count) : null;
        const all =
          next &&
          Object.values(next.bill).reduce((a, b) => a + b, 0) + usedCapacity(unit) <=
            bufferCapacity(bp.id) &&
          materials.canFund(next.bill);
        const load = active && unit && (all ? next : missingLoad(unit, props.recipe.id, index, 1));
        const canLoad = load && Object.keys(load.bill).length && materials.canFund(load.bill);
        return {
          id: site.id,
          index,
          distance: Math.round(distance),
          active,
          order,
          idle,
          enabled,
          powered: enabled && machines.isMachinePowered(site.id, bp.id),
          load,
          canLoad,
          loading: all ? count : 1,
          output: unit?.stock[props.recipe.outputItemId] ?? 0,
          outputBelt: index >= 0 && unit?.belts?.some((b) => b.from === index),
        };
      });
    });
    return { bp, bay, slots, local, placed: local.length > 0 };
  });
});
async function transact(operation: () => Promise<boolean>) {
  if (props.locked || pending.value) return;
  pending.value = true;
  emit('busy', true);
  try {
    const ok = await operation();
    emit('report', production.message, ok);
  } catch (e) {
    emit('report', e instanceof Error ? e.message : 'Order failed.', false);
  } finally {
    pending.value = false;
    emit('busy', false);
  }
}
function queue(id: string, index: number) {
  void transact(() =>
    index < 0
      ? production.configureProcessor(id, props.recipe.id, props.batches, true)
      : production.orderBay(id, index, props.recipe.id, props.batches)
  );
}
function load(id: string, index: number, batches: number) {
  void transact(() =>
    production.transact((draft) =>
      loadOrder(
        production.site(id),
        draft.production.units[id],
        props.recipe,
        index,
        batches,
        (bill) => payConstruction(draft, bill)
      )
    )
  );
}
function collect(id: string, quantity: number) {
  void transact(() =>
    production.transfer(id, props.recipe.outputItemId, Math.min(240, quantity), 'withdraw')
  );
}
</script>
<template>
  <section aria-label="Production machines" class="machines">
    <div class="line-heading">
      <b>{{ recipe.automationOnly ? 'Required machine' : 'Automate production' }}</b
      ><small>{{ cycleSeconds(recipe.id) }} s per batch at full speed</small>
    </div>
    <article v-for="{ bp, bay, slots, local, placed } in routes" :key="bp.id">
      <button
        class="machine"
        type="button"
        @click="emit('inspect', bp.id)"
        :disabled="locked"
        :data-testid="'machine-bill-' + bp.id"
      >
        <span class="render"><BlueprintTurntable :blueprint="bp" /></span>
        <span
          ><strong>{{ bp.name }}</strong>
          <small
            >{{ bay && (!placed || slots.length) ? bay.name + ' · ' : ''
            }}{{
              slots.length
                ? slots.length + (slots.length === 1 ? ' compatible slot' : ' compatible slots')
                : placed
                  ? bp.id === 'refinery_01'
                    ? 'Choose a metal goal in the refinery'
                    : bay
                    ? 'Install in a factory bay · ' + bay.name
                    : 'Check the processor setup'
                  : 'No station within 80 m'
            }}</small
          ></span
        >
        <WorldBuildIcon name="back" />
      </button>
      <div v-if="bp.id === 'refinery_01' && local.length" class="order">
        <small>The refinery chooses its ore or wet-regolith route from available inputs and its settings.</small>
        <button v-for="{ site, distance } in local" :key="site.id" type="button" :disabled="locked" :data-testid="'open-refinery-' + site.id" @click="emit('openStation', site.id)">
          Open refinery controls · {{ Math.round(distance) }} m
        </button>
      </div>
      <div v-for="slot in slots" class="order" :key="slot.id + ':' + slot.index">
        <div class="slot">
          <span
            >{{ slot.distance }} m {{ slot.index >= 0 ? ' · Bay ' + (slot.index + 1) : '' }} ·
            {{
              !slot.enabled
                ? 'Off'
                : !slot.powered
                  ? 'Needs power'
                  : slot.idle
                    ? 'Idle'
                    : slot.active
                      ? slot.order?.status || 'Working'
                      : 'Busy'
            }}</span
          >
          <button
            v-if="slot.idle"
            :disabled="locked || !slot.enabled || (recipe.level ?? 1) > colony.level"
            @click="queue(slot.id, slot.index)"
            :data-testid="'queue-' + bp.id"
          >
            Queue × {{ batches }}
          </button>
          <button
            v-if="slot.output"
            :disabled="locked"
            @click="collect(slot.id, slot.output)"
            :data-testid="'collect-' + bp.id"
          >
            Collect {{ Math.min(240, slot.output) }}
          </button>
        </div>
        <template v-if="slot.active && slot.order && slot.load">
          <progress
            :max="cycleSeconds(recipe.id)"
            :value="slot.order.progress"
            :aria-label="recipe.name + ' batch progress'"
          />
          <small
            >{{ slot.order.batches }} batches left{{
              slot.outputBelt ? ' · Output goes to a belt' : ''
            }}</small
          >
          <small v-if="slot.load.linked.length"
            >Belt input · {{ slot.load.linked.map((id) => catalog.name(id)).join(', ') }}</small
          >
          <small v-if="!slot.canLoad && Object.keys(slot.load.bill).length"
            >Supply missing materials by conveyor or from your pack and nearby storage.</small
          >
          <div class="slot" v-if="Object.keys(slot.load.bill).length">
            <span
              >Supply
              {{
                Object.entries(slot.load.bill)
                  .map(([id, n]) => n + ' ' + catalog.name(id))
                  .join(' + ')
              }}</span
            >
            <button
              :disabled="locked || !slot.canLoad"
              @click="load(slot.id, slot.index, slot.loading)"
              :data-testid="'load-' + bp.id"
            >
              Load × {{ slot.loading }}
            </button>
          </div>
        </template>
      </div>
    </article>
  </section>
</template>
<style scoped>
.machines {
  display: grid;
  gap: 6px;
  min-width: 0;
}
.line-heading,
.slot {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  font-size: 13px;
}
article {
  border-radius: 10px;
  border: 1px solid #284658;
  overflow: hidden;
  background: #0c1e2c;
}
.machines button.machine {
  display: flex;
  gap: 10px;
  text-align: left;
  align-items: center;
  width: 100%;
  padding: 3px 10px 3px 4px;
  background: transparent;
  color: #dff6ff;
  border: 0;
  cursor: pointer;
}
.machines button.machine:hover {
  background: #1a3b50;
}
.machine strong {
  font-size: 14px;
}
small {
  display: block;
  color: #a8c7d6;
  font-size: 12px;
  line-height: 1.45;
}
.machine .build-icon {
  margin-left: auto;
  transform: rotate(180deg);
  color: #82dafa;
}
.render {
  flex: none;
  display: block;
  width: 78px;
  height: 60px;
}
.order {
  border-top: 1px solid #274252;
  padding: 6px 12px 9px;
}
.slot > span {
  flex: 1;
  min-width: 100px;
}
.slot button {
  min-height: 39px;
  background: #19445b;
  color: #c5f4ff;
  cursor: pointer;
  padding: 5px 10px;
  border: 1px solid #34617a;
  border-radius: 8px;
  font: 600 13px system-ui;
}
.slot button:disabled {
  opacity: 0.55;
  cursor: default;
}
.slot button:hover:enabled {
  background: #205471;
}
progress {
  accent-color: #81ebc9;
  height: 10px;
  width: 100%;
}
@media (pointer: coarse) {
  .slot button {
    min-height: 44px;
  }
}
</style>

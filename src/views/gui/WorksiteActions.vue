<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useProductionStore } from '@/stores/productionStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { worksiteDelivery } from '@/models/machines/WorksiteDelivery';
import {
  dockInUse,
  orderId,
  progressOf,
  type ConstructionOrder,
  type GroundRepair,
} from '@/models/machines/Worksite';
import { activePlacement } from '@/services/BuildingPlacementService';
import WorldBuildIcon from './WorldBuildIcon.vue';
import ResourceItemIcon from './ResourceItemIcon.vue';

const props = defineProps<{
  work: ConstructionOrder;
  title: string;
  previous?: string;
  next?: string;
  detail?: boolean;
  disabled?: boolean;
}>();
const emit = defineEmits<{ relocate: [id: string]; choose: [id: string]; center: [id: string] }>();
const production = useProductionStore(),
  materials = useMaterialStore(),
  inventory = useInventoryStore();
const id = computed(() => orderId(props.work));
const ground = computed(() => production.siteGround[id.value]);
const available = computed(() => materials.count('Regolith'));
const dockBusy = computed(() => dockInUse(production.data, id.value));
const waiting = computed(
  () =>
    'line' in props.work &&
    [props.work.line.from, props.work.line.to].find((k) => production.data.worksites?.[k])
);
const incomplete = computed(() => !progressOf(props.work).complete);
const ready = computed(
  () =>
    !props.detail &&
    incomplete.value &&
    worksiteDelivery(props.work, production.data, inventory.items, materials.sources()).some(
      (r) => r.send
    )
);
const trigger = ref<HTMLButtonElement>(),
  menu = ref<HTMLElement>();
const open = ref(false),
  removing = ref(false),
  busy = ref(false),
  error = ref('');
function close() {
  open.value = false;
  removing.value = false;
  error.value = '';
}
watch(open, (show, _, cleanup) => {
  if (!show) return;
  const outside = (e: Event) => {
    if (!menu.value?.contains(e.target as Node) && !trigger.value?.contains(e.target as Node))
      close();
  };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('focusin', outside, true);
  cleanup(() => {
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('focusin', outside, true);
  });
  void nextTick(() => menu.value?.scrollIntoView({ block: 'nearest' }));
});
async function run(task: () => Promise<boolean>) {
  if (busy.value || props.disabled) return;
  busy.value = true;
  error.value = '';
  try {
    if (await task()) close();
    else error.value = production.message;
  } catch (e) {
    error.value = String(e);
  } finally {
    busy.value = false;
  }
}
function repair(action: GroundRepair['action']) {
  const shown = ground.value;
  if (!shown) return;
  void run(() =>
    production.supplyWorksite(id.value, undefined, {
      action,
      shown,
      measure: (site) => activePlacement()?.groundChange(site),
    })
  );
}
function navigate(target: string, center = false) {
  close();
  if (center) emit('center', target);
  else emit('choose', target);
}
</script>
<template>
  <div class="site-actions">
    <div class="line">
      <slot />
      <button
        v-if="!work.sealing"
        type="button"
        class="more"
        ref="trigger"
        :aria-label="'Actions for ' + title"
        :aria-expanded="open"
        :disabled="disabled || busy"
        title="Site actions"
        @click="open ? close() : (open = true)"
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle v-for="x in [5, 12, 19]" :key="x" :cx="x" cy="12" r="2" />
        </svg>
      </button>
    </div>
    <div
      v-if="open && !work.sealing"
      class="options"
      ref="menu"
      role="group"
      aria-label="Site actions"
    >
      <template v-if="!removing">
        <template v-if="ground">
          <button
            v-if="ground.levelY !== undefined"
            :disabled="busy || dockBusy"
            @click="repair('level')"
          >
            <WorldBuildIcon name="terrain" />Level at ground height <small>No extra fill</small>
          </button>
          <button
            class="fill"
            :disabled="busy || dockBusy"
            @click="repair(available >= ground.extra ? 'supply' : 'queue')"
          >
            <ResourceItemIcon item="regolith" decorative />
            {{ available >= ground.extra ? 'Supply' : 'Queue' }} {{ ground.extra }} Regolith &amp;
            level
          </button>
          <small>Keep planned height · {{ available }} available</small>
        </template>
        <button v-if="waiting" @click="navigate(waiting)">
          <WorldBuildIcon name="build" />Open required site
        </button>
        <button v-if="ready" :disabled="busy" @click="run(() => production.deliverWorksite(id))">
          <WorldBuildIcon name="transfer" />Deliver now
        </button>
        <button
          v-if="incomplete"
          :disabled="busy"
          @click="run(() => production.supplyWorksite(id))"
        >
          <WorldBuildIcon name="reset" />Refresh supplies
        </button>
        <slot name="controls" />
        <button v-if="!detail" @click="navigate(id)">
          <WorldBuildIcon name="supply" />Review site
        </button>
        <button @click="navigate(id, true)"><WorldBuildIcon name="center" />Show in 3D</button>
        <button
          v-if="'building' in work"
          :disabled="busy || dockBusy"
          @click="
            close();
            emit('relocate', id);
          "
        >
          <WorldBuildIcon name="place" />Relocate
        </button>
        <div v-if="previous || next" class="priority">
          <button
            title="Move up"
            :disabled="busy || !previous"
            @click="run(() => production.prioritize(id, previous, false))"
          >
            <WorldBuildIcon class="up" name="back" />Move up
          </button>
          <button
            title="Move down"
            :disabled="busy || !next"
            @click="run(() => production.prioritize(id, next, true))"
          >
            <WorldBuildIcon class="down" name="back" />Move down
          </button>
        </div>
        <small v-if="dockBusy">Wait for the truck to unload.</small>
        <button class="danger" :disabled="busy || dockBusy" @click="removing = true">
          <WorldBuildIcon name="remove" />Remove site
        </button>
      </template>
      <template v-else>
        <strong>Return deliveries to your pack?</strong>
        <button
          @click="
            removing = false;
            error = '';
          "
        >
          Keep site
        </button>
        <button
          class="danger"
          :disabled="busy || dockBusy"
          @click="run(() => production.cancelWorksite(id))"
        >
          <WorldBuildIcon name="remove" />Refund &amp; remove
        </button>
      </template>
      <small v-if="error" role="alert">{{ error }}</small>
    </div>
  </div>
</template>
<style scoped>
.site-actions {
  min-width: 0;
  flex: 1;
  width: 100%;
  box-sizing: border-box;
}
.line,
.priority {
  display: flex;
  gap: 4px;
  align-items: center;
}
.line .more {
  margin-left: auto;
  flex: none;
  justify-content: center;
  padding: 0;
  width: 44px;
  background: transparent;
  color: #a9e9ff;
  border: 1px solid transparent;
}
.more:hover,
.line .more[aria-expanded='true'] {
  background: #1c4456;
  border-color: #52859c;
}
button,
.options :slotted(button) {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  border-radius: 7px;
  cursor: pointer;
  font: 600 13px/1.3 system-ui;
  padding: 6px 10px;
  min-height: 44px;
  min-width: 44px;
  border: 1px solid #35596d;
  color: #ddf5ff;
  background: #122e40;
  text-align: left;
}
.options {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
  padding: 6px;
  border-top: 1px solid #375568;
  background: #0b202e;
  border-radius: 7px;
}
.options button:hover:enabled,
.options button:focus-visible {
  background: #204659;
}
.options .fill {
  color: #8bffdf;
  border-color: #418a82;
}
.options :deep(img) {
  width: 22px;
  height: 22px;
}
.options .danger {
  color: #ffb9ad;
  border-color: #73474a;
  margin-top: 4px;
}
.options small {
  font-size: 12px;
  color: #aed2e1;
  text-align: left;
  padding: 2px 4px;
}
.options button small {
  margin-left: auto;
}
.options [role='alert'] {
  color: #ffc07e;
}
.priority button {
  flex: 1;
  justify-content: center;
}
.up {
  transform: rotate(90deg);
}
.down {
  transform: rotate(-90deg);
}
button:disabled {
  cursor: default;
  opacity: 0.5;
}
</style>

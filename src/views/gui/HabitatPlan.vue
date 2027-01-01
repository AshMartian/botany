<script setup lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import WorldBuildIcon from './WorldBuildIcon.vue';
import { ref } from 'vue';
import { swapBay, defaultLayout } from '@/services/CrewRoute';
const props = defineProps<{ layout: string }>();
const emit = defineEmits<{ (e: 'change', layout: string): void }>();
const names = ['Hydroponics', 'Workstation', 'Sleeping pod', 'Commons'];
const selected = ref(-1);
let start = -1;
function pick(i: number) {
  if (selected.value === -1) {
    selected.value = i;
    return;
  }
  emit('change', swapBay(props.layout, i, Number(props.layout[selected.value])));
  selected.value = -1;
}
function down(e: PointerEvent, i: number) {
  if (e.button !== 0 || !e.isPrimary) return;
  start = i;
  captureControlPointer(e);
}
function up(e: PointerEvent) {
  if (start < 0 || !e.isPrimary) return;
  const target = document
    .elementFromPoint(e.clientX, e.clientY)
    ?.closest<HTMLElement>('[data-bay]');
  if (target && (e.currentTarget as HTMLElement).parentElement?.contains(target)) {
    const end = Number(target.dataset.bay);
    if (end !== start) selected.value = start;
    pick(end);
  }
  start = -1;
}
</script>
<template>
  <div class="rooms">
    <p>Drag a room to swap bays, or select two rooms. Crew follow the new layout.</p>
    <div class="deck">
      <button
        v-for="i in [2, 1, 3, 0]"
        type="button"
        :key="i"
        :data-bay="i"
        :aria-pressed="selected === i"
        @pointerdown="down($event, i)"
        @pointercancel="start = -1"
        @pointerup="up"
        @click="!$event.detail && pick(i)"
      >
        <WorldBuildIcon name="rooms" />
        <small>Bay {{ i + 1 }}</small
        >{{ names[Number(layout[i])] }}
      </button>
    </div>
    <div class="legend">
      <span>↑ Airlock</span
      ><button
        type="button"
        @click="
          selected = -1;
          emit('change', defaultLayout);
        "
      >
        <WorldBuildIcon name="reset" />
        Reset rooms
      </button>
    </div>
  </div>
</template>
<style scoped>
.rooms {
  font: 14px/1.45 system-ui;
  color: #bfcedd;
}
.deck {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 5px;
  border-radius: 36px;
  background: #071423;
  border: 1px solid #395670;
  padding: 6px;
}
.rooms button {
  font: inherit;
  cursor: pointer;
  background: #172e40;
  color: #eff8ff;
  border: 1px solid #43677c;
  border-radius: 7px;
  padding: 7px 3px;
  min-height: 44px;
  overflow-wrap: anywhere;
}
.deck button {
  touch-action: none;
  user-select: none;
  min-width: 0;
}
.deck button:first-child {
  border-top-left-radius: 29px;
}
.deck button:nth-child(2) {
  border-top-right-radius: 29px;
}
.deck button:nth-child(3) {
  border-bottom-left-radius: 29px;
}
.deck button:last-child {
  border-bottom-right-radius: 29px;
}
.deck button[aria-pressed='true'],
button:hover {
  border-color: #68dfff;
  background: #135271;
}
small {
  display: block;
  color: #7adcf3;
}
.legend {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 6px;
  padding-left: 12px;
}
</style>

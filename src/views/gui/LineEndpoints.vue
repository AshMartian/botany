<script setup lang="ts">
import IconSelect, { type IconSelectOption } from './IconSelect.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import type { LineDraft } from '@/models/building/SitePlan';
import ConveyorPort from './ConveyorPort.vue';
import type { ProductionSite } from '@/models/machines/Production';
defineProps<{
  fromSite?: ProductionSite;
  toSite?: ProductionSite;
  draft: LineDraft;
  sources: IconSelectOption[];
  destinations: IconSelectOption[];
  fixed?: string;
  locked: boolean;
}>();
defineEmits<{
  socket: [first: boolean, id: string];
  pick: [first: boolean, id: string];
  highlight: [id?: string];
}>();
</script>
<template>
  <section class="ports" aria-label="Connection endpoints">
    <div
      v-for="first in [true, false]"
      :key="String(first)"
      class="port"
      :class="{ next: first ? !draft.from : !!draft.from && !draft.to }"
      @mouseenter="$emit('highlight', first ? draft.from : draft.to)"
      @mouseleave="$emit('highlight')"
      @focusin="$emit('highlight', first ? draft.from : draft.to)"
      @focusout="$emit('highlight')"
    >
      <span aria-hidden="true">{{ first ? 'A' : 'B' }}</span>
      <IconSelect
        :model-value="first ? draft.from : draft.to"
        :label="first ? 'Line source' : 'Line destination'"
        :placeholder="first ? 'Choose supply' : 'Choose destination'"
        :options="first ? sources : destinations"
        :disabled="
          locked ||
          (!!fixed && fixed === (first ? draft.from : draft.to)) ||
          !(first ? sources : destinations).length
        "
        @change="(value) => $emit('pick', first, String(value))"
      />
      <ConveyorPort
        v-if="draft.kind === 'belt'"
        :source="first"
        :site="first ? fromSite : toSite"
        :port="first ? draft.fromPort : draft.toPort"
        :disabled="locked"
        @change="(value) => $emit('socket', first, value)"
      />
      <button
        v-if="(first ? draft.from : draft.to) && fixed !== (first ? draft.from : draft.to)"
        type="button"
        :disabled="locked"
        :aria-label="first ? 'Clear source' : 'Clear destination'"
        :title="first ? 'Clear source' : 'Clear destination'"
        @click="$emit('pick', first, '')"
      >
        <WorldBuildIcon name="cancel" />
      </button>
    </div>
  </section>
</template>
<style scoped>
.ports {
  display: grid;
  min-width: 0;
  gap: 5px;
}
.port {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  position: relative;
}
.port > span {
  flex: 0 0 24px;
  border: 1px solid #497180;
  background: #142e3c;
  border-radius: 50%;
  line-height: 24px;
  text-align: center;
  font-weight: bold;
  color: #bae2ea;
}
.port:first-child:before {
  content: '';
  position: absolute;
  top: calc(50% + 14px);
  height: calc(100% - 23px);
  left: 12px;
  border-left: 1px solid #5e8b97;
}
.port.next > span {
  background: var(--accent, #83e4fa);
  color: #0a1c28;
}
.port.next :deep(.select-trigger) {
  border-color: var(--accent, #83e4fa);
}
.port :deep(.icon-select) {
  flex: 1;
  min-width: 0;
}
.port :deep(.select-label),
.port :deep(.select-copy small) {
  display: none;
}
.port :deep(.select-trigger) {
  min-height: 46px;
  padding: 4px 8px;
  gap: 7px;
}
.port :deep(.select-copy b) {
  font-size: 14px;
}
.port :deep(.select-art) {
  width: 34px;
  height: 34px;
}
.port button {
  width: 44px;
  flex: none;
  display: grid;
  place-items: center;
  background: none;
  border: 1px solid #304f60;
  border-radius: 6px;
  color: #aacbd9;
  cursor: pointer;
}
.port button:hover {
  background: #224359;
  color: white;
}
</style>

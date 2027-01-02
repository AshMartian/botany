<script setup lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import { onBeforeUnmount, ref, watch } from 'vue';
import { cycleSeconds, type QueueEdit } from '@/models/machines/ProcessorQueue';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
import { duration, type QueueView } from './replicatorQueue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import InfoTooltip from './InfoTooltip.vue';

const props = defineProps<{
  siteId: string;
  queue: QueueView;
  refinery?: boolean;
  embedded?: boolean;
}>();
defineEmits<{ switch: [mode: 'automation' | 'craft'] }>();
const production = useProductionStore();
const machines = useMachineStore();
const saving = ref(false);
const error = ref('');
const confirming = ref(-1);
const draft = ref<{ index: number; value: string; stamp: string }>();
const list = ref<HTMLOListElement>();
const drag = ref<{
  from: number;
  to: number;
  start: number;
  y: number;
  offset: number;
  pointer: number;
  stamp: string;
}>();
let frame = 0;
function stopDrag() {
  cancelAnimationFrame(frame);
  drag.value = undefined;
}
onBeforeUnmount(stopDrag);
watch(
  () => props.queue.stamp,
  () => {
    if (draft.value || drag.value || confirming.value >= 0)
      error.value = 'Queue changed. Check the order and try again.';
    draft.value = undefined;
    stopDrag();
    confirming.value = -1;
  }
);
async function edit(index: number, action: QueueEdit, stamp = props.queue.stamp) {
  if (saving.value) return;
  confirming.value = -1;
  error.value = '';
  saving.value = true;
  try {
    if (!(await production.editOrder(props.siteId, stamp, index, action)))
      error.value = production.message;
  } finally {
    saving.value = false;
  }
}
function count(event: Event, index: number) {
  const snapshot = draft.value;
  draft.value = undefined;
  if (!snapshot || snapshot.index !== index) return;
  const field = event.target as HTMLInputElement;
  const n = field.valueAsNumber;
  field.value = String(props.queue.rows[index].batches);
  if (!Number.isInteger(n) || n < 1 || n > 100) {
    error.value = 'Choose 1–100 batches.';
    return;
  }
  if (n !== props.queue.rows[index].batches)
    void edit(index, { type: 'batches', count: n }, snapshot.stamp);
}
function point() {
  const d = drag.value,
    el = list.value;
  if (!d || !el) return;
  const rows = Array.from(el.children, (row) => row.getBoundingClientRect());
  d.offset = d.y - d.start - rows[d.from].top;
  const to = rows.findIndex((row) => d.y < row.bottom);
  d.to = Math.max(props.queue.rows[0]?.automatic ? 1 : 0, to < 0 ? rows.length - 1 : to);
}
function scroll() {
  const parent = list.value?.closest('.machine-content'),
    d = drag.value;
  if (!parent || !d) return;
  const bounds = parent.getBoundingClientRect();
  const speed = d.y < bounds.top + 35 ? -10 : d.y > bounds.bottom - 35 ? 10 : 0;
  if (speed) {
    parent.scrollTop += speed;
    point();
  }
  frame = requestAnimationFrame(scroll);
}
function start(event: PointerEvent, index: number) {
  if (saving.value || !event.isPrimary || event.button !== 0 || !list.value || drag.value) return;
  const handle = event.currentTarget as HTMLElement;
  captureControlPointer(event, handle);
  const top = list.value.children[index].getBoundingClientRect().top;
  confirming.value = -1;
  drag.value = {
    from: index,
    to: index,
    start: event.clientY - top,
    y: event.clientY,
    offset: 0,
    pointer: event.pointerId,
    stamp: props.queue.stamp,
  };
  frame = requestAnimationFrame(scroll);
}
function move(event: PointerEvent) {
  if (drag.value?.pointer !== event.pointerId) return;
  drag.value.y = event.clientY;
  point();
}
function drop(event: PointerEvent) {
  const d = drag.value;
  if (!d || d.pointer !== event.pointerId) return;
  move(event);
  stopDrag();
  const rect = list.value?.getBoundingClientRect();
  if (rect && event.clientX >= rect.left && event.clientX <= rect.right && d.to !== d.from)
    void edit(d.from, { type: 'move', to: d.to }, d.stamp);
}
</script>

<template>
  <section class="editor" :aria-label="refinery ? 'Refinery orders' : 'Replicator orders'">
    <header>
      <button
        v-if="!refinery"
        class="policy"
        type="button"
        :aria-pressed="queue.skipBlocked"
        :aria-description="
          queue.skipBlocked
            ? 'Run the first ready order after each batch.'
            : 'Wait for the first unpaused order.'
        "
        :disabled="saving"
        @click="edit(-1, { type: 'skipBlocked', enabled: !queue.skipBlocked })"
      >
        <WorldBuildIcon :name="queue.skipBlocked ? 'check' : 'menu'" />
        Skip blocked orders
      </button>
      <strong v-else>One batch at a time</strong>
      <span v-if="queue.rows.length" class="count"
        >{{ queue.batches }} {{ queue.batches === 1 ? 'batch' : 'batches' }} left</span
      >
      <InfoTooltip
        label="Queue information"
        :text="
          (refinery
            ? ''
            : queue.skipBlocked
              ? 'Run the first ready order after each batch. '
              : 'Wait for the first unpaused order. ') +
          'Drag to reorder. Pausing saves progress. Work time excludes delays and pauses.'
        "
      />
      <button
        class="action"
        v-if="!embedded && machines.manuallyDisabled[siteId]"
        @click="machines.toggleMachineEnabled(siteId)"
      >
        <WorldBuildIcon name="power" /> Power on
      </button>
      <button
        v-else-if="!machines.manuallyDisabled[siteId] && !refinery && queue.rows.length"
        class="action"
        @click="$emit('switch', 'automation')"
      >
        <WorldBuildIcon name="add" /> Add order
      </button>
    </header>
    <div v-if="!queue.rows.length" class="empty">
      <WorldBuildIcon name="menu" />
      <strong>Queue empty</strong>
      <button v-if="!refinery" @click="$emit('switch', 'automation')">
        <WorldBuildIcon name="add" /> Choose a recipe
      </button>
    </div>
    <template v-else>
      <p v-if="queue.rows[0]?.automatic && !refinery">Change automatic production in Orders.</p>
      <ol ref="list" aria-label="Production orders" :class="{ dragging: drag }">
        <li
          v-for="(job, i) in queue.rows"
          :key="i + '-' + job.recipeId"
          :class="{
            picked: drag?.from === i,
            before: drag?.to === i && drag.from > i,
            after: drag?.to === i && drag.from < i,
          }"
        >
          <article
            :class="{ running: job.running, paused: job.paused }"
            :style="drag?.from === i ? { transform: 'translateY(' + drag.offset + 'px)' } : {}"
          >
            <span v-if="job.automatic" class="grip single live">Auto</span>
            <span
              v-else
              class="grip"
              :class="{ single: queue.rows.length === 1 }"
              :title="'Drag ' + job.name + ' to change priority'"
              @pointerdown="queue.rows.length > 1 && start($event, i)"
              @pointermove="move"
              @pointerup="drop"
              @pointercancel="stopDrag"
              @lostpointercapture="stopDrag"
            >
              <WorldBuildIcon v-if="queue.rows.length > 1" name="menu" /> {{ i + 1 }}
            </span>
            <div class="identity">
              <ResourceItemIcon v-if="job.recipe" :item="job.recipe.outputItemId" decorative />
              <div>
                <strong>{{ job.name }}</strong> <span class="amount">×{{ job.batches }}</span>
                <div class="meta" :class="{ live: job.state === 'Processing' }">
                  {{ job.state }}<span v-if="job.eta"> · ETA {{ job.eta }}</span
                  ><span v-else-if="job.seconds"> · {{ duration(job.seconds) }} work</span>
                  <span v-if="job.progress">
                    · {{ Math.floor((100 * job.progress) / cycleSeconds(job.recipeId)) }}%</span
                  >
                </div>
                <div v-if="job.issue" class="warning">{{ job.issue }}</div>
              </div>
            </div>
            <div v-if="confirming === i" class="actions">
              <button @click="confirming = -1">Keep</button>
              <button class="danger" @click="edit(i, { type: 'cancel' })">Cancel order</button>
            </div>
            <div v-else-if="!job.automatic" class="actions">
              <button
                class="up"
                :disabled="saving || i === 0 || queue.rows[i - 1]?.automatic"
                :aria-label="'Move ' + job.name + ' up'"
                title="Move up"
                @click="edit(i, { type: 'move', to: i - 1 })"
              >
                <WorldBuildIcon name="back" />
              </button>
              <button
                class="down"
                :disabled="saving || i === queue.rows.length - 1"
                :aria-label="'Move ' + job.name + ' down'"
                title="Move down"
                @click="edit(i, { type: 'move', to: i + 1 })"
              >
                <WorldBuildIcon name="back" />
              </button>
              <div class="stepper">
                <button
                  :disabled="saving || job.batches === 1"
                  :aria-label="'Decrease ' + job.name + ' batches'"
                  @click="edit(i, { type: 'batches', count: job.batches - 1 })"
                >
                  −
                </button>
                <input
                  type="number"
                  inputmode="numeric"
                  min="1"
                  max="100"
                  :value="draft?.index === i ? draft.value : job.batches"
                  @input="
                    draft = {
                      index: i,
                      value: ($event.target as HTMLInputElement).value,
                      stamp: draft?.stamp ?? queue.stamp,
                    }
                  "
                  :aria-label="job.name + ' batches remaining'"
                  title="Batches remaining"
                  @blur="count($event, i)"
                  @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
                />
                <button
                  :disabled="saving || job.batches === 100"
                  :aria-label="'Increase ' + job.name + ' batches'"
                  @click="edit(i, { type: 'batches', count: job.batches + 1 })"
                >
                  +
                </button>
              </div>
              <button
                :disabled="saving"
                :class="{ live: job.paused }"
                :aria-label="(job.paused ? 'Resume ' : 'Pause ') + job.name"
                :title="job.paused ? 'Resume' : 'Pause'"
                @click="edit(i, { type: job.paused ? 'resume' : 'pause' })"
              >
                <WorldBuildIcon :name="job.paused ? 'play' : 'pause'" />
              </button>
              <button
                class="danger"
                :disabled="saving"
                :aria-label="'Cancel ' + job.name"
                title="Cancel order"
                @click="confirming = i"
              >
                <WorldBuildIcon name="remove" />
              </button>
            </div>
            <div
              v-if="job.progress"
              class="meter"
              :style="{ width: (100 * job.progress) / cycleSeconds(job.recipeId) + '%' }"
            />
          </article>
        </li>
      </ol>
    </template>
    <div v-if="error" role="alert" class="warning">{{ error }}</div>
  </section>
</template>

<style scoped>
.editor {
  font: 14px system-ui;
  color: #dfedf7;
  container-type: inline-size;
}
header,
.identity,
.actions,
.stepper,
button,
.grip,
.empty {
  display: flex;
  align-items: center;
  gap: 6px;
}
.policy[aria-pressed='true'] {
  color: #84f3d6;
  background: #113e40;
  border-color: #50cec1;
}
header {
  flex-wrap: wrap;
  gap: 6px;
}
.count {
  margin-inline: auto;
}
header strong {
  font-size: 17px;
}
header span,
p,
.meta {
  color: #acc4d6;
  font-size: 13px;
}
header .action {
  margin-left: auto;
}
.empty {
  flex-direction: column;
  padding: 18px;
  gap: 12px;
}
p {
  margin: 3px 0;
}
ol {
  padding: 0;
  margin: 8px 0 0;
  list-style: none;
}
li {
  position: relative;
  padding: 4px 0;
}
article {
  display: grid;
  grid-template-columns: 44px 1fr auto;
  align-items: center;
  border: 1px solid #304961;
  border-radius: 10px;
  background: #102033;
  min-height: 72px;
  padding: 6px 10px 6px 0;
  position: relative;
  overflow: hidden;
  box-sizing: border-box;
}
article.running {
  background: #0f2c3b;
  border-color: #3b96a7;
}
.paused {
  background: #151e2b;
}
.identity {
  gap: 10px;
  overflow-wrap: anywhere;
  min-width: 0;
  padding-right: 6px;
}
.identity :deep(img) {
  width: 36px;
  height: 36px;
}
.amount {
  color: #a7dbe8;
  white-space: nowrap;
}
.meta,
.warning {
  margin-top: 3px;
  font-size: 13px;
}
.warning {
  color: #ffc18a;
}
.meter {
  height: 3px;
  background: #63e4ca;
  position: absolute;
  bottom: 0;
  left: 0;
}
.grip {
  align-self: stretch;
  cursor: grab;
  touch-action: none;
  user-select: none;
  justify-content: center;
  flex-direction: column;
  color: #afcadd;
  font: bold 12px system-ui;
}
.grip.single {
  cursor: default;
  touch-action: auto;
}
button,
input {
  box-sizing: border-box;
  background: #172e43;
  color: #d8eeff;
  min-width: 44px;
  height: 44px;
  border: 1px solid #36516a;
  border-radius: 7px;
  justify-content: center;
  cursor: pointer;
  font: 600 14px system-ui;
}
button:hover:enabled {
  background: #254861;
  border-color: #7bdcee;
}
button:disabled {
  opacity: 0.36;
  cursor: default;
}
.stepper {
  gap: 0;
}
.stepper button {
  border-radius: 0 6px 6px 0;
  font-size: 20px;
}
.stepper button:first-child {
  border-radius: 6px 0 0 6px;
}
input {
  text-align: center;
  appearance: textfield;
  background: #0a1b2a;
  width: 48px;
  border-radius: 0;
  cursor: text;
}
input::-webkit-inner-spin-button,
input::-webkit-outer-spin-button {
  appearance: none;
}
.up svg {
  transform: rotate(90deg);
}
.down svg {
  transform: rotate(-90deg);
}
.live {
  color: #7df0ce;
}
.danger {
  color: #ffb6a2;
}
.dragging {
  user-select: none;
}
.picked {
  z-index: 2;
}
.picked article {
  border-color: #90eaff;
  box-shadow: 0 6px 18px #000a;
  opacity: 0.88;
}
.picked .grip {
  cursor: grabbing;
}
.before:before,
.after:after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  background: #72efd2;
  height: 3px;
  border-radius: 3px;
}
.before:before {
  top: -2px;
}
.after:after {
  bottom: -2px;
}
@container (max-width: 635px) {
  .policy {
    font-size: 13px;
    padding: 4px;
    gap: 3px;
  }
  article {
    grid-template-columns: 44px 1fr;
    padding: 4px 0;
    gap: 4px 0;
  }
  .actions {
    grid-column: 1/-1;
    justify-content: center;
    gap: 3px;
  }
  header {
    gap: 4px;
  }
  header strong {
    font-size: 15px;
  }
}
@container (max-width: 394px) {
  .count {
    display: none;
  }
}
@container (max-width: 331px) {
  .actions {
    flex-wrap: wrap;
    gap: 2px;
  }
  .stepper {
    order: -1;
    flex-basis: 100%;
    justify-content: center;
  }
}
</style>

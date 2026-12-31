<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { acceptsShortcut, gameplayCode } from '@/models/playerSelf/GameplayKeyboard';
import { operationLabel, type ConsoleMode } from './machineSections';
import type { QueueView } from './replicatorQueue';
import { cycleSeconds } from '@/models/machines/ProcessorQueue';
import { useMachineControlsStore } from '@/stores/machineControlsStore';
import { useMachineStore } from '@/stores/machineStore';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{
  siteId: string;
  blueprint: string;
  queue?: QueueView;
  modelValue: ConsoleMode;
}>();
const emit = defineEmits<{ 'update:modelValue': [mode: ConsoleMode] }>();
const controls = useMachineControlsStore();
const machines = useMachineStore();

const tabs = computed(() => {
  const primary = {
    id: 'automation',
    title: operationLabel(props.blueprint),
    icon: props.queue ? 'flow' : 'console',
    key: controls.bindings.key.E,
  } as const;
  const manage = { id: 'manage', title: 'Manage', icon: 'settings', key: 'M' } as const;
  return props.queue
    ? ([
        { id: 'craft', title: 'Craft', icon: 'build', key: controls.bindings.key.F },
        primary,
        { id: 'bulk', title: 'Bulk', icon: 'assembler', key: 'R' },
        { id: 'queue', title: 'Queue', icon: 'menu', key: controls.bindings.key.Power },
        manage,
      ] as const)
    : ([primary, manage] as const);
});
const bar = ref<HTMLElement>();
function switchTo(mode: ConsoleMode) {
  emit('update:modelValue', mode);
  bar.value?.querySelector<HTMLButtonElement>('#machine-' + mode)?.focus({ preventScroll: true });
}
function shortcut(event: KeyboardEvent) {
  if (
    !machines.isOpen ||
    machines.activeBuildingId !== props.siteId ||
    event.repeat ||
    event.shiftKey ||
    (event.target instanceof Element &&
      event.target.closest('[role=listbox], .icon-select-popup')) ||
    !acceptsShortcut(event)
  )
    return;
  const code = gameplayCode(event);
  const match = tabs.value.find((t) => t.key && code === 'Key' + t.key);
  if (!match) return;
  event.preventDefault();
  switchTo(match.id);
}
function navigate(event: KeyboardEvent) {
  const index = tabs.value.findIndex((t) => t.id === props.modelValue);
  const n = tabs.value.length;
  const target = {
    ArrowLeft: (index + n - 1) % n,
    ArrowRight: (index + 1) % n,
    Home: 0,
    End: n - 1,
  }[event.key];
  if (target === undefined) return;
  event.preventDefault();
  switchTo(tabs.value[target].id);
}
onMounted(() => window.addEventListener('keydown', shortcut, true));
onBeforeUnmount(() => window.removeEventListener('keydown', shortcut, true));

const summary = computed(() => {
  if (!props.queue) return '';
  const { rows, current, next, time, blocked } = props.queue;
  return [
    rows.length + (rows.length === 1 ? ' order' : ' orders'),
    time,
    current && current.name + ' ×' + current.batches,
    blocked || current?.state,
    next && 'Next · ' + next.name,
    ...rows
      .filter((row) => row.issue && row.issue !== blocked)
      .map((row) => row.name + ' · ' + row.issue),
  ]
    .filter(Boolean)
    .join(' · ');
});
</script>
<template>
  <div class="bar" ref="bar">
    <nav
      role="tablist"
      :aria-label="queue ? 'Replicator mode' : 'Building mode'"
      :class="{ fabrication: queue }"
      @keydown="navigate"
    >
      <button
        v-for="tab in tabs"
        :key="tab.id"
        type="button"
        role="tab"
        :id="'machine-' + tab.id"
        aria-controls="machine-panel"
        :aria-label="tab.title"
        :aria-description="tab.id === 'queue' ? summary : undefined"
        :title="tab.id === 'queue' ? summary : undefined"
        :data-testid="tab.id === 'queue' ? 'replicator-queue' : undefined"
        :aria-selected="modelValue === tab.id"
        :tabindex="modelValue === tab.id ? 0 : -1"
        :aria-keyshortcuts="tab.key || undefined"
        @click="switchTo(tab.id)"
      >
        <template v-if="queue && tab.id === 'queue'">
          <WorldBuildIcon
            :name="queue.blocked ? 'warning' : tab.icon"
            :class="{ alert: queue.blocked }"
          />
          <span class="headline"
            >Queue · {{ queue.rows.length }}
            <small :class="{ alert: queue.blocked }">{{ queue.time }}</small>
          </span>
          <progress
            v-if="queue.current"
            :max="cycleSeconds(queue.current.recipeId)"
            :value="queue.current.progress"
            aria-label="Current batch"
          />
        </template>
        <template v-else><WorldBuildIcon :name="tab.icon" />{{ tab.title }}</template>
        <kbd v-if="tab.key">{{ tab.key }}</kbd>
      </button>
    </nav>
  </div>
</template>
<style scoped>
.bar {
  flex: none;
  background: #0b1928;
  font: 13px system-ui;
  color: #dfedf7;
  min-width: 0;
}
nav,
button {
  display: flex;
  align-items: center;
  gap: 8px;
}
nav {
  padding: 4px 14px 6px;
  gap: 6px;
}
button {
  flex: 1;
  justify-content: center;
  min-height: 44px;
  border: 1px solid #344b60;
  border-radius: 7px;
  color: #b9cfdf;
  background: #112538;
  font: 600 14px system-ui;
  cursor: pointer;
}
button:hover,
button[aria-selected='true'] {
  background: #184157;
  border-color: #78e6fb;
  color: #99f0ff;
}
kbd {
  font: 600 12px system-ui;
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid #60788f;
}

button {
  position: relative;
  padding: 2px 5px;
  min-width: 0;
}
.headline {
  display: grid;
  line-height: 1.15;
  gap: 1px;
  white-space: nowrap;
}
small {
  color: #80edce;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.alert {
  color: #ffca8a;
}
progress {
  position: absolute;
  bottom: 0;
  left: 2%;
  height: 3px;
  width: 96%;
  border: 0;
  appearance: none;
  background: #294456;
  accent-color: #72efd2;
}
progress::-webkit-progress-bar {
  background: #294456;
}
progress::-webkit-progress-value {
  background: #72efd2;
}
progress::-moz-progress-bar {
  background: #72efd2;
}

@media (max-width: 700px) {
  nav {
    padding-inline: 5px;
    gap: 3px;
  }
  button {
    font-size: 12px;
    gap: 4px;
    padding: 0 1px;
  }
  kbd {
    display: none;
  }
  small {
    font-size: 11px;
  }
  .fabrication #machine-automation,
  .fabrication #machine-queue {
    flex: 1.4;
  }
}
@media (max-width: 530px) {
  .fabrication button .build-icon {
    display: none;
  }
}
@media (max-width: 345px) {
  button {
    font-size: 11px;
  }
  small {
    font-size: 10px;
  }
}
@media (max-width: 430px) {
  .fabrication {
    display: grid;
    grid-template-columns: 1fr 1.5fr 0.85fr 1.45fr 1.15fr;
    gap: 2px;
    padding-inline: 3px;
  }
  .fabrication button {
    font-size: 11px;
    letter-spacing: -0.25px;
  }
  .fabrication small {
    font-size: 10px;
  }
}
@media (max-width: 359px) {
  .fabrication {
    grid-template-columns: 0.83fr 1.4fr 0.74fr 1.45fr 1.05fr;
  }
  .fabrication button {
    font-size: 10px;
  }
  .headline {
    white-space: normal;
  }
}
</style>

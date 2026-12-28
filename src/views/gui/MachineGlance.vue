<script setup lang="ts">
import { commands, useMachineControlsStore } from '@/stores/machineControlsStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { computed } from 'vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import ActionFeedback from './ActionFeedback.vue';
import { actionFeedback, cooldownLabel } from '@/services/ActionFeedback';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { useAppStore } from '@/stores/appStore';
import { usePlayerStore } from '@/stores/playerStore';

const glance = useMachineGlanceStore(),
  app = useAppStore(),
  player = usePlayerStore();
const reading = computed(() => glance.card?.reading);
const controls = useMachineControlsStore();
const sites = useBuildingStore();
const residence = computed(
  () =>
    !glance.indicator &&
    glance.target &&
    sites.placedBuildings.find((s) => s.id === glance.target)?.floorPlan
);
const keys = computed(() =>
  commands.flatMap((id) => {
    const action = player.interactions.find((a) => a.key === id);
    if (!action) return [];
    if (app.isMobile) return [];
    const key = controls.bindings.key[id];
    const pad = controls.connected ? controls.bindings.pad[id] : '';
    if (!key && !pad) return [];
    return [
      {
        key,
        pad,
        id,
        icon: action.icon,
        label: id === 'F' && !glance.connection ? 'Console' : action.text,
        action,
      },
    ];
  })
);
</script>
<template>
  <aside v-if="reading && residence" class="destination" data-testid="tower-destination">
    <span>{{ glance.name }}</span>
    <span v-if="glance.near && keys.length" class="glance-action">
      <ActionFeedback :action="keys[0].action" />
      {{ keys[0].key }} · {{ keys[0].label }}
      <small v-if="actionFeedback.remainingMs > 0" class="cooldown-countdown">{{
        cooldownLabel()
      }}</small>
    </span>
    <span v-else>{{ residence.floors.length }} floors</span>
  </aside>
  <aside
    v-else-if="reading"
    class="glance"
    :class="{ instrument: glance.indicator }"
    data-testid="machine-glance"
    :data-state="reading.state"
  >
    <header>
      <span>{{ glance.name }}</span
      ><strong>{{ reading.state }}</strong>
    </header>
    <div class="endpoints" v-if="glance.connection" data-testid="line-endpoints">
      {{ glance.connection.endpoints }}
    </div>
    <div class="signal">{{ reading.label }}</div>
    <progress
      v-if="reading.progress != null"
      :value="reading.progress"
      max="1"
      :aria-label="reading.label"
    />
    <div v-if="reading.detail !== reading.label" class="detail">{{ reading.detail }}</div>
    <dl v-if="glance.stats.length" class="stats">
      <div v-for="stat in glance.stats" :key="stat.label">
        <dt>{{ stat.label }}</dt>
        <dd>{{ stat.value }}</dd>
      </div>
    </dl>
    <div v-if="glance.trace" class="hint">{{ glance.trace }}</div>
    <div v-if="glance.feedback || glance.card?.hint" class="hint">
      {{ glance.feedback || glance.card?.hint }}
    </div>
    <footer v-if="glance.span">Aim at the station for controls</footer>
    <footer v-else-if="!glance.near">Move closer to interact</footer>
    <footer v-else-if="keys.length">
      <span v-for="command in keys" :key="command.id" class="glance-action">
        <ActionFeedback :action="command.action" />
        <WorldBuildIcon v-if="command.icon" :name="command.icon" />
        <small v-if="actionFeedback.remainingMs > 0" class="cooldown-countdown">{{
          cooldownLabel()
        }}</small>
        <kbd v-else-if="command.key">{{ command.key }}</kbd>
        <kbd v-if="command.pad" class="pad" :aria-label="'Gamepad ' + command.pad">{{
          command.pad
        }}</kbd>
        {{ command.label }}
      </span>
    </footer>
    <footer v-else-if="!app.isMobile">Set shortcuts in Menu › Machine controls</footer>
  </aside>
</template>
<style scoped>
.glance-action {
  position: relative;
  isolation: isolate;
  border-radius: 5px;
  padding: 4px;
}
.cooldown-countdown {
  color: #caffec;
  font: 650 11px system-ui;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.glance-action :deep(.action-feedback) {
  z-index: -1;
}
.endpoints {
  color: #d4f5ff;
  margin: 4px 0;
  line-height: 1.25;
  font-weight: 650;
}

.destination {
  position: absolute;
  left: 50%;
  bottom: calc(50% + 100px);
  transform: translateX(-50%);
  display: flex;
  gap: 12px;
  white-space: nowrap;
  padding: 7px 11px;
  border-radius: 8px;
  background: #081d2dda;
  color: #dcebf0;
  font: 12px/1.4 system-ui;
  pointer-events: none;
}
.destination span + span {
  color: #91e8ec;
}

.glance {
  --accent: #a0d9ff;
  position: absolute;
  top: 50%;
  right: clamp(60px, 9vw, 116px);
  transform: translateY(-68%);
  width: min(296px, 39vw);
  box-sizing: border-box;
  padding: 10px 13px;
  border-radius: 3px 10px 10px 3px;
  border-left: 3px solid var(--accent);
  color: #f5fbff;
  background: linear-gradient(102deg, #091d29f5, #0a1926e8);
  box-shadow: 0 4px 18px #020d1844;
  font:
    500 13px/1.35 system-ui,
    sans-serif;
  letter-spacing: normal;
  text-transform: none;
  text-align: left;
  overflow-wrap: anywhere;
  pointer-events: none;
}
.glance[data-state='blocked'] {
  --accent: #ffcb83;
}
.glance[data-state='running'] {
  --accent: #7af5cd;
}
.glance[data-state='paused'] {
  --accent: #ded2ff;
}
.glance::before {
  content: '';
  position: absolute;
  top: 68%;
  left: 100%;
  width: clamp(42px, calc(9vw - 18px), 98px);
  border-top: 1px solid var(--accent);
}
header,
footer,
footer span {
  display: flex;
  align-items: center;
  gap: 6px;
}
footer:has(kbd) {
  flex-direction: column;
  align-items: flex-start;
}
header span {
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
  font-weight: 650;
}
strong {
  margin-left: auto;
  font-size: 10px;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: var(--accent);
}
.signal {
  color: var(--accent);
  font-size: 16px;
  font-weight: 700;
  margin: 3px 0;
}
.detail {
  color: #c4d9e6;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
}
.hint {
  color: #ffe0ae;
  margin-top: 3px;
}
progress {
  display: block;
  margin: 6px 0;
  width: 100%;
  height: 5px;
  accent-color: var(--accent);
  border: none;
}
progress::-webkit-progress-bar {
  background: #355162;
}
progress::-webkit-progress-value {
  background: var(--accent);
}
footer {
  margin-top: 8px;
  padding-top: 7px;
  border-top: 1px solid #a0e3ff30;
  flex-wrap: wrap;
  column-gap: 14px;
  font-size: 12px;
}
kbd {
  font: 700 12px system-ui;
  padding: 2px 5px;
  border-radius: 4px;
  color: #08202c;
  background: #e6f3ff;
}
footer span:last-child:not(:first-child) kbd:not(.pad) {
  background: var(--accent);
}
@media (max-width: 760px) and (min-height: 521px) {
  .glance {
    left: 50%;
    right: auto;
    top: auto;
    bottom: clamp(42px, calc(36dvh - 200px), 115px);
    width: min(300px, 88vw);
    transform: translateX(-50%);
  }
  .glance::before {
    top: 100%;
    left: 50%;
    width: 0;
    height: clamp(14px, calc(36dvh - 228px), 87px);
    border-right: 1px solid var(--accent);
  }
}
@media (max-height: 520px) {
  .glance {
    left: auto;
    right: 40px;
    width: min(276px, 40vw);
    transform: translateY(-75%);
    padding: 6px 9px;
    font-size: 12px;
  }
  .glance::before {
    left: 100%;
    top: 75%;
    width: 20px;
  }
  .signal {
    font-size: 14px;
  }
  .detail {
    -webkit-line-clamp: 2;
  }
}

.stats {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 7px 12px;
  margin: 9px 0 4px;
  padding: 8px 0 3px;
  border-top: 1px solid #a0e3ff30;
}
.stats dt {
  color: #a3c4d4;
  font-size: 11px;
}
.stats dd {
  margin: 0;
  font-size: 14px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}
footer span kbd.pad {
  border-radius: 15px;
  box-shadow: 0 0 0 1px var(--accent);
  color: var(--accent);
  background: #0a1926;
}
@media (max-width: 760px) and (min-height: 521px) {
  .glance.instrument {
    bottom: clamp(28px, calc(50dvh - 364px), 74px);
    max-width: 94vw;
    width: 330px;
    padding: 7px 11px;
  }
  .glance.instrument::before {
    height: clamp(13px, calc(50dvh - 379px), 59px);
  }
}
@media (max-height: 700px) {
  .glance.instrument {
    padding: 5px 9px;
  }
  .stats {
    margin: 4px 0;
    padding-top: 4px;
    gap: 2px 6px;
  }
  .stats div {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }
  .stats dd,
  .stats dt {
    font-size: 11px;
  }
  .glance.instrument footer {
    margin-top: 4px;
    padding-top: 4px;
  }
  .glance.instrument .detail {
    -webkit-line-clamp: 2;
  }
}
@media (max-height: 520px) {
  .glance.instrument {
    transform: translateY(-52%);
  }
  .glance.instrument::before {
    top: 52%;
  }
}
</style>

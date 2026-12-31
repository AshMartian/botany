<template>
  <section class="crew">
    <header>
      Crew log
      <span
        >Sol {{ 1 + Math.floor(data.clock / (sun ? SOL_SECONDS : SOL)) }} ·
        {{ solTime(data.clock, home ?? '')
        }}<template v-if="sun"> · {{ sun.daylight ? 'Day' : 'Night' }}</template>
      </span>
    </header>
    <p v-if="!people.length">
      Four berths available. Residents move in when the settlement can support them.
    </p>
    <details v-for="r in people" :key="r.id">
      <summary>
        <b>{{ r.name }}</b> · {{ r.home ? 'Bed ' + (r.bed + 1) : 'Needs housing' }}
        <span>{{ current(r) }}</span>
      </summary>
      <div class="body">
        <p v-if="r.home">
          <template v-if="!home && sun">Home {{ solTime(data.clock, r.home) }} · </template>
          Next · {{ nextTask(r) }}
        </p>
        <div class="line">
          <strong>{{ r.role === 'tend' ? 'Grower' : 'Operator' }}</strong>
          <button v-if="r.home" :disabled="!!pending" @click="change(r)">
            {{
              peer(r)
                ? 'Swap jobs with ' + peer(r)?.name
                : 'Switch to ' + (r.role === 'tend' ? 'operator' : 'grower')
            }}
          </button>
        </div>
        <p v-if="pending === r.id || failed === r.id" role="status">
          {{ pending ? 'Saving…' : 'Job not saved. Try again.' }}
        </p>
        <div class="meters">
          <label v-for="(title, key) in needs" :key="key"
            >{{ title }} {{ Math.ceil(r[key]) }}%
            <meter min="0" low="25" high="60" optimum="100" max="100" :value="r[key]"
          /></label>
        </div>
        <p>{{ relationship(r) }}</p>
        <ol v-if="r.home">
          <li v-for="(slot, i) in upcoming(r)" :key="i" :class="{ now: i === 0 }">
            {{ slot }}
          </li>
        </ol>
        <p class="credit">
          +{{ r.harvest.toFixed(2) }} food · {{ r.dispatch.toFixed(1) }} s saved on flights · +{{
            r.charge.toFixed(1)
          }}
          drill charge
        </p>
        <small
          >{{
            r.role === 'tend'
              ? 'Growers increase yield on watered farms.'
              : 'Operators speed up flights or help charge drills.'
          }}
          Needs full power and 10% food, water and energy.</small
        >
      </div>
    </details>
  </section>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import { siteSolar, SOL_SECONDS } from '@/models/MarsClimate';
import { useColonyStore } from '@/stores/colonyStore';
import { type Resident, type CrewPower, supplied, MEAL_RETURN, SOL, duties, schedule, solTime, swapRole } from '@/services/Residents';
const props = defineProps<{ home?: string; powered: CrewPower }>();
const colony = useColonyStore(),
  data = colony.data;
const people = computed(() => data.residents.filter((r) => !props.home || r.home === props.home));
const sun = computed(() => siteSolar(props.home ?? '', data.clock));
function nextTask(r: Resident) {
  const { next, duration, phase } = schedule(r, data.clock);
  const remaining = Math.ceil(duration - phase);
  const time =
    remaining < 60 ? remaining + 's' : Math.floor(remaining / 60) + 'm ' + (remaining % 60) + 's';
  return duties[next] + ' in ' + time;
}
function upcoming(r: Resident) {
  const rows = [];
  let time = data.clock;
  for (let i = 0; i < 6; ++i) {
    const plan = schedule(r, time);
    const start = time - plan.phase;
    rows.push(solTime(start, r.home) + ' · ' + duties[plan.task]);
    time = start + plan.duration;
  }
  return rows;
}
const needs = {
  nutrition: 'Food',
  hydration: 'Water',
  energy: 'Energy',
  social: 'Social',
} as const;
function peer(r: Resident) {
  return people.value.find((p) => p.home === r.home && p.bed === (r.bed ^ 1));
}
const pending = ref(0),
  failed = ref(0);
async function change(r: Resident) {
  if (pending.value) return;
  const { id, home, role } = r;
  failed.value = 0;
  pending.value = id;
  const ok = await colony.edit((d) => {
    const resident = d.residents.find((person) => person.id === id);
    if (!resident || resident.home !== home || resident.role !== role) return false;
    swapRole(d.residents, resident);
  });
  pending.value = 0;
  if (!ok) failed.value = id;
}
function current(r: Resident) {
  if (!r.home) return 'Displaced';
  if (r.meal) {
    const elapsed = data.clock - r.meal.started;
    if (r.meal.takeaway)
      return !r.meal.served
        ? 'To grocery'
        : elapsed < MEAL_RETURN
          ? 'Taking food home'
          : 'Eating at home';
    return !r.meal.served ? 'To restaurant' : elapsed < MEAL_RETURN ? 'Dining' : 'Returning home';
  }
  if (!supplied(props.powered, r.home)) return 'Power outage';
  const { task, active, phase } = schedule(r, data.clock);
  if (task === 'patrol') return duties.patrol;
  if (!active) return phase < 11 ? 'To ' + duties[task] : 'Leaving ' + duties[task];
  if (task === r.role && Math.min(r.energy, r.hydration, r.nutrition) < 10) return 'Recovering';
  return duties[task];
}
function relationship(r: Resident) {
  const friends = data.residents.filter((p) => r.bonds[p.id]);
  return (
    friends
      .map((p) => {
        const n = r.bonds[p.id];
        return (
          p.name +
          ' · ' +
          (n >= 75 ? 'Close friend' : n >= 35 ? 'Friend' : 'Acquaintance') +
          ' ' +
          Math.round(n) +
          '%'
        );
      })
      .join(' / ') || 'Meet crewmates during breaks in the commons.'
  );
}
</script>
<style scoped>
.crew {
  display: grid;
  gap: 6px;
  min-width: 0;
  color: #e3ebff;
  font: 14px system-ui;
}
header,
.line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
}
header {
  font-weight: 650;
  padding-block: 6px;
}
span,
.credit,
.now {
  color: #80e8da;
}
details {
  background: #152538;
  border: 1px solid #324861;
  border-radius: 10px;
  overflow: hidden;
}
summary {
  cursor: pointer;
  padding: 13px 10px;
  line-height: 1.5;
}
summary span {
  float: right;
  font-size: 13px;
}
.body {
  display: grid;
  gap: 10px;
  padding: 12px;
  border-top: 1px solid #324861;
}
.meters,
ol {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px 12px;
  font-size: 12px;
}
meter {
  display: block;
  width: 100%;
}
ol,
p {
  margin: 0;
  padding: 0;
  list-style: none;
}
ol,
small {
  color: #aac0d2;
  line-height: 1.45;
}
.now {
  font-weight: 650;
}
button {
  font: inherit;
  color: #e3ebff;
  background: #253957;
  border: 1px solid #56728a;
  border-radius: 8px;
  padding: 10px;
  cursor: pointer;
}
</style>

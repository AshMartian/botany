<template>
  <details class="workshop" @toggle.self="toggle" @change="commit">
    <summary>
      Robot workshop · Level {{ store.level }} · {{ store.lifetimeXP % 10 }} / 10 XP
    </summary>
    <p>
      {{
        touch
          ? 'Drag to orbit · Use the stick to move'
          : 'Drag to orbit · Scroll to zoom · WASD to move · Hold C to walk'
      }}
    </p>

    <nav aria-label="Workshop tools">
      <button class="quick" :title="'Save as ' + suggested" @click="saveFavorite(true)">
        <WorldBuildIcon name="star" />
        Favorite
      </button>
      <button @click="jump(savedSection)">
        <WorldBuildIcon name="grid" />
        Favorites ({{ favorites.length }})
      </button>
      <button :disabled="!history.length" @click="undo">
        <WorldBuildIcon name="undo" />
        Undo
      </button>
    </nav>
    <div class="frames" role="group" aria-label="Chassis presets">
      <button
        v-for="(frame, name) in frames"
        :key="name"
        :aria-pressed="matches(frame)"
        @click="apply(frame)"
      >
        <WorldBuildIcon name="robot" />
        {{ name }}
      </button>
    </div>
    <div class="palette">
      <label v-for="(label, key) in channels" :key="key"
        >{{ label }}<input type="color" v-model="d[key]"
      /></label>
    </div>
    <div class="grid">
      <div class="dimension" v-for="(label, key) in sliders" :key="key">
        <div class="measurement">
          <label :for="'terr-a-' + key">{{ label }}</label>
          <button
            class="reset"
            :disabled="d[key] === defaults[key]"
            :aria-label="'Reset ' + label + ' to ' + defaults[key] + '%'"
            :title="'Reset to ' + defaults[key] + '%'"
            @click="
              d[key] = defaults[key];
              commit();
            "
          >
            <WorldBuildIcon name="reset" />
            {{ d[key] }}%
          </button>
        </div>
        <input
          type="range"
          :min="key in weathering ? 0 : 80"
          :max="key in weathering ? 100 : 130"
          v-model.number="d[key]"
          :id="'terr-a-' + key"
          :aria-valuetext="d[key] + '%'"
        />
      </div>
    </div>
    <div class="grid parts">
      <label v-for="(label, key) in labels" :key="key"
        >{{ label }}
        <select :id="'terr-a-' + key" v-model="d[key]">
          <option
            v-for="(lock, item) in store.equipment[key]"
            :key="item"
            :value="item"
            :disabled="!!lock"
          >
            {{ item }}{{ lock ? ' · ' + lock : '' }}
          </option>
        </select>
      </label>
    </div>
    <p class="module-effect" role="note">
      <strong>{{ store.activeCore }}</strong>
      <template v-if="store.activeCore === 'Seismic'">
        · 20% less drill energy · {{ store.drillCost }} kJ per tunnel. Scans four extra cells,
        {{ (store.range * 2 + 1) ** 2 + 4 }} total.
      </template>
      <template v-else-if="store.activeCore === 'Nursery'">
        · 25% faster bed priming. A bed takes 48 s and 2 L at full power with enough water.
      </template>
      <template v-else-if="store.activeCore === 'Orbital'">
        · 15% shorter powered flights · {{ store.flightTime }} s per delivery.
      </template>
      <template v-else>
        · Equip one chassis module to boost excavation, bed priming or cargo.</template
      >
    </p>
    <p v-if="milestones.length" class="milestones">
      <strong>Chassis unlocks</strong>
      <span v-for="[part, goal] in milestones" :key="part"
        >{{ part }} · {{ goal }} · {{ benefits[part] }}</span
      >
    </p>
    <section class="favorites" aria-label="Favorite designs">
      <h3 ref="savedSection" tabindex="-1">Favorites <small>Saved in this browser</small></h3>
      <form @submit.prevent="saveFavorite(false)">
        <input
          ref="nameInput"
          v-model="name"
          type="text"
          maxlength="40"
          aria-label="Design name"
          :placeholder="suggested"
          @change.stop
        />
        <button>
          <WorldBuildIcon name="star" />
          {{ duplicate ? 'Update favorite' : 'Save favorite' }}
        </button>
      </form>
      <div class="favorite" v-for="item in favorites" :key="item.name">
        <span class="swatches" aria-hidden="true">
          <i v-for="(_, key) in channels" :key="key" :style="{ background: item.frame[key] }" />
        </span>
        <strong>
          {{ item.name }}
          <small v-if="matches(item.frame)" class="equipped">Equipped</small>
        </strong>
        <button :aria-label="'Load ' + item.name" @click="loadFavorite(item)">
          <WorldBuildIcon name="load" />
          Load
        </button>
        <button
          :aria-label="'Remove ' + item.name"
          title="Remove favorite"
          @click="removeFavorite(item)"
        >
          <WorldBuildIcon name="remove" />
        </button>
      </div>
    </section>
    <Teleport v-if="machine.workshop" to="#workshop-feedback">
      <p role="status" class="feedback">{{ status }}</p>
    </Teleport>
  </details>
</template>
<script setup lang="ts">
import WorldBuildIcon from './WorldBuildIcon.vue';
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useMachineStore } from '@/stores/machineStore';
import { useAppStore } from '@/stores/appStore';
import {
  channels,
  dimensions,
  frames,
  equipment,
  weathering,
  factoryBody,
  fittedFrame,
  favoriteName,
  readFrame,
  type Frame,
} from '@/models/common/character/Workshop';
import { useColonyStore } from '@/stores/colonyStore';
const store = useColonyStore(),
  d = store.data;
const machine = useMachineStore();
const app = useAppStore();
const touch = app.isMobile;
watch(
  () => !!machine.workshop,
  (active) => {
    if (active) window.miniMap?.hide();
    else if (!app.mapOpen) window.miniMap?.show();
  },
  { flush: 'sync' }
);
function toggle(event: Event) {
  if (machine.activeBlueprintId !== 'terr_a') return;
  const open = (event.currentTarget as HTMLDetailsElement).open;
  // A quick paint from the main console can change the frame between visits.
  if (open && !matches(current)) {
    current = fittedFrame(d, store.equipment);
    history.value = [];
  }
  machine.workshop = open ? { yaw: 0, pitch: 0.08, zoom: 1 } : null;
}
onBeforeUnmount(() => {
  machine.workshop = null;
  clearTimeout(feedbackTimer);
});
const defaults = factoryBody();
const sliders = { ...weathering, ...dimensions };
const benefits: Record<string, string> = {
  Seismic: 'Cheaper drilling and wider scans',
  Nursery: 'Faster bed priming',
  Orbital: 'Shorter cargo flights',
};
const milestones = computed(() => Object.entries(store.equipment.core).filter(([, goal]) => goal));
const labels = {
  shoulders: 'Shoulders',
  finish: 'Hull texture',
  visor: 'Visor',
  optics: 'Lens array',
  core: 'Chassis module',
  pack: 'Back module',
  left: 'Left arm',
  right: 'Right arm',
};
const status = ref('');
let feedbackTimer: ReturnType<typeof setTimeout>;
watch(status, (message) => {
  clearTimeout(feedbackTimer);
  if (message)
    feedbackTimer = setTimeout(() => {
      status.value = '';
    }, 5000);
});
const savedSection = ref<HTMLElement>();
function jump(section?: HTMLElement) {
  section?.focus({ preventScroll: true });
  section?.scrollIntoView({ block: 'start' });
}

// Keep one snapshot per committed change, not per drag event.
let current = fittedFrame(d, store.equipment);
const history = ref<Frame[]>([]);
function matches(frame: Frame) {
  return (Object.keys(frame) as (keyof Frame)[]).every((key) => d[key] === frame[key]);
}
function commit() {
  if (matches(current)) return;
  history.value.push(current);
  if (history.value.length > 25) history.value.shift();
  current = fittedFrame(d, store.equipment);
  status.value = '';
  store.save();
}
function undo() {
  const previous = history.value.pop();
  if (!previous) return;
  current = previous;
  Object.assign(d, previous);
  store.save();
  status.value = 'Last design change undone.';
}
function apply(frame: Frame) {
  Object.assign(d, frame);
  commit();
}
const favoriteKey = 'terraform-terr-a-favorites-v1';
type Favorite = { name: string; frame: Frame };
const name = ref('');
const nameInput = ref<HTMLInputElement>();
const favorites = ref<Favorite[]>([]);
const suggested = computed(() =>
  favoriteName(
    d.paint,
    favorites.value.map((item) => item.name)
  )
);
const duplicate = computed(() =>
  favorites.value.find((item) => item.name.toLowerCase() === name.value.trim().toLowerCase())
);
try {
  const saved = JSON.parse(localStorage.getItem(favoriteKey) ?? '[]');
  const allModules = equipment(Infinity, true, true, true);
  for (const entry of saved) {
    try {
      if (typeof entry?.name !== 'string' || !entry.name.trim()) continue;
      favorites.value.push({ name: entry.name, frame: readFrame(entry.frame, allModules) });
    } catch {
      status.value = 'Skipped a damaged favorite.';
    }
  }
} catch {
  status.value = 'Could not read saved favorites.';
}
function persist(next: Favorite[]) {
  try {
    localStorage.setItem(favoriteKey, JSON.stringify(next));
    favorites.value = next;
    return true;
  } catch {
    status.value = 'Could not save favorites. Check browser storage.';
    return false;
  }
}
function saveFavorite(quick: boolean) {
  const title = quick ? suggested.value : name.value.trim() || suggested.value;
  const existing = quick ? undefined : duplicate.value;
  if (existing && !window.confirm('Replace “' + existing.name + '” with the current design?'))
    return;
  const others = favorites.value.filter((item) => item !== existing);
  if (persist([{ name: title, frame: fittedFrame(d, store.equipment) }, ...others])) {
    status.value = 'Saved ' + title + ' to Favorites.';
    if (!quick) {
      nameInput.value?.blur();
      name.value = '';
      nextTick(() => jump(savedSection.value));
    }
  }
}
function loadFavorite(item: Favorite) {
  apply(fittedFrame(item.frame, store.equipment));
  status.value =
    'Loaded ' +
    item.name +
    '.' +
    (matches(item.frame) ? '' : ' Locked modules use standard parts.');
}
function removeFavorite(item: Favorite) {
  if (
    window.confirm('Remove “' + item.name + '” from Favorites?') &&
    persist(favorites.value.filter((f) => f.name !== item.name))
  ) {
    status.value = 'Removed ' + item.name + ' from Favorites.';
  }
}
</script>
<style scoped>
.parts {
  border-top: 1px solid #385568;
  margin-top: 10px;
  padding-top: 10px;
}
.module-effect {
  margin-top: 12px;
  border-left: 2px solid #82e2d4;
  padding-left: 9px;
  line-height: 1.45;
}
.milestones {
  display: grid;
  gap: 3px;
  margin-top: 12px;
}
.milestones strong {
  color: #82e2d4;
}
.favorites {
  border-top: 1px solid #385568;
  margin: 16px 0 12px;
}
h3 {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  font-size: 15px;
  margin: 12px 0 8px;
}
small {
  font-weight: 400;
  color: #adc4d4;
}
form,
.favorite {
  display: flex;
  gap: 6px;
  align-items: center;
}
.favorite {
  margin-top: 8px;
}
.favorite button,
form button {
  flex: none;
  min-width: 32px;
}
.favorite strong {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.swatches {
  display: grid;
  grid-template-columns: 12px 12px;
  border-radius: 4px;
  overflow: hidden;
}
.swatches i {
  height: 12px;
}
form input {
  min-width: 0;
  margin: 0;
  padding: 8px;
  color: white;
  background: #091620;
  border: 1px solid #527384;
  border-radius: 6px;
  cursor: text;
}
.quick {
  color: #ffdc94;
  font-weight: 600;
}
button:disabled {
  opacity: 0.55;
  cursor: default;
}
p {
  color: #bed2dc;
  font-size: 13px;
  margin: 6px 0;
}
select,
input {
  box-sizing: border-box;
}
.workshop {
  border: 1px solid #385568;
  border-radius: 8px;
  padding: 12px;
  margin-bottom: 8px;
}
.frames,
.palette {
  display: flex;
  gap: 8px;
  margin: 12px 0;
}
.palette label,
button {
  flex: 1;
}
.grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px 12px;
}
label {
  font-size: 13px;
  color: #bed2dc;
}

input,
select {
  display: block;
  width: 100%;
  accent-color: #82e2d4;
  margin-top: 4px;
  cursor: pointer;
}
input[type='color'] {
  background: none;
  border: 0;
  padding: 0;
}

select,
button {
  background: #173345;
  color: white;
  border: 1px solid #527384;
  border-radius: 6px;
  padding: 6px;
  cursor: pointer;
}
nav,
.measurement {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
}
nav button {
  flex: none;
  background: transparent;
  border: none;
  color: #82e2d4;
  padding: 5px 1px;
}
button:hover:enabled,
button[aria-pressed='true'] {
  border-color: #82e2d4;
  background: #205363;
}
button[aria-pressed='true'] {
  font-weight: 700;
}
button,
input,
select {
  scroll-margin-block: 44px 56px;
}
button:focus-visible,
input:focus-visible,
select:focus-visible,
summary:focus-visible {
  outline: 2px solid #82e2d4;
  outline-offset: 2px;
}
.equipped {
  display: block;
  color: #82e2d4;
}
h3 {
  scroll-margin-top: 44px;
}
.reset {
  flex: none;
  color: #82e2d4;
  padding: 3px;
  border: none;
  background: transparent;
  font-variant-numeric: tabular-nums;
}
.reset:disabled {
  opacity: 1;
}
input[type='range'] {
  margin: 0;
  min-height: 22px;
}
.measurement label {
  line-height: 1.1;
}
.dimension {
  align-self: end;
}
.feedback {
  margin: 0;
}
.feedback:not(:empty) {
  color: #e5fffa;
  background: #153b49;
  border-left: 3px solid #82e2d4;
  padding: 8px 12px;
  overflow-wrap: anywhere;
}
@media (pointer: coarse) {
  button,
  input,
  select {
    min-height: 40px;
  }
  .reset {
    min-height: 32px;
  }
  input[type='range'] {
    min-height: 30px;
  }
  form input {
    font-size: 16px;
  }
}
summary {
  cursor: pointer;
  color: #82e2d4;
  position: sticky;
  top: 0;
  background: #102033;
  padding: 8px 0;
  z-index: 1;
}
@media (max-width: 720px) {
  .frames,
  .palette {
    flex-wrap: wrap;
  }
}
@media (max-width: 500px) {
  .frames button {
    flex-direction: column;
    gap: 3px;
    min-height: 44px;
    min-width: max-content;
  }
  nav {
    flex-wrap: wrap;
  }
}
</style>

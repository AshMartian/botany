<template>
  <section class="workshop" @change="commit">
    <nav aria-label="Workshop tools">
      <button
        :disabled="savingFavorite || !!pending"
        class="quick"
        :title="'Save as ' + suggested"
        @click="saveFavorite(true)"
      >
        <WorldBuildIcon name="star" />
        Favorite
      </button>
      <button @click="jump(savedSection)">
        <WorldBuildIcon name="grid" />
        Favorites ({{ favorites.length }})
      </button>
      <button :disabled="!history.length || !!pending" @click="undo">
        <WorldBuildIcon name="undo" />
        Undo
      </button>
    </nav>
    <div class="views" aria-label="Camera views">
      <button @click="view(Math.PI)">Front</button>
      <button @click="view(Math.PI / 2)">Side</button>
      <button @click="view(0)">Back</button>
      <button aria-label="Zoom out" @click="zoom(0.14)">−</button>
      <button aria-label="Zoom in" @click="zoom(-0.14)">+</button>
    </div>
    <div class="palette">
      <label v-for="(label, key) in channels" :key="key"
        >{{ label }}<input type="color" :id="'terr-a-' + key" v-model="d[key]"
      /></label>
    </div>
    <div class="edges">
      <label for="terr-a-bevel">Edge rounding</label>
      <button
        class="reset"
        :disabled="d.bevel === defaults.bevel"
        @click="
          d.bevel = defaults.bevel;
          commit();
        "
        aria-label="Reset edge rounding"
      >
        {{ d.bevel }}% ↺
      </button>
      <button data-edit="surface" :aria-pressed="selected === 'surface'" @click="select('surface')">
        Finish
      </button>
      <div>
        <span>Sharp</span
        ><input id="terr-a-bevel" v-model.number="d.bevel" type="range" min="45" max="165" /><span
          >Rounded</span
        >
      </div>
    </div>
    <p class="hint">
      {{
        touch
          ? 'Drag to orbit · Tap a part to edit'
          : 'Drag to orbit · Scroll to zoom · Click a part to edit'
      }}
    </p>
    <div class="parts" role="group" aria-label="Body parts">
      <button
        v-for="part in partKeys"
        :key="part"
        :data-edit="part"
        :aria-pressed="selected === part"
        @click="select(part)"
      >
        <i
          class="mark"
          :style="{ '--swatch': d[partColor(part)] || d.paint }"
          :class="{ override: hasColor(part) }"
        ></i>
        {{ part === 'back' ? 'Back plate' : parts[part] }}
      </button>
    </div>
    <details
      class="area"
      v-for="group in groups"
      :key="group.id"
      v-show="selected === group.id"
      :data-part="group.id"
      :open="selected === group.id"
    >
      <summary @click.prevent="select(group.id)">
        <strong>{{ group.title }}</strong>
        <small
          >{{ d[group.choices[0]]
          }}<template v-if="group.part && d[mount(group.part)] !== 'None'">
            · {{ d[mount(group.part)] }}</template
          ></small
        >
      </summary>
      <div class="controls">
        <p v-if="group.id === 'hand'">
          Finger styles show on bare hands. Held tools take priority over arm modules.
        </p>
        <div class="grid">
          <label v-for="key in group.choices" :key="key">
            {{ labels[key] }}
            <select :id="'terr-a-' + key" v-model="d[key]">
              <option
                v-for="entry in options[key]"
                :key="entry.value"
                :value="entry.value"
                :disabled="!!entry.lock"
              >
                {{ entry.value }}{{ entry.lock ? ' · ' + entry.lock : '' }}
              </option>
            </select>
          </label>
        </div>
        <div class="grid">
          <div class="dimension" v-for="key in group.sliders" :key="key">
            <div class="measurement">
              <label :for="'terr-a-' + key">{{ measure(key)[0] }}</label>
              <button
                class="reset"
                :disabled="d[key] === defaults[key]"
                :aria-label="'Reset ' + measure(key)[0] + ' to ' + defaults[key] + '%'"
                :title="'Reset to ' + defaults[key] + '%'"
                @click="
                  d[key] = defaults[key];
                  commit();
                "
              >
                <WorldBuildIcon name="reset" />{{ d[key] }}%
              </button>
            </div>
            <input
              type="range"
              :min="measure(key)[1]"
              :max="measure(key)[2]"
              v-model.number="d[key]"
              :id="'terr-a-' + key"
              :aria-valuetext="d[key] + '%'"
            />
          </div>
        </div>
        <template v-if="group.part">
          <div class="paint">
            <label
              >Local hull
              <input
                type="color"
                :aria-label="group.title + ' paint'"
                :id="'terr-a-' + partColor(group.part)"
                :value="d[partColor(group.part)] || d.paint"
                @input="setPaint(group.part, $event)"
              />
            </label>
            <button
              :disabled="!hasColor(group.part)"
              @click="
                clearPaint(group.part);
                commit();
              "
            >
              Use palette
            </button>
          </div>
          <div class="swatches">
            <label
              v-for="tint in tintKeys"
              :key="tint"
              :class="{ custom: d[tintKey(group.part, tint)] }"
            >
              {{ localColors[tint] }}
              <input
                type="color"
                :id="'terr-a-' + tintKey(group.part, tint)"
                :aria-label="group.title + ' ' + localColors[tint]"
                :value="swatch(group.part, tint)"
                @input="setTint(group.part, tint, $event)"
              />
            </label>
          </div>
          <div class="mounts">
            <p>Tap to fit here or drag onto another part</p>
            <div class="tray">
              <button
                v-for="item in fittings"
                :key="item"
                :data-fit="item"
                :aria-pressed="item === d[mount(group.part)]"
                @pointerdown="startDrag($event, item)"
                @pointermove="drag($event)"
                @pointerup="drop($event, group.part)"
                @pointercancel="cancelDrag"
                @click="keyboardFit($event, group.part, item)"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="icons[item]" /></svg
                >{{ item }}
              </button>
            </div>
            <template v-if="d[mount(group.part)] !== 'None'">
              <label class="sizing">
                {{ d[mount(group.part)] }} size · {{ d[scaleKey(group.part)] }}%
                <input
                  type="range"
                  min="65"
                  max="135"
                  :id="'terr-a-' + scaleKey(group.part)"
                  v-model.number="d[scaleKey(group.part)]"
                />
              </label>
              <div class="grid">
                <label v-for="axis in travel(group.part)" :key="axis.key" class="sizing"
                  >{{ axis.label }} · {{ d[axis.key] }}%
                  <input
                    type="range"
                    min="-100"
                    max="100"
                    :id="'terr-a-' + axis.key"
                    v-model.number="d[axis.key]"
                  />
                </label>
              </div>
              <button
                class="center-fit"
                :disabled="!d[shiftKey(group.part)] && !d[slideKey(group.part)]"
                @click="centerFit(group.part)"
              >
                Center fitting
              </button>
            </template>
          </div>
        </template>
      </div>
    </details>
    <Teleport to="body" v-if="moving">
      <div class="ghost" :style="{ left: moving.x + 'px', top: moving.y + 'px' }">
        {{ moving.item }}
      </div>
    </Teleport>
    <p class="module-effect" role="note">
      Level {{ store.level }} · {{ store.progress.current }} / {{ store.progress.required }} XP ·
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
          @focus="revealFavorite"
          :placeholder="suggested"
          @change.stop
        />
        <button :disabled="savingFavorite || !!pending">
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
          :disabled="savingFavorite"
          @click="removeFavorite(item)"
        >
          <WorldBuildIcon name="remove" />
        </button>
      </div>
    </section>
    <Teleport defer to="#workshop-feedback">
      <p role="status" class="feedback">{{ pending || savingFavorite ? 'Saving…' : status }}</p>
    </Teleport>
  </section>
</template>
<script lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import { reactive, toRefs } from 'vue';
import type { Frame } from '@/models/common/character/Workshop';

// A view can be reopened before its last save finishes. Share only unsettled
// edits on this colony, including their rollback baseline and field revisions.
function createDraft(preview: Frame) {
  return reactive({
    preview,
    current: { ...preview },
    history: [] as Frame[],
    pending: 0,
    status: '',
    revision: 0,
    latest: new Map<keyof Frame, number>(),
  });
}
const pendingDrafts = new WeakMap<object, ReturnType<typeof createDraft>>();
</script>
<script setup lang="ts">
import {
  contours,
  parts,
  partKeys,
  partColor,
  colorKeys,
  localColors,
  tintKey,
  tintKeys,
  shiftKey,
  slideKey,
  type Tint,
  scaleKey,
  mount,
  fittings,
  shapeChoices,
  type Fitting,
  type Part,
  type ShapeKey,
  type Contour,
} from '@/models/common/character/BodyParts';
import { pickPart } from '@/models/common/character/PartPicker';
import WorldBuildIcon from './WorldBuildIcon.vue';
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useMachineStore } from '@/stores/machineStore';
import { useTerraUiStore } from '@/stores/terraUiStore';
import { useAppStore } from '@/stores/appStore';
import {
  channels,
  dimensions,
  weathering,
  factoryBody,
  fittedFrame,
  favoriteName,
} from '@/models/common/character/Workshop';
import { useColonyStore } from '@/stores/colonyStore';
import { workshopFavorites, normalizedName, type Favorite } from '@/services/WorkshopFavorites';
import { socialState, savePersonalAppearance } from '@/services/shared/SocialClient';
import { sharedActive } from '@/services/shared/WorldScope';
const store = useColonyStore();
const draft =
  pendingDrafts.get(store.$state) ??
  createDraft(
    fittedFrame(
      { ...(socialState.appearance ?? store.data), core: store.data.core },
      store.equipment
    )
  );
const { pending, history } = toRefs(draft);
const { state: saved, persist } = workshopFavorites();
const status = computed({
  get: () => saved.feedback || draft.status,
  set: (value: string) => {
    saved.feedback = '';
    draft.status = value;
  },
});
const d = draft.preview;
store.preview = d;
const machine = useMachineStore();
const terra = useTerraUiStore();
if (machine.workshop && terra.workshopCamera) Object.assign(machine.workshop, terra.workshopCamera);
watch(
  () => machine.workshop,
  (camera) => terra.rememberWorkshop(camera),
  { deep: true, flush: 'sync', immediate: true }
);
const app = useAppStore();
const touch = app.isMobile;
watch(
  () => !!machine.workshop,
  (active) => {
    if (active) window.miniMap?.hide();
    else if (!app.mapOpen) window.miniMap?.show();
  },
  { flush: 'sync', immediate: true }
);
onBeforeUnmount(() => {
  if (store.preview === d) store.preview = null;
  if (!app.mapOpen) window.miniMap?.show();
  clearTimeout(feedbackTimer);
});
const defaults = factoryBody();

const benefits: Record<string, string> = {
  Seismic: 'Cheaper drilling and wider scans',
  Nursery: 'Faster bed priming',
  Orbital: 'Shorter cargo flights',
};
const milestones = computed(() => Object.entries(store.equipment.core).filter(([, goal]) => goal));
const labels = {
  shoulders: 'Shoulder shell',
  finish: 'Hull texture',
  visor: 'Visor',
  optics: 'Lens array',
  core: 'Chassis module',
  pack: 'Back module',
  left: 'Left arm',
  right: 'Right arm',
  aerial: 'Antenna',
  helmet: 'Housing',
  temples: 'Side panels',
  torso: 'Breastplate',
  spine: 'Abdomen',
  basin: 'Hip guard',
  dorsal: 'Spine cover',
  sleeve: 'Sleeve',
  gauntlet: 'Bracer',
  quad: 'Thigh guard',
  greave: 'Greave',
  shoe: 'Sole',
  fingers: 'Fingers',
};
type Choice = keyof typeof labels;
type Slider = Contour | keyof typeof dimensions | keyof typeof weathering;
type Section = Part | 'surface';
interface Group {
  id: Section;
  part?: Part;
  title: string;
  choices: Choice[];
  sliders: Slider[];
}
const area = (part: Part, choices: Choice[], sliders: Slider[] = []): Group => ({
  id: part,
  part,
  title: parts[part],
  choices,
  sliders,
});
const groups: Group[] = [
  {
    id: 'surface',
    title: 'Finish & fabrication',
    choices: ['finish'],
    sliders: ['dust', 'wear', 'metal', 'polish', 'plating', 'brightness'],
  },
  area(
    'head',
    ['helmet', 'visor', 'optics', 'temples', 'aerial'],
    ['head', 'crown', 'jaw', 'neck', 'sight', 'eyeGap', 'aerialHeight']
  ),
  area('chest', ['torso', 'core'], ['width', 'depth', 'taper', 'breast']),
  area('back', ['dorsal', 'pack'], ['backDepth']),
  area('waist', ['spine'], ['waistWidth']),
  area('pelvis', ['basin'], ['hips', 'hipRise', 'hipDepth']),
  area('shoulder', ['shoulders'], ['shoulderWidth', 'span', 'capRoll']),
  area('arm', ['sleeve'], ['arms']),
  area('forearm', ['gauntlet'], ['cuff', 'elbow']),
  area('hand', ['fingers', 'left', 'right']),
  area('thigh', ['quad'], ['legs', 'thighTaper']),
  area('shin', ['greave'], ['calf', 'ankle', 'knee']),
  area('foot', ['shoe'], ['boots', 'toe']),
];
function measure(key: Slider): readonly [string, number, number] {
  if (key in contours) return contours[key as Contour];
  if (key in dimensions) return [dimensions[key as keyof typeof dimensions], 80, 130];
  return [weathering[key as keyof typeof weathering], 0, 100];
}
const options = computed(() => {
  const allowed = store.equipment;
  return Object.fromEntries(
    (Object.keys(labels) as Choice[]).map((key) => [
      key,
      key in shapeChoices
        ? shapeChoices[key as ShapeKey].map((value) => ({ value, lock: '' }))
        : Object.entries(allowed[key as keyof typeof allowed]).map(([value, lock]) => ({
            value,
            lock,
          })),
    ])
  ) as Record<Choice, { value: string; lock: string }[]>;
});
function view(yaw: number) {
  if (machine.workshop) Object.assign(machine.workshop, { yaw, pitch: 0.09 });
}
function zoom(delta: number) {
  if (machine.workshop)
    machine.workshop.zoom = Math.max(0.55, Math.min(2, machine.workshop.zoom + delta));
}
const selected = computed<Section | null>({
  get: () => terra.workshopPart,
  set: (value) => {
    terra.workshopPart = value;
  },
});
function reveal(id: Section) {
  selected.value = id;
  nextTick(() =>
    document
      .querySelector<HTMLElement>('.workshop [data-part="' + id + '"]')
      ?.scrollIntoView({ block: 'nearest' })
  );
}
function select(id: Section) {
  if (id === selected.value) selected.value = null;
  else reveal(id);
}
function hasColor(part: Part) {
  return colorKeys(part).some((k) => d[k]);
}
function clearPaint(part: Part) {
  for (const key of colorKeys(part)) d[key] = '';
}
function swatch(part: Part, tint: Tint) {
  const fallback =
    tint === 'fitting' ? d.titanium : (tint === 'trim' && d[partColor(part)]) || d[tint];
  return d[tintKey(part, tint)] || fallback;
}
function setTint(part: Part, tint: Tint, event: Event) {
  d[tintKey(part, tint)] = (event.target as HTMLInputElement).value;
}
function travel(part: Part) {
  const arms = ['arm', 'forearm', 'shoulder', 'hand'].includes(part);
  const front = ['back', 'chest', 'waist', 'pelvis'].includes(part);
  return [
    { label: front ? 'Left / right' : 'Back / front', key: shiftKey(part) },
    {
      label: arms ? 'In / out' : part === 'head' ? 'Left / right' : 'Down / up',
      key: slideKey(part),
    },
  ];
}
function centerFit(part: Part) {
  d[shiftKey(part)] = d[slideKey(part)] = 0;
  commit();
}
function setPaint(part: Part, event: Event) {
  d[partColor(part)] = (event.target as HTMLInputElement).value;
}
const icons: Record<Fitting, string> = {
  Loop: 'M5 19V9a7 7 0 1 1 14 0v10M2 19h6m8 0h6M5 12h14',
  Manifold: 'M3 19V8a4 4 0 0 1 8 0v11M13 19V8a4 4 0 0 1 8 0v11M2 15h20',
  None: 'M5 5L19 19M19 5L5 19',
  Tube: 'M4 19V9a8 7 0 0 1 16 0v10h-4V9a4 3 0 1 0-8 0v10zM3 15h6m6 0h6',
  Spike: 'M4 20h16v-4H4zM7 16L12 3l5 13',
  Lamp: 'M7 16l-2-4a7 7 0 1 1 14 0l-2 4zM8 20h8M12 7v4M10 9h4',
  Pipe: 'M4 20V8l4-4h3v4H9l-1 2v10zM16 4h4v16h-4zM3 15h6m6 0h6',
  Rail: 'M3 19h6m6 0h6M5 19V5h14v14M8 19V8h8v11',
  Vent: 'M4 4h16v16H4zM8 8h8M8 12h8M8 16h8',
  Armor: 'M12 3l8 3v8l-8 7-8-7V6zM8 9l4-2 4 2',
};
const moving = ref<{ item: Fitting; x: number; y: number }>();
let origin: { item: Fitting; pointer: number; x: number; y: number } | undefined;
function startDrag(e: PointerEvent, item: Fitting) {
  if (e.button !== 0 || origin) return;
  captureControlPointer(e);
  origin = { item, x: e.clientX, y: e.clientY, pointer: e.pointerId };
}
function drag(e: PointerEvent) {
  if (!origin || origin.pointer !== e.pointerId) return;
  if (moving.value || Math.hypot(origin.x - e.clientX, origin.y - e.clientY) > 6)
    moving.value = { item: origin.item, x: e.clientX, y: e.clientY };
}
function cancelDrag() {
  moving.value = undefined;
  origin = undefined;
}
function fit(part: Part, item: Fitting) {
  d[mount(part)] = item;
  commit();
  if (selected.value !== part) reveal(part);
  status.value = parts[part] + ' · ' + (item === 'None' ? 'Attachment removed' : item + ' fitted');
}
function keyboardFit(e: MouseEvent, part: Part, item: Fitting) {
  if (e.detail === 0) fit(part, item);
}
function drop(e: PointerEvent, part: Part) {
  if (!origin || origin.pointer !== e.pointerId) return;
  const target = document.elementFromPoint(e.clientX, e.clientY);
  const id = target?.closest<HTMLElement>('[data-part]')?.dataset.part;
  const slot = !moving.value
    ? part
    : id && id in parts
      ? (id as Part)
      : target?.closest('[role="dialog"]')
        ? undefined
        : pickPart(window.scene, e.clientX, e.clientY);
  if (slot) fit(slot, origin.item);
  else status.value = 'Drop on Terr-A or a body part in the list.';
  cancelDrag();
}
watch(
  () => !!machine.workshop,
  (active, _, cleanup) => {
    if (!active) return;
    const controller = new AbortController();
    const options = { signal: controller.signal, capture: true };
    let tap: PointerEvent | undefined;
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (
          e.button === 0 &&
          (e.target as Element).closest('#canvas,#level') &&
          !(e.target as Element).closest('[role="dialog"],button,input,select')
        )
          tap = e;
      },
      options
    );
    window.addEventListener(
      'pointermove',
      (e) => {
        if (
          tap?.pointerId === e.pointerId &&
          Math.hypot(e.clientX - tap.clientX, e.clientY - tap.clientY) > 5
        )
          tap = undefined;
      },
      options
    );
    window.addEventListener(
      'pointerup',
      (e) => {
        if (tap?.pointerId !== e.pointerId) return;
        tap = undefined;
        const part = pickPart(window.scene, e.clientX, e.clientY);
        if (part) reveal(part);
      },
      options
    );
    window.addEventListener(
      'pointercancel',
      () => {
        tap = undefined;
      },
      options
    );
    cleanup(() => {
      controller.abort();
      cancelDrag();
    });
  },
  { immediate: true }
);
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
  section?.scrollIntoView?.({ block: 'start' });
}

// Keep one snapshot per committed change, not per drag event.
function matches(frame: Frame) {
  return (Object.keys(frame) as (keyof Frame)[]).every((key) => d[key] === frame[key]);
}
function commit() {
  if (matches(draft.current)) return;
  const before = draft.current;
  draft.current = fittedFrame(d, store.equipment);
  status.value = '';
  void saveFrame(before, draft.current);
}
function undo() {
  const previous = history.value.at(-1);
  if (!previous || pending.value) return;
  const before = draft.current;
  draft.current = { ...previous };
  Object.assign(d, draft.current);
  void saveFrame(before, draft.current, true);
}
async function saveFrame(before: Frame, next: Frame, undo = false) {
  const changed = (Object.keys(next) as (keyof Frame)[]).filter((key) => before[key] !== next[key]);
  const request = ++draft.revision;
  for (const key of changed) draft.latest.set(key, request);
  let confirmed: Frame | undefined;
  pendingDrafts.set(store.$state, draft);
  pending.value++;
  const ok = sharedActive()
    ? await (async () => {
        try {
          const prior = fittedFrame(
            { ...(socialState.appearance ?? store.data), core: store.data.core },
            store.equipment
          );
          // Functional chassis modules retain the existing colony-wide effect.
          // Cosmetic fabrication is personal; do not silently turn a perk into paint.
          if (
            changed.includes('core') &&
            !(await store.edit((data) => {
              prior.core = data.core;
              data.core = next.core;
            }))
          )
            return false;
          const changes = Object.fromEntries(
            changed.filter((key) => key !== 'core').map((key) => [key, next[key]])
          );
          if (!Object.keys(changes).length) {
            confirmed = prior;
            return true;
          }
          const before = await savePersonalAppearance(
            changes,
            fittedFrame(store.data, store.equipment)
          );
          confirmed = fittedFrame({ ...before, core: prior.core }, store.equipment);
          return true;
        } catch {
          return false;
        }
      })()
    : await store.edit((data) => {
        // Queue order matters. A preceding preview might never have been committed.
        confirmed = fittedFrame(data, store.equipment);
        for (const key of changed) Reflect.set(data, key, next[key]);
      });
  pending.value--;
  if (!pending.value) pendingDrafts.delete(store.$state);
  if (ok && confirmed) {
    if (undo) history.value.pop();
    else {
      history.value.push(confirmed);
      if (history.value.length > 25) history.value.shift();
    }
    if (undo && draft.revision === request) status.value = 'Last design change undone.';
    return;
  }
  for (const key of changed)
    if (draft.latest.get(key) === request && d[key] === next[key]) {
      Reflect.set(
        d,
        key,
        (key === 'core' ? store.data : (socialState.appearance ?? store.data))[key]
      );
      Reflect.set(
        draft.current,
        key,
        (key === 'core' ? store.data : (socialState.appearance ?? store.data))[key]
      );
    }
  if (draft.revision === request)
    status.value = sharedActive()
      ? 'Could not confirm design. Try again.'
      : 'Design not saved. Try again.';
}
function apply(frame: Frame) {
  Object.assign(d, frame);
  commit();
}
const { rows: favorites, saving: savingFavorite } = toRefs(saved);
const name = computed({
  get: () => saved.name,
  set: (value: string) => {
    saved.name = value;
    saved.inputRevision++;
  },
});
const nameInput = ref<HTMLInputElement>();
const suggested = computed(() =>
  favoriteName(
    d.paint,
    favorites.value.map((item) => item.name.trim())
  )
);
const duplicate = computed(() =>
  favorites.value.find((item) => normalizedName(item.name) === normalizedName(name.value))
);
function revealFavorite() {
  nameInput.value?.form?.scrollIntoView?.({ block: 'nearest' });
}
watch(
  savingFavorite,
  () => {
    if (document.activeElement === nameInput.value || name.value) revealFavorite();
  },
  { flush: 'post' }
);
async function saveFavorite(quick: boolean) {
  if (savingFavorite.value || pending.value) return;
  const title = quick ? '' : name.value.trim();
  const existing = title ? duplicate.value : undefined;
  if (existing && !window.confirm('Replace “' + existing.name + '” with the current design?'))
    return;
  if (await persist(title, fittedFrame(d, store.equipment), existing, quick)) {
    if (!nameInput.value) return;
    nameInput.value.blur();
    await nextTick();
    if (savedSection.value) jump(savedSection.value);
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
async function removeFavorite(item: Favorite) {
  if (savingFavorite.value) return;
  if (window.confirm('Remove “' + item.name + '” from Favorites?'))
    await persist(item.name.trim(), undefined, item);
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
.favorites h3 {
  scroll-margin-top: 78px;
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
  nav button.quick,
  nav button:nth-child(2),
  .favorites input,
  .favorites button {
    min-height: 44px;
    min-width: 44px;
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
  .palette {
    flex-wrap: wrap;
  }
}
@media (max-width: 500px) {
  nav {
    flex-wrap: wrap;
  }
}
.views,
.paint,
.paint label,
.area summary,
.tray {
  display: flex;
  align-items: center;
  gap: 6px;
}
.views button {
  padding: 5px;
  flex: 2;
}
.views button[aria-label] {
  flex: 1;
  font-size: 16px;
  line-height: 18px;
}
.palette {
  margin: 10px 0 4px;
}
.palette input,
.paint input {
  height: 25px;
}
.hint {
  margin-bottom: 10px;
}
.area {
  border-top: 1px solid #2d485a;
}
.area[open] {
  background: #10283a;
  border-radius: 8px;
  border: 1px solid #406475;
  margin: 5px 0;
}
.area {
  scroll-margin-block: 42px;
}
.area summary {
  position: relative;
  list-style: none;
  gap: 10px;
  padding: 10px 9px;
  background: none;
  color: #ddebf0;
  z-index: 0;
}
.area summary::-webkit-details-marker {
  display: none;
}
.area summary:hover {
  background: #23536955;
}
.area summary::after {
  content: '+';
  color: #82e2d4;
  font-weight: 600;
  font-size: 17px;
  line-height: 1;
}
.area[open] summary::after {
  content: '−';
}
.area[open] summary strong {
  color: #8fefdf;
}
.area summary small {
  margin-left: auto;
  text-align: right;
}
.mark {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--swatch);
  box-shadow: 0 0 0 1px #ffffff3b;
}
.mark.override {
  box-shadow:
    0 0 0 2px #102033,
    0 0 0 3px #9adcd6;
}
.controls {
  padding: 0 10px 12px;
}
.controls .grid + .grid {
  margin-top: 10px;
}
.grid:empty {
  display: none;
}
.paint {
  justify-content: space-between;
  margin: 10px 0 3px;
  border-top: 1px solid #355466;
  padding-top: 9px;
}
.paint button {
  flex: none;
  padding: 4px 7px;
  font-size: 12px;
}
.paint input {
  width: 54px;
  margin: 0;
}
.tray {
  gap: 4px;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
}
.swatches,
.palette {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px 10px;
}
.swatches {
  margin: 8px 0 12px;
}
.swatches input {
  height: 28px;
}
.swatches .custom {
  color: #8fefdf;
}
.center-fit {
  margin-top: 5px;
  font-size: 12px;
}
.tray button {
  overflow-wrap: anywhere;
  display: grid;
  place-items: center;
  gap: 4px;
  min-width: 0;
  padding: 7px 0 4px;
  font: 500 11px/1.2 system-ui;
  touch-action: none;
  cursor: grab;
  user-select: none;
}
.tray svg {
  width: 19px;
  height: 19px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
  color: #93ece1;
}
.tray button[aria-pressed='true'] {
  background: #236164;
  border-color: #82e2d4;
}
.sizing {
  display: block;
  margin-top: 9px;
}
.ghost {
  position: fixed;
  pointer-events: none;
  transform: translate(-50%, -145%);
  z-index: 100000;
  border-radius: 8px;
  background: #82e2d4;
  color: #122538;
  padding: 6px 12px;
  font: 600 13px system-ui;
}
@media (max-width: 950px) and (orientation: landscape), (max-width: 400px) {
  .tray {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .grid {
    grid-template-columns: 1fr;
  }
  .measurement button {
    min-height: 24px;
  }
  .views {
    gap: 3px;
  }
  .views button {
    padding: 4px;
  }
  .area summary {
    gap: 6px;
  }
}
@media (max-height: 560px), (max-width: 640px) {
  .area {
    scroll-margin-block: 0;
  }
}
@media (min-width: 1000px) and (min-height: 700px) {
  nav {
    position: sticky;
    top: 0;
    z-index: 1;
    background: #102033;
    padding: 3px 0;
    border-bottom: 1px solid #355466;
  }
  .area,
  h3,
  button,
  input,
  select {
    scroll-margin-top: 46px;
  }
}
.edges {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 2px 8px;
  margin-top: 10px;
}
.edges > button:last-of-type {
  grid-column: 3;
  grid-row: 1/3;
  align-self: stretch;
}
.edges > div {
  display: flex;
  grid-column: 1/3;
  align-items: center;
  gap: 8px;
  color: #a0bbcc;
  font-size: 12px;
}
.edges input {
  min-width: 44px;
  width: 100%;
}
.edges label {
  font-size: 14px;
  font-weight: 600;
  color: #e0f3ff;
}
.edges .reset {
  justify-self: end;
}
.parts {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 5px;
}
.parts button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 4px 1px;
  min-height: 36px;
  font-size: 12px;
}
.parts .mark {
  width: 9px;
  height: 9px;
  flex: none;
}
@media (max-width: 1030px) {
  .parts {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .parts button {
    min-height: 40px;
  }
}
nav button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 34px;
  padding-inline: 4px;
}
.palette input {
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: none;
  overflow: hidden;
}
.palette input::-webkit-color-swatch-wrapper {
  padding: 0;
}
.palette input::-webkit-color-swatch {
  border: 1px solid #ffffff40;
  border-radius: 5px;
}
.palette label {
  font-weight: 500;
  font-size: 12px;
}
@media (min-width: 1100px) {
  .palette {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
  .palette input {
    height: 32px;
  }
}
</style>

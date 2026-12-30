<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PlantLimits from './PlantLimits.vue';
import { kindOf, plantKinds, originKinds, validFlower } from '@/models/biology/FlowerGenes';
import { parts, defaultLight } from '@/models/biology/PlantArt';
import { indexPlants, type Species, progress } from '@/models/biology/Botany';
import { newBiosphere } from '@/models/biology/Biosphere';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import SpeciesGrid from './SpeciesGrid.vue';

const props = defineProps<{ id: string }>();
const emit = defineEmits<{ close: [] }>();
const store = useProductionStore(),
  pack = useInventoryStore();
const dialog = ref<HTMLDialogElement>(),
  detail = ref<HTMLElement>();
const filter = ref('all'),
  query = ref(''),
  page = ref(0),
  key = ref(''),
  night = ref(false);
const pending = ref(false),
  draft = ref(''),
  message = ref('');
const bio = computed(() => store.data.biology);
const catalogue = computed(() => {
  const b = bio.value ?? newBiosphere();
  // Include imported packets and standing plants even before the next save.
  const copy = { ...b, botany: { xp: 0, seconds: 0, species: { ...b.botany?.species } } };
  indexPlants(
    copy,
    pack.items.filter((item) => validFlower(item.flower))
  );
  return copy.botany.species;
});
const all = computed(() => Object.values(catalogue.value).reverse());
const categories = computed(() =>
  ['all', ...plantKinds, 'pioneer'].map((id) => ({
    id,
    count: all.value.filter(
      (e) => id === 'all' || (e.genes.pioneer ? 'pioneer' : kindOf(e.genes)) === id
    ).length,
  }))
);
const matches = computed(() =>
  all.value.filter(
    (e) =>
      (filter.value === 'all' ||
        (e.genes.pioneer ? 'pioneer' : kindOf(e.genes)) === filter.value) &&
      [e.genes.name, e.original, e.genes.pioneer, ...originKinds(e.genes)]
        .join(' ')
        .toLowerCase()
        .includes(query.value.trim().toLowerCase())
  )
);
const pages = computed(() => Math.max(1, Math.ceil(matches.value.length / 6)));
watch(pages, (n) => {
  page.value = Math.min(page.value, n - 1);
});
const visible = computed(() => matches.value.slice(page.value * 6, page.value * 6 + 6));
const active = computed(
  () => visible.value.find((e) => e.genes.key === key.value) ?? visible.value[0]
);
const children = computed(() =>
  all.value.filter((e) => e.parents.includes(active.value?.genes.key))
);
const source = {
  wild: 'Wild discovery',
  lab: 'Lab creation',
  offspring: 'Natural offspring',
  saved: 'Recovered variety',
};
const canName = computed(() => active.value?.source === 'lab' && (bio.value?.research ?? 0) >= 18);
watch(
  [filter, query],
  () => {
    page.value = 0;
    key.value = '';
  },
  { flush: 'sync' }
);
watch(
  () => active.value?.genes.key,
  () => {
    const e = active.value;
    draft.value = e && e.genes.name !== e.original ? e.genes.name : '';
    message.value = '';
    if (detail.value) detail.value.scrollTop = 0;
  },
  { immediate: true }
);
function jump(e: Species) {
  const id = e.genes.key;
  filter.value = 'all';
  query.value = '';
  // Set the destination after clearing the filters.
  const i = all.value.findIndex((v) => v.genes.key === id);
  page.value = Math.floor(i / 6);
  key.value = id;
}
async function rename() {
  if (!active.value || pending.value || !canName.value) return;
  const current = active.value.genes.key;
  pending.value = true;
  try {
    await store.renameSpecies(props.id, current, draft.value);
    if (active.value?.genes.key === current) message.value = store.message;
  } finally {
    pending.value = false;
  }
}
onMounted(() => {
  const el = dialog.value;
  if (el?.showModal) el.showModal();
  else el?.setAttribute('open', '');
});
</script>
<template>
  <Teleport to="body">
    <dialog
      ref="dialog"
      aria-labelledby="botanical-title"
      class="atlas"
      @cancel.prevent="emit('close')"
      @keydown.stop
      @keyup.stop
      @pointerdown.stop
      @wheel.stop
      @click.self="emit('close')"
    >
      <div class="sheet">
        <header>
          <div>
            <span class="eyebrow">BIOLOGY &nbsp; / &nbsp; LEVEL {{ progress(bio).level }}</span>
            <h2 id="botanical-title">Botanical encyclopedia</h2>
          </div>
          <div class="header-tools">
            <button
              type="button"
              :aria-pressed="night"
              @click="night = !night"
              aria-label="Night lighting"
            >
              <svg viewBox="0 0 24 24"><path d="M20 15.8A9 9 0 0 1 8.2 4 9 9 0 1 0 20 15.8Z" /></svg
              >{{ night ? 'Night' : 'Day' }}
            </button>
            <button
              type="button"
              class="close"
              aria-label="Close encyclopedia"
              @click="emit('close')"
            >
              <svg viewBox="0 0 24 24"><path d="M6 6l12 12M6 18 18 6" /></svg>
            </button>
          </div>
        </header>
        <div class="toolbar">
          <nav aria-label="Plant types">
            <button
              type="button"
              v-for="c in categories"
              :key="c.id"
              :aria-pressed="filter === c.id"
              @click="filter = c.id"
            >
              {{ c.id === 'all' ? 'All' : c.id === 'mushroom' ? 'Fungi' : c.id + 's' }}
              <span>{{ c.count }}</span>
            </button>
          </nav>
          <label class="search"
            ><svg viewBox="0 0 24 24">
              <circle cx="10" cy="10" r="6.5" />
              <path d="m15 15 6 6" /></svg
            ><input
              v-model="query"
              type="search"
              placeholder="Find a species"
              aria-label="Find a species"
          /></label>
        </div>
        <div class="body">
          <section class="collection">
            <SpeciesGrid
              v-if="active"
              :items="visible"
              :selected="active.genes.key"
              :night="night"
              @select="key = $event"
            />
            <div v-else class="empty">
              {{
                all.length
                  ? 'No matching species. Try a different type or name.'
                  : 'Grow a forest or collect your first seed to discover a species.'
              }}
            </div>
            <footer>
              <span>{{ matches.length }} species · Drag to rotate</span>
              <div>
                <button type="button" aria-label="Previous page" :disabled="!page" @click="page--">
                  ‹
                </button>
                {{ page + 1 }} / {{ pages
                }}<button
                  type="button"
                  aria-label="Next page"
                  :disabled="page + 1 >= pages"
                  @click="page++"
                >
                  ›
                </button>
              </div>
            </footer>
          </section>
          <aside v-if="active" ref="detail" aria-label="Selected species">
            <span class="eyebrow"
              >{{ source[active.source] }} · Gen {{ active.genes.generation }}</span
            >
            <h3>{{ active.genes.name }}</h3>
            <p>{{ active.genes.pioneer ?? originKinds(active.genes).join(' × ') }}</p>
            <form v-if="canName" @submit.prevent="rename">
              <label
                >Species name<input
                  aria-label="Rename species"
                  maxlength="48"
                  v-model="draft"
                  :placeholder="active.original"
                  :disabled="pending"
              /></label>
              <div class="row">
                <button
                  type="button"
                  :disabled="pending"
                  @click="
                    draft = '';
                    rename();
                  "
                >
                  Use default</button
                ><button
                  class="save"
                  type="submit"
                  :disabled="pending || (draft.trim() || active.original) === active.genes.name"
                >
                  Save name
                </button>
              </div>
              <p v-if="message" role="status">{{ message }}</p>
            </form>
            <PlantLimits :genes="active.genes" />
            <dl>
              <div>
                <dt>Size</dt>
                <dd>{{ active.genes.size.toFixed(2) }}×</dd>
              </div>
              <div>
                <dt>
                  {{
                    { tree: 'Foliage', flower: 'Petals', mushroom: 'Lobes', vine: 'Leaves' }[
                      kindOf(active.genes)
                    ]
                  }}
                </dt>
                <dd>{{ active.genes.petals }}</dd>
              </div>
              <div>
                <dt>Curl</dt>
                <dd>{{ Math.round(active.genes.curl * 100) }}%</dd>
              </div>
            </dl>
            <template v-for="part in parts" :key="part"
              ><div v-if="active.genes.art?.[part]" class="paint">
                {{ part
                }}<i
                  :style="{
                    background:
                      'linear-gradient(90deg,' +
                      active.genes.art[part]?.start +
                      ',' +
                      active.genes.art[part]?.mid +
                      ' ' +
                      active.genes.art[part]?.pivot +
                      '%,' +
                      active.genes.art[part]?.end +
                      ')',
                  }"
                />{{ active.genes.art[part]?.pattern }}
              </div></template
            >
            <p
              v-if="active.genes.art?.glow"
              :style="{ color: active.genes.art.glow.color || defaultLight }"
            >
              ✦ {{ active.genes.art.glow.target }} · {{ active.genes.art.glow.pattern }}
            </p>
            <h4>Genetic lineage</h4>
            <p v-if="!active.parents.length">
              {{ active.source === 'wild' ? 'Wild founder' : 'No recorded parents' }}
            </p>
            <button
              class="relative"
              type="button"
              v-for="(id, i) in active.parents"
              :key="i"
              @click="jump(catalogue[id])"
            >
              <span>{{ active.parents.length === 1 ? 'Parent' : i ? 'B' : 'A' }}</span
              >{{ catalogue[id].genes.name }} <b>›</b>
            </button>
            <h4 v-if="children.length">Descendants · {{ children.length }}</h4>
            <button
              class="relative"
              type="button"
              v-for="e in children"
              :key="e.genes.key"
              @click="jump(e)"
            >
              <span>G{{ e.genes.generation }}</span
              >{{ e.genes.name }} <b>›</b>
            </button>
          </aside>
        </div>
      </div>
    </dialog>
  </Teleport>
</template>
<style scoped>
.atlas {
  padding: 0;
  width: min(1090px, 96vw);
  max-width: 96vw;
  max-height: 94dvh;
  overflow: auto;
  overscroll-behavior: contain;
  border: 1px solid #3f6259;
  border-radius: 19px;
  background: #0b1c1e;
  color: #eef7e9;
  font:
    14px/1.4 system-ui,
    sans-serif;
  box-shadow: 0 25px 100px #0009;
  scrollbar-color: #41675f transparent;
  color-scheme: dark;
}
.atlas::backdrop {
  background: #031315bf;
  backdrop-filter: blur(7px);
}
.atlas * {
  box-sizing: border-box;
}
.sheet {
  padding: 22px 24px 14px;
}
header,
.toolbar,
nav,
.header-tools,
.row,
footer,
footer div,
.search,
button,
.paint {
  display: flex;
  align-items: center;
  gap: 9px;
}
header,
.toolbar,
footer,
.row {
  justify-content: space-between;
}
h2,
h3,
h4,
p,
dl,
dd {
  margin: 0;
}
h2 {
  font-size: clamp(21px, 3vw, 29px);
  font-weight: 560;
  letter-spacing: -0.9px;
}
.eyebrow,
h4 {
  font-size: 11px;
  letter-spacing: 1.6px;
  color: #94e6c3;
  font-weight: 650;
  text-transform: uppercase;
}
button,
input {
  border: 1px solid #33534e;
  font: inherit;
  border-radius: 8px;
  background: #142b2b;
  color: inherit;
  min-height: 36px;
  padding: 7px 11px;
  min-width: 0;
}
button {
  cursor: pointer;
  justify-content: center;
}
button:hover,
button[aria-pressed='true'] {
  color: #affbd3;
  background: #224c40;
  border-color: #5fb68e;
}
button:disabled {
  opacity: 0.47;
  cursor: default;
}
svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
}
button.close {
  padding: 8px;
}
.toolbar {
  margin: 15px 0;
}
nav {
  flex-wrap: wrap;
  gap: 5px;
}
nav button {
  text-transform: capitalize;
  border-color: transparent;
  background: none;
  font-size: 13px;
}
nav span {
  color: #92b4aa;
  font-size: 11px;
}
.search {
  border: 1px solid #33534e;
  border-radius: 8px;
  padding-left: 11px;
  color: #a6beb5;
  background: #102525;
  width: 26%;
}
.search input {
  background: none;
  border: 0;
  width: 100%;
  padding-left: 0;
}
.body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(272px, 29%);
  gap: 18px;
}
.empty {
  padding: 56px 12px;
  text-align: center;
  color: #abc6bd;
}
.collection {
  min-width: 0;
}
aside {
  border-left: 1px solid #294440;
  padding: 9px 10px 14px 20px;
  max-height: calc(clamp(168px, 28vh, 257px) * 2 + 50px);
  overflow: auto;
  scrollbar-color: #41675f transparent;
  overflow-wrap: anywhere;
}
h3 {
  font-size: 22px;
  line-height: 1.18;
  margin: 7px 0;
  font-weight: 580;
}
p {
  color: #afc8bf;
  margin: 6px 0;
}
form {
  margin: 16px 0;
  font-size: 12px;
}
form input {
  display: block;
  width: 100%;
  margin: 6px 0;
  background: #081717;
  font-size: 14px;
}
.save {
  background: #9feac2;
  color: #0a271f;
  font-weight: 700;
}
dl {
  display: flex;
  gap: 8px;
  margin: 15px 0;
}
dl div {
  flex: 1;
  border-block: 1px solid #2a4941;
  padding: 9px 3px;
}
dt,
.paint,
footer {
  font-size: 12px;
  color: #9dbdb2;
}
dd {
  font: 17px monospace;
  margin-top: 4px;
}
.paint {
  text-transform: capitalize;
  margin: 7px 0;
}
i {
  flex: 1;
  height: 8px;
  border-radius: 9px;
}
h4 {
  margin: 18px 0 8px;
}
.relative {
  width: 100%;
  text-align: left;
  justify-content: start;
  margin-bottom: 6px;
  font-size: 13px;
}
.relative span {
  color: #a1e8c4;
  font: 12px monospace;
}
.relative b {
  margin-left: auto;
  font-size: 18px;
}
footer {
  margin-top: 10px;
}
footer button {
  font-size: 19px;
  line-height: 17px;
}
:focus-visible {
  outline: 2px solid #9af2c6;
  outline-offset: 1px;
}
@media (max-width: 860px) {
  .sheet {
    padding: 15px;
  }
  .body {
    grid-template-columns: 1fr;
  }
  aside {
    border: 0;
    border-top: 1px solid #31534c;
    padding: 16px 3px;
    max-height: none;
  }
  .toolbar {
    align-items: stretch;
    flex-direction: column;
  }
  .search {
    width: 100%;
  }
  nav button {
    padding: 5px 7px;
  }
  .header-tools button {
    font-size: 12px;
    padding: 6px;
    gap: 3px;
  }
}
@media (max-width: 530px) {
  .sheet {
    padding: 12px;
  }
  .header-tools {
    gap: 4px;
  }
  nav {
    gap: 3px;
  }
  h2 {
    line-height: 1.04;
  }
  .eyebrow {
    font-size: 10px;
  }
}
</style>

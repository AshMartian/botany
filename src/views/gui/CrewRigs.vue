<template>
  <details>
    <summary>Character rigs · Colonists · {{ rigs.colonists.name || 'Aster crew' }}</summary>
    <div>
      <button :disabled="busy" @click="editing = 'resident1'">
        <WorldBuildIcon name="suit" />
        Resident 1 wardrobe
      </button>
    </div>
    <SuitStudio v-if="editing" :slot-id="editing" :seed="seed" @close="editing = null" />
    <p>
      These suits apply only to residents. Use the workshop above to customize Terr-A. In
      <a href="https://humanoit.dev/" target="_blank" rel="noopener noreferrer">Humanoit</a>, build
      a Portable · 4 weights rig. Include Idle and import an in-place Walk clip for movement. Export
      the animation rig as a self-contained GLB. Files stay in this browser.
    </p>
    <div>
      <strong>Shared crew</strong>
      <span>{{ rigs.colonists.busy ? 'Loading…' : rigs.colonists.name || 'Aster crew' }}</span>
      <button
        v-for="(file, name) in suits"
        :key="file"
        :disabled="rigs.colonists.busy || rigs.colonists.name === file"
        :data-testid="'suit-colonists-' + name"
        @click="equipSuit('colonists', name)"
      >
        <WorldBuildIcon name="suit" />
        {{ name }}
      </button>
      <label
        >Import GLB<input
          type="file"
          accept=".glb"
          data-testid="rig-colonists"
          :disabled="rigs.colonists.busy"
          @change="pick('colonists', $event)"
      /></label>
      <button
        v-if="rigs.colonists.name"
        :disabled="rigs.colonists.busy"
        @click="changeRig('colonists', null)"
      >
        <WorldBuildIcon name="reset" />
        Restore default
      </button>
      <small role="status">{{ rigs.colonists.error }}</small>
    </div>
    <details>
      <summary>Individual residents · removable helmets</summary>
      <p>
        Import a helmet-free human with a Head joint, short hair and a fitted suit. Each slot
        overrides the shared crew rig. Visors open inside a fully powered dome.
      </p>
      <fieldset>
        <legend>Local crew</legend>
        <p>Fill empty slots in order. Aster outfits use local assets and stay on this device.</p>
        <div>
          <input
            type="text"
            aria-label="Roster seed"
            v-model="seed"
            maxlength="40"
            :disabled="busy"
          />
          <button :disabled="busy || !space || !seed.trim()" @click="fill()">
            <WorldBuildIcon name="portrait" />
            Generate local crew
          </button>
          <label
            >Import GLBs<input
              type="file"
              multiple
              accept=".glb"
              data-testid="roster-files"
              :disabled="busy || !space"
              @change="batch"
          /></label>
        </div>
        <p role="status">
          {{ status || (space ? space + ' slots available' : 'All slots occupied') }}
        </p>
      </fieldset>
      <div v-for="(role, i) in berths" :key="role">
        <strong>Resident {{ i + 1 }}</strong
        ><span>{{ rigs[role].busy ? 'Loading…' : rigs[role].name || 'Shared crew' }}</span>
        <button :data-testid="'customize-' + role" :disabled="busy" @click="editing = role">
          <WorldBuildIcon name="suit" />
          Customize
        </button>
        <label
          >Import human<input
            type="file"
            accept=".glb"
            :disabled="busy"
            :data-testid="'rig-' + role"
            @change="pick(role, $event)"
        /></label>
        <button v-if="rigs[role].name" :disabled="busy" @click="changeRig(role, null)">
          <WorldBuildIcon name="reset" />
          Use shared crew
        </button>
        <small role="status">{{ rigs[role].error }}</small>
      </div>
    </details>
  </details>
</template>
<script setup lang="ts">
import WorldBuildIcon from './WorldBuildIcon.vue';
import { computed, ref } from 'vue';
import { resident } from '@/models/common/character/wardrobe.mjs';
import {
  berths,
  rigs,
  suits,
  equipSuit,
  changeRig,
  type Role,
  type Berth,
} from '@/services/CrewService';
import SuitStudio from './SuitStudio.vue';
import { makeOutfit } from '@/services/Outfit';
const editing = ref<Berth | null>(null);
const seed = ref('42'),
  status = ref(''),
  filling = ref(false);
const busy = computed(() => filling.value || berths.some((k) => rigs[k].busy));
const free = () => berths.filter((k) => !rigs[k].name);
const space = computed(() => free().length);
function batch(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []).sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true })
  );
  input.value = '';
  if (files.length) void fill(files);
}
async function fill(files?: File[]) {
  if (busy.value) return;
  const slots = free();
  if (files && files.length > slots.length) {
    status.value = 'Choose at most ' + slots.length + ' files. No slots changed.';
    return;
  }
  filling.value = true;
  const total = files?.length ?? slots.length;
  let done = 0;
  try {
    for (const slot of slots.slice(0, total)) {
      status.value = 'Loading ' + (done + 1) + ' of ' + total + '…';
      let file = files?.[done];
      if (!file) {
        const recipe = resident(seed.value.trim(), berths.indexOf(slot));
        file = await makeOutfit(recipe);
      }
      if (!file || rigs[slot].busy || rigs[slot].name) throw Error('Crew slot changed. Try again.');
      await changeRig(slot, file);
      if (rigs[slot].name !== file.name)
        throw Error(rigs[slot].error || 'Unable to save crew member.');
      done++;
    }
    status.value = 'Saved ' + done + ' residents locally.';
  } catch (error) {
    status.value = done + ' saved. ' + (error instanceof Error ? error.message : 'Import failed.');
  } finally {
    filling.value = false;
  }
}
function pick(role: Role, event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) void changeRig(role, file);
}
</script>
<style scoped>
details {
  border: 1px solid #385568;
  border-radius: 8px;
  padding: 12px;
}
summary,
a {
  cursor: pointer;
  color: #82e2d4;
}
p {
  line-height: 1.5;
  color: #bed2dc;
}
div {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 10px;
  flex-wrap: wrap;
}
span {
  flex: 1;
  overflow-wrap: anywhere;
}
label,
button {
  position: relative;
  padding: 7px 10px;
  border: 1px solid #527384;
  background: #173345;
  border-radius: 6px;
  color: white;
  cursor: pointer;
}
label:focus-within {
  outline: 2px solid #82e2d4;
}
fieldset {
  margin-top: 12px;
  border: 1px solid #385568;
  border-radius: 6px;
  min-width: 0;
}
legend {
  color: #82e2d4;
}
input[type='text'] {
  width: 85px;
  color: white;
  background: #0c1c27;
  border: 1px solid #527384;
  border-radius: 6px;
  padding: 8px;
}
button:disabled,
label:has(:disabled) {
  opacity: 0.55;
  cursor: default;
}
input[type='file'] {
  position: absolute;
  inset: 0;
  opacity: 0;
  width: 100%;
  cursor: pointer;
}
small {
  width: 100%;
  color: #ffbc80;
}
</style>

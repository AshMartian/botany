<script setup lang="ts">
import { computed, ref } from 'vue';
import { useAppStore } from '@/stores/appStore';
import { connectColony } from '@/services/shared/SharedClient';
const app = useAppStore();
const name = ref(localStorage.getItem('terraform-shared-callsign') || 'Explorer');
const code = ref(''),
  busy = ref(false),
  error = ref('');
const normalized = computed(() => code.value.trim().toUpperCase().replace(/[\s-]/g, ''));
const valid = computed(() => /^[A-Z2-9]{8}$/.test(normalized.value));
async function enter(join: boolean) {
  if (busy.value || !name.value.trim() || (join && !valid.value)) return;
  busy.value = true;
  error.value = '';
  try {
    localStorage.setItem('terraform-shared-callsign', name.value.trim());
    const colony = await connectColony(join ? normalized.value : undefined, name.value.trim());
    const url = new URL(location.href);
    url.searchParams.set('colony', colony.code);
    url.searchParams.set('crew', name.value.trim());
    url.searchParams.set('play', '1');
    location.assign(url.href);
  } catch (e) {
    error.value = (e as Error).message;
    busy.value = false;
  }
}
</script>
<template>
  <main class="shared-entry no_focus_game">
    <form class="shared-card" @submit.prevent="enter(true)">
      <h1>Play together</h1>
      <label for="colony-callsign">Your callsign</label>
      <input
        id="colony-callsign"
        v-model="name"
        maxlength="24"
        autocomplete="nickname"
        :disabled="busy"
      />
      <button
        type="button"
        class="create"
        :class="{ primary: !code }"
        :disabled="busy || !name.trim()"
        @click="enter(false)"
      >
        {{ busy ? 'Connecting…' : 'Create colony' }}
      </button>
      <div class="join-row">
        <label for="colony-code">Join code</label>
        <input
          id="colony-code"
          v-model="code"
          maxlength="12"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          :disabled="busy"
          placeholder="8 characters"
        />
        <button
          type="submit"
          :class="{ primary: !!code }"
          :disabled="busy || !valid || !name.trim()"
        >
          Join colony
        </button>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
      <button type="button" class="back" :disabled="busy" @click="app.goToMainPage()">Back</button>
    </form>
  </main>
</template>
<style scoped>
.shared-entry {
  min-height: 100dvh;
  display: grid;
  place-items: center;
  padding: 24px 16px;
  box-sizing: border-box;
  background: #091b27;
  color: #e3f0f7;
  text-transform: none;
  letter-spacing: normal;
  font-family: Arial, sans-serif;
}
.shared-card {
  width: min(100%, 380px);
  display: grid;
  gap: 12px;
}
h1 {
  font-size: 24px;
  margin: 0 0 8px;
}
label {
  font-size: 14px;
  color: #bcd3dc;
}
input,
button {
  box-sizing: border-box;
  min-height: 46px;
  border: 1px solid #496877;
  border-radius: 7px;
  font: inherit;
  font-size: 16px;
  color: inherit;
  background: #18394c;
  padding: 10px 12px;
}
input {
  width: 100%;
  background: #102331;
}
button {
  cursor: pointer;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
button.primary {
  background: #24596b;
  border-color: #89e3e7;
}
.join-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  margin-top: 12px;
}
.join-row label {
  grid-column: 1/-1;
}
.back {
  justify-self: start;
  background: transparent;
}
p {
  font-size: 14px;
  color: #ffd4a5;
  margin: 0;
}
input:focus-visible,
button:focus-visible {
  outline: 2px solid #89e3e7;
  outline-offset: 2px;
}
</style>

<style scoped>
.create {
  justify-self: start;
}
</style>

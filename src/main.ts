import './services/shared/WorldScope';
import { prepareSharedColony, sharedStatus } from './services/shared/SharedClient';
import { colonyLoadFailure, sharedActive } from './services/shared/WorldScope';
import { createApp, h, ref } from 'vue';
import SaveLoading from './views/gui/SaveLoading.vue';
import { hydrateRecords } from './services/GameRecords';
import { createPinia } from 'pinia';
import App from './App.vue';
import { useAppStore } from './stores/appStore';
import { consumeNativeResume } from './services/NativeUpdates';
import { createI18n } from 'vue-i18n';
import './styles/app.sass';

const messages = {
  en: {
    message: {
      play: 'play',
      settings: 'settings',
      back: 'back',
      play_with_friends: 'play with friends',
      loading: 'loading',
      are_you_ready: 'are you ready?',
      points: 'points',
      back_to_savepoint: 'back to savepoint',
    },
    // Add build menu translations here for consistency
    buildMenu: {
      title: 'Build Menu',
      noBlueprints: 'No blueprints available.',
      close: 'Close',
      noCost: 'Free',
    },
  },
  ru: {
    message: {
      play: 'играть',
      settings: 'настройки',
      back: 'назад',
      play_with_friends: 'играть с друзьями',
      loading: 'загрузка',
      are_you_ready: 'вы готовы?',
      back_to_savepoint: 'вернуться к точки сохранения',
    },
    // Add Russian build menu translations
    buildMenu: {
      title: 'Меню строительства',
      noBlueprints: 'Нет доступных чертежей.',
      close: 'Закрыть',
      noCost: 'Бесплатно',
    },
  },
};

const i18n = createI18n({
  legacy: false, // <-- Add this line
  locale: 'en', // set locale
  fallbackLocale: 'en', // set fallback locale
  messages, // set locale messages
});
const pinia = createPinia();

const roomFailure = ref<string>();
const ready = ref(false),
  failed = ref(false);
createApp({
  render: () =>
    ready.value ? h(App) : h(SaveLoading, { failed: failed.value, roomFailure: roomFailure.value }),
})
  .use(i18n)
  .use(pinia)
  .mount('#app');

async function boot() {
  try {
    // Room replicas must never hydrate against the solo databases.
    if (sharedActive()) await prepareSharedColony();
    else await hydrateRecords();
    const resume = !sharedActive() && (await consumeNativeResume());
    const entry = new URL(location.href);
    if (
      sharedActive()
        ? sharedStatus.connection === 'connected'
        : entry.searchParams.get('play') === '1' || resume
    ) {
      entry.searchParams.delete('play');
      history.replaceState(history.state, '', entry);
      useAppStore(pinia).goToLevelPage('1');
    }
    ready.value = true;
  } catch (error) {
    console.error('Could not hydrate saved game', error);
    if (sharedActive()) roomFailure.value = colonyLoadFailure(error);
    failed.value = true;
  }
}
void boot();

// Keep registration relative to the deployed game, including project subpaths.
if (
  import.meta.env.PROD &&
  window.isSecureContext &&
  ['https:', 'http:'].includes(location.protocol) &&
  location.hostname !== 'tauri.localhost' &&
  'serviceWorker' in navigator
) {
  navigator.serviceWorker.register('./game-sw.js').catch((error) => {
    console.warn('Home screen offline notice unavailable', error);
  });
}

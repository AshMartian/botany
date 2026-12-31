import './services/shared/WorldScope';
import { prepareSharedColony, sharedStatus } from './services/shared/SharedClient';
import { sharedActive } from './services/shared/WorldScope';
import { sharedActionPlugin } from './services/shared/SharedActions';
import { createApp } from 'vue';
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
pinia.use(sharedActionPlugin);

const app = createApp(App).use(i18n).use(pinia);
const entry = new URL(location.href);
async function boot() {
  try { await prepareSharedColony(); } catch (error) { console.warn('Shared colony connection unavailable', error); }
  if ((sharedActive() && sharedStatus.connection === 'connected') ||
      (!sharedActive() && (entry.searchParams.get('play') === '1' || consumeNativeResume()))) {
    entry.searchParams.delete('play');
    history.replaceState(history.state, '', entry);
    useAppStore(pinia).goToLevelPage('1');
  }
  app.mount('#app');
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

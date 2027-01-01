<template>
  <GamepadOverlay />
  <FocusedActionHint />
  <SharedConnection />
  <component :is="resolvedComponent"></component>
  <BuildMenu />
  <MachineMenu />
</template>

<script lang="ts">
import { defineComponent, computed, onBeforeUnmount, onMounted } from 'vue';
import GamepadOverlay from '@/views/gui/GamepadOverlay.vue';
import FocusedActionHint from '@/views/gui/FocusedActionHint.vue';
import { GamepadInput } from '@/services/GamepadInput';
import { trackTouchControls } from '@/models/playerSelf/TouchControls';
import PlayWithFiendsPage from '@/views/PlayWithFiendsPage.vue';
import LevelPage from '@/views/LevelPage.vue';
import MainPage from '@/views/MainPage.vue';
import SettingsPage from '@/views/SettingsPage.vue';
import BuildMenu from '@/views/gui/BuildMenu.vue'; // Import BuildMenu
import MachineMenu from '@/views/gui/MachineMenu.vue';
import SharedConnection from '@/views/gui/SharedConnection.vue';
import { storeToRefs } from 'pinia';
import { useAppStore } from '@/stores/appStore';
// Removed: import { useBuildingStore } from '@/stores/buildingStore';

export default defineComponent({
  setup() {
    const gamepad = new GamepadInput();
    onMounted(() => gamepad.start());
    onBeforeUnmount(() => gamepad.stop());
    // Use Pinia store instead of Vuex
    const appStore = useAppStore();
    const { currentPage } = storeToRefs(appStore);
    if (appStore.isMobile) {
      onBeforeUnmount(
        trackTouchControls(
          (visible) => (appStore.touchControls = visible),
          () => (appStore.keyboardDetected = true)
        )
      );
    }

    // Map the string page name to the actual component
    const resolvedComponent = computed(() => {
      const componentMap = {
        MainPage,
        LevelPage,
        PlayWithFiendsPage,
        SettingsPage,
      };
      // Ensure currentPage.value is a valid key, otherwise default to MainPage
      const pageKey = currentPage.value as keyof typeof componentMap;
      return componentMap[pageKey] || MainPage;
    });

    // --- Removed Build Mode Toggle Logic ---
    // The logic previously here (handleGlobalKeyDown, onMounted, onUnmounted)
    // has been moved to src/models/playerSelf/Controller.ts
    // --- End Removed Build Mode Toggle Logic ---

    return { currentPage, resolvedComponent };
  },
  components: {
    GamepadOverlay,
    FocusedActionHint,
    SharedConnection,
    MainPage,
    LevelPage,
    PlayWithFiendsPage,
    SettingsPage,
    BuildMenu, // Register BuildMenu component
    MachineMenu,
  },
});
</script>
